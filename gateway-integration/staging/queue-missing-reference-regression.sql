-- Disposable fixture only; nullable foreign keys model missing references.
BEGIN;
DO $test$
DECLARE p text := 'missing-ref-'||gen_random_uuid()::text;
 c uuid; e uuid; i integer; v jsonb;
BEGIN
 IF EXISTS (SELECT 1 FROM aiaj_gateway.jobs WHERE state IN ('queued','leased')) THEN
  RAISE EXCEPTION 'fixture requires empty isolated queue';
 END IF;
 INSERT INTO aiaj_gateway.projects(project_id,enabled,profile,free_only) VALUES(p,true,'test-profile',true);
 INSERT INTO aiaj_gateway.project_credentials(project_id,key_digest) VALUES(p,repeat('a',64)) RETURNING credential_id INTO c;
 FOR i IN 1..2 LOOP
  INSERT INTO aiaj_gateway.executions(project_id,idempotency_key,request_digest,status,requested_model)
  VALUES(CASE WHEN i=1 THEN NULL ELSE p END,'missing-'||i,repeat('b',64),'queued','test-profile') RETURNING execution_id INTO e;
  INSERT INTO aiaj_gateway.jobs(execution_id,credential_id,payload_ciphertext,expires_at)
  VALUES(e,CASE WHEN i=2 THEN NULL ELSE c END,'synthetic-fixture',clock_timestamp()+interval '10 minutes');
  v:=aiaj_gateway.claim_job_v2(30);
  IF v->>'status' IS DISTINCT FROM 'empty' THEN RAISE EXCEPTION 'missing reference claimed: %',i; END IF;
  PERFORM aiaj_gateway.reap_jobs(100);
  IF NOT EXISTS (SELECT 1 FROM aiaj_gateway.jobs j JOIN aiaj_gateway.executions x USING(execution_id) WHERE j.execution_id=e AND j.state='failed' AND x.status='failed' AND j.payload_ciphertext IS NULL) THEN RAISE EXCEPTION 'missing reference not quarantined: %',i; END IF;
 END LOOP;
 RAISE NOTICE 'PASS: missing project and credential references';
END $test$;
ROLLBACK;
