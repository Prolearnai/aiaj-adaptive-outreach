-- Synthetic fixture only. Execute after baseline and both migrations.
BEGIN;
SET LOCAL ROLE service_role;
DO $test$
DECLARE v jsonb; n integer;
BEGIN
 v := aiaj_gateway.claim_job_v2(30);
 IF v->>'status' IS DISTINCT FROM 'empty' THEN
  RAISE EXCEPTION 'expected empty queue in clean fixture';
 END IF;
 n := aiaj_gateway.reap_jobs(10);
 IF n IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'expected zero reaped jobs'; END IF;
END $test$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $test$
BEGIN
 BEGIN
  PERFORM aiaj_gateway.claim_job_v2(30);
  RAISE EXCEPTION 'anonymous claim unexpectedly succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $test$;
RESET ROLE;

-- Populate two projects as fixture owner; exercise actual worker role.
INSERT INTO aiaj_gateway.projects(project_id,enabled,profile,free_only)
VALUES ('worker-fixture-a',true,'test-profile',true),('worker-fixture-b',true,'test-profile',true);
INSERT INTO aiaj_gateway.project_credentials(credential_id,project_id,key_digest)
VALUES ('00000000-0000-4000-8000-000000000001','worker-fixture-a',repeat('a',64)),
       ('00000000-0000-4000-8000-000000000002','worker-fixture-b',repeat('b',64));
INSERT INTO aiaj_gateway.executions(execution_id,project_id,idempotency_key,request_digest,status,requested_model)
VALUES ('00000000-0000-4000-8000-000000000011','worker-fixture-a','valid',repeat('c',64),'queued','test-profile'),
       ('00000000-0000-4000-8000-000000000012','worker-fixture-a','foreign',repeat('d',64),'queued','test-profile');
INSERT INTO aiaj_gateway.jobs(execution_id,credential_id,payload_ciphertext,expires_at)
VALUES ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','synthetic',clock_timestamp()+interval '10 minutes'),
       ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000002','synthetic',clock_timestamp()+interval '10 minutes');
SET LOCAL ROLE service_role;
DO $test$
DECLARE e uuid := '00000000-0000-4000-8000-000000000011'; v jsonb; l uuid; old_l uuid;
BEGIN
 v:=aiaj_gateway.claim_job_v2(30);
 IF v->>'status' IS DISTINCT FROM 'leased' OR (v->>'execution_id')::uuid IS DISTINCT FROM e THEN RAISE EXCEPTION 'worker valid claim failed'; END IF;
 old_l:=(v->>'lease_id')::uuid;
 UPDATE aiaj_gateway.jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE execution_id=e;
 IF aiaj_gateway.reap_jobs(10) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'worker recovery or foreign credential quarantine failed'; END IF;
 v:=aiaj_gateway.claim_job_v2(30);
 l:=(v->>'lease_id')::uuid;
 IF (v->>'execution_id')::uuid IS DISTINCT FROM e OR l IS NULL OR l=old_l THEN RAISE EXCEPTION 'worker reclaim failed'; END IF;
 IF aiaj_gateway.mark_dispatch_started(e,old_l) IS DISTINCT FROM false THEN RAISE EXCEPTION 'worker stale lease accepted'; END IF;
 IF aiaj_gateway.mark_dispatch_started(e,l) IS DISTINCT FROM true THEN RAISE EXCEPTION 'worker dispatch failed'; END IF;
 IF aiaj_gateway.mark_dispatch_started(e,l) IS DISTINCT FROM false THEN RAISE EXCEPTION 'worker duplicate dispatch accepted'; END IF;
 UPDATE aiaj_gateway.jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE execution_id=e;
 IF aiaj_gateway.reap_jobs(10) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'worker terminal recovery failed'; END IF;
 v:=aiaj_gateway.claim_job_v2(30);
 IF v->>'status' IS DISTINCT FROM 'empty' THEN RAISE EXCEPTION 'worker claimed quarantined job'; END IF;
END $test$;
RESET ROLE;
DO $test$
BEGIN
 IF (SELECT count(*) FROM aiaj_gateway.jobs WHERE execution_id IN ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000012') AND state='failed' AND payload_ciphertext IS NULL) <> 2 THEN RAISE EXCEPTION 'terminal fixture state incorrect'; END IF;
 RAISE NOTICE 'PASS: populated worker claim, recovery, dispatch fencing and foreign credential quarantine';
END $test$;

-- Missing payload at claim and dispatch boundaries.
INSERT INTO aiaj_gateway.executions(execution_id,project_id,idempotency_key,request_digest,status,requested_model)
VALUES ('00000000-0000-4000-8000-000000000013','worker-fixture-a','missing',repeat('e',64),'queued','test-profile'),
       ('00000000-0000-4000-8000-000000000014','worker-fixture-a','lost',repeat('f',64),'queued','test-profile');
INSERT INTO aiaj_gateway.jobs(execution_id,credential_id,payload_ciphertext,expires_at)
VALUES ('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000001',NULL,clock_timestamp()+interval '10 minutes'),
       ('00000000-0000-4000-8000-000000000014','00000000-0000-4000-8000-000000000001','synthetic',clock_timestamp()+interval '10 minutes');
SET LOCAL ROLE service_role;
DO $test$
DECLARE v jsonb; e uuid := '00000000-0000-4000-8000-000000000014'; l uuid;
BEGIN
 v:=aiaj_gateway.claim_job_v2(30);
 IF (v->>'execution_id')::uuid IS DISTINCT FROM e THEN RAISE EXCEPTION 'missing payload claim guard failed'; END IF;
 l:=(v->>'lease_id')::uuid;
 UPDATE aiaj_gateway.jobs SET payload_ciphertext=NULL WHERE execution_id=e;
 IF aiaj_gateway.mark_dispatch_started(e,l) IS DISTINCT FROM false THEN RAISE EXCEPTION 'missing payload dispatch guard failed'; END IF;
 UPDATE aiaj_gateway.jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE execution_id=e;
 IF aiaj_gateway.reap_jobs(10) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'missing payload quarantine failed'; END IF;
 IF aiaj_gateway.claim_job_v2(30)->>'status' IS DISTINCT FROM 'empty' THEN RAISE EXCEPTION 'quarantined payload job reclaimed'; END IF;
END $test$;
RESET ROLE;
DO $test$
BEGIN
 IF (SELECT count(*) FROM aiaj_gateway.jobs WHERE execution_id IN ('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000014') AND state='failed' AND payload_ciphertext IS NULL) <> 2 THEN RAISE EXCEPTION 'missing payload terminal state incorrect'; END IF;
END $test$;

ROLLBACK;
