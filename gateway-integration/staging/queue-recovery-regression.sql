-- Run ONLY on disposable PostgreSQL clone after both staging migrations.
-- psql -v ON_ERROR_STOP=1 -f queue-recovery-regression.sql
BEGIN;
DO $test$
DECLARE p text := 'regression-'||gen_random_uuid()::text;
 c uuid; e uuid; l uuid; v jsonb; i integer; old_l uuid;
BEGIN
 IF EXISTS (SELECT 1 FROM aiaj_gateway.jobs WHERE state IN ('queued','leased')) THEN
  RAISE EXCEPTION 'fixture requires empty isolated queue';
 END IF;
 INSERT INTO aiaj_gateway.projects(project_id,enabled,profile,free_only) VALUES(p,true,'test-profile',true);
 INSERT INTO aiaj_gateway.project_credentials(project_id,key_digest) VALUES(p,repeat('a',64)) RETURNING credential_id INTO c;
 FOR i IN 1..3 LOOP
  INSERT INTO aiaj_gateway.executions(project_id,idempotency_key,request_digest,status,requested_model)
  VALUES(p,'test-'||i,repeat('b',64),'queued','test-profile') RETURNING execution_id INTO e;
  INSERT INTO aiaj_gateway.jobs(execution_id,credential_id,payload_ciphertext,expires_at)
  VALUES(e,c,'synthetic-fixture',clock_timestamp()+interval '10 minutes');
  v:=aiaj_gateway.claim_job_v2(30);
  IF v->>'status' IS DISTINCT FROM 'leased' OR (v->>'execution_id')::uuid IS DISTINCT FROM e THEN RAISE EXCEPTION 'claim failed'; END IF;
  l:=(v->>'lease_id')::uuid;
  IF i=2 THEN
   IF aiaj_gateway.mark_dispatch_started(e,l) IS DISTINCT FROM true THEN RAISE EXCEPTION 'dispatch denied'; END IF;
   IF aiaj_gateway.mark_dispatch_started(e,l) IS DISTINCT FROM false THEN RAISE EXCEPTION 'duplicate dispatch permitted'; END IF;
  ELSIF i=3 THEN
   UPDATE aiaj_gateway.jobs SET dispatch_started=NULL WHERE execution_id=e;
  END IF;
  UPDATE aiaj_gateway.jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE execution_id=e;
  IF aiaj_gateway.mark_dispatch_started(e,l) IS DISTINCT FROM false THEN RAISE EXCEPTION 'expired lease dispatch permitted'; END IF;
  PERFORM aiaj_gateway.reap_jobs(100);
  IF i=1 THEN
   IF NOT EXISTS (SELECT 1 FROM aiaj_gateway.jobs j JOIN aiaj_gateway.executions x USING(execution_id) WHERE j.execution_id=e AND j.state='queued' AND x.status='queued' AND j.lease_id IS NULL AND j.payload_ciphertext='synthetic-fixture') THEN RAISE EXCEPTION 'pre-dispatch recovery failed'; END IF;
   old_l:=l; v:=aiaj_gateway.claim_job_v2(30); l:=(v->>'lease_id')::uuid;
   IF l IS NULL OR l=old_l OR aiaj_gateway.mark_dispatch_started(e,old_l) IS DISTINCT FROM false THEN RAISE EXCEPTION 'stale lease fence failed'; END IF;
   UPDATE aiaj_gateway.project_credentials SET revoked_at=clock_timestamp() WHERE credential_id=c;
   IF aiaj_gateway.mark_dispatch_started(e,l) IS DISTINCT FROM false THEN RAISE EXCEPTION 'revoked credential dispatch permitted'; END IF;
   UPDATE aiaj_gateway.jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE execution_id=e;
   PERFORM aiaj_gateway.reap_jobs(100);
   UPDATE aiaj_gateway.project_credentials SET revoked_at=NULL WHERE credential_id=c;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM aiaj_gateway.jobs j JOIN aiaj_gateway.executions x USING(execution_id) WHERE j.execution_id=e AND j.state='failed' AND x.status='failed' AND j.payload_ciphertext IS NULL) THEN RAISE EXCEPTION 'terminal quarantine failed for case %',i; END IF;
 END LOOP;
 RAISE NOTICE 'PASS: recovery, duplicate dispatch, expired and stale leases, revoked credentials, unknown dispatch quarantine';
END $test$;
ROLLBACK;
