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
ROLLBACK;
