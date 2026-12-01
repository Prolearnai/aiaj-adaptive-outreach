-- Staging clone only. Requires preceding dispatch_started migration.
-- Stop all legacy workers before enabling claim_job_v2. Never downgrade while v2 workers run.
CREATE FUNCTION aiaj_gateway.claim_job_v2(p_lease_seconds integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v jsonb;
BEGIN
 v:=aiaj_gateway.claim_job(p_lease_seconds);
 IF v->>'status'='leased' THEN
  UPDATE aiaj_gateway.jobs SET dispatch_started=false
  WHERE execution_id=(v->>'execution_id')::uuid AND lease_id=(v->>'lease_id')::uuid AND state='leased';
  IF NOT FOUND THEN RAISE EXCEPTION 'claim fence lost'; END IF;
 END IF;
 RETURN v;
END $$;
REVOKE ALL ON FUNCTION aiaj_gateway.claim_job_v2(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION aiaj_gateway.claim_job_v2(integer) TO service_role;

CREATE OR REPLACE FUNCTION aiaj_gateway.reap_jobs(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v record; n integer:=0; reason text;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'invalid limit'; END IF;
 FOR v IN SELECT j.execution_id,j.state,j.dispatch_started,
 (j.expires_at>clock_timestamp() AND p.enabled AND p.free_only AND p.profile=e.requested_model AND c.project_id=e.project_id AND c.revoked_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>clock_timestamp()) AND j.payload_ciphertext IS NOT NULL) AS eligible
 FROM aiaj_gateway.jobs j JOIN aiaj_gateway.executions e USING(execution_id)
 JOIN aiaj_gateway.projects p ON p.project_id=e.project_id
 JOIN aiaj_gateway.project_credentials c ON c.credential_id=j.credential_id
 WHERE (j.state='leased' AND j.lease_until<=clock_timestamp()) OR
 (j.state='queued' AND (j.expires_at<=clock_timestamp() OR j.payload_ciphertext IS NULL OR NOT p.enabled OR NOT p.free_only OR p.profile<>e.requested_model OR c.project_id<>e.project_id OR c.revoked_at IS NOT NULL OR (c.expires_at IS NOT NULL AND c.expires_at<=clock_timestamp())))
 ORDER BY j.created_at FOR UPDATE OF j SKIP LOCKED LIMIT p_limit LOOP
 IF v.state='leased' AND v.dispatch_started IS FALSE AND v.eligible THEN
  UPDATE aiaj_gateway.executions SET status='queued',error_code=NULL,finished_at=NULL WHERE execution_id=v.execution_id AND status='running';
  IF NOT FOUND THEN RAISE EXCEPTION 'recovery execution state conflict'; END IF;
  UPDATE aiaj_gateway.jobs SET state='queued',lease_id=NULL,lease_until=NULL,dispatch_started=NULL,available_at=clock_timestamp() WHERE execution_id=v.execution_id;
 ELSE
  reason:=CASE WHEN v.state='leased' THEN 'uncertain_dispatch_no_automatic_retry' ELSE 'queue_expired_or_authorization_changed' END;
  UPDATE aiaj_gateway.executions SET status='failed',error_code=reason,finished_at=clock_timestamp() WHERE execution_id=v.execution_id AND status IN ('queued','running');
  UPDATE aiaj_gateway.jobs SET state='failed',payload_ciphertext=NULL,lease_id=NULL,lease_until=NULL WHERE execution_id=v.execution_id;
 END IF;
 n:=n+1;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION aiaj_gateway.reap_jobs(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION aiaj_gateway.reap_jobs(integer) TO service_role;
-- Worker must call mark_dispatch_started and receive committed true before provider I/O.
-- Rollback: stop v2 workers, restore original reaper, then remove v2 claim.
-- Do not drop dispatch evidence until all outstanding leases are terminal.
