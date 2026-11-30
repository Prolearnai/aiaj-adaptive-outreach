-- Disposable staging database only; no provider calls or data writes.
BEGIN;
DO $test$
DECLARE fn text; role_name text;
BEGIN
 FOREACH fn IN ARRAY ARRAY[
 'aiaj_gateway.claim_job_v2(integer)',
 'aiaj_gateway.mark_dispatch_started(uuid,uuid)',
 'aiaj_gateway.reap_jobs(integer)'
 ] LOOP
  IF to_regprocedure(fn) IS NULL THEN
   RAISE EXCEPTION 'missing function: %',fn;
  END IF;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
   IF has_function_privilege(role_name,fn,'EXECUTE') THEN
    RAISE EXCEPTION 'unexpected execute grant: % on %',role_name,fn;
   END IF;
  END LOOP;
  IF NOT has_function_privilege('service_role',fn,'EXECUTE') THEN
   RAISE EXCEPTION 'worker execute grant missing: %',fn;
  END IF;
  IF EXISTS (
   SELECT 1 FROM pg_proc p
   CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid=to_regprocedure(fn) AND a.grantee=0 AND a.privilege_type='EXECUTE'
  ) THEN RAISE EXCEPTION 'PUBLIC execute grant: %',fn; END IF;
 END LOOP;
 RAISE NOTICE 'PASS: queue function privilege checks';
END $test$;
ROLLBACK;
