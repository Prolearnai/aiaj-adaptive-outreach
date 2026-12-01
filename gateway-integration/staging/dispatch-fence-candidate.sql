-- Staging candidate only; do not apply to shared production schema.
-- Legacy workers must remain conservative: NULL means unknown, never retry.
-- Apply to an isolated clone of aiaj_gateway, with queue workers disabled.
ALTER TABLE aiaj_gateway.jobs ADD COLUMN dispatch_started boolean;
-- Only upgraded workers may explicitly mark a lease as pre-dispatch.
CREATE FUNCTION aiaj_gateway.mark_dispatch_started(p_execution_id uuid,p_lease_id uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
 UPDATE aiaj_gateway.jobs j SET dispatch_started=true
 WHERE j.execution_id=p_execution_id AND j.lease_id=p_lease_id
 AND j.state='leased' AND j.lease_until>clock_timestamp()
 AND j.expires_at>clock_timestamp() AND j.dispatch_started=false
 AND j.payload_ciphertext IS NOT NULL
 AND EXISTS (SELECT 1 FROM aiaj_gateway.executions e JOIN aiaj_gateway.projects p ON p.project_id=e.project_id JOIN aiaj_gateway.project_credentials c ON c.project_id=p.project_id WHERE e.execution_id=j.execution_id AND e.status='running' AND p.enabled AND p.free_only AND p.profile=e.requested_model AND c.credential_id=j.credential_id AND c.revoked_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>clock_timestamp()));
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION aiaj_gateway.mark_dispatch_started(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION aiaj_gateway.mark_dispatch_started(uuid,uuid) TO service_role;
-- Worker contract: upgraded claim must atomically set false under job row lock.
-- Commit mark_dispatch_started before any provider call; false or ambiguous RPC
-- result means do not dispatch. Never reset true to false.
-- Reaper may requeue only explicit false, expired lease, valid job TTL and
-- current project/credential authorization, under the same job row lock.
-- NULL and true retain existing terminal uncertain-dispatch behavior.
-- Requeue must atomically reset execution status to queued, clear lease,
-- preserve encrypted payload and idempotency key. Existing claim/reaper
-- remain unchanged until coordinated worker cutover.
-- Rollback before cutover: DROP FUNCTION ...; ALTER TABLE ... DROP COLUMN ...
-- After cutover: disable workers and restore conservative reaper first.
