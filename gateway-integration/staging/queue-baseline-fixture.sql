-- Synthetic baseline contract, NOT a production schema export.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA aiaj_gateway;
CREATE TABLE aiaj_gateway.projects(project_id text PRIMARY KEY,enabled boolean NOT NULL,profile text NOT NULL,free_only boolean NOT NULL);
CREATE TABLE aiaj_gateway.project_credentials(credential_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),project_id text REFERENCES aiaj_gateway.projects,key_digest text NOT NULL,revoked_at timestamptz,expires_at timestamptz);
CREATE TABLE aiaj_gateway.executions(execution_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),project_id text REFERENCES aiaj_gateway.projects,idempotency_key text NOT NULL,request_digest text NOT NULL,status text NOT NULL,requested_model text NOT NULL,error_code text,finished_at timestamptz,UNIQUE(project_id,idempotency_key));
CREATE TABLE aiaj_gateway.jobs(execution_id uuid PRIMARY KEY REFERENCES aiaj_gateway.executions,credential_id uuid REFERENCES aiaj_gateway.project_credentials,payload_ciphertext text,state text NOT NULL DEFAULT 'queued',expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),available_at timestamptz NOT NULL DEFAULT clock_timestamp(),lease_id uuid,lease_until timestamptz);
CREATE FUNCTION aiaj_gateway.claim_job(p_lease_seconds integer) RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE e uuid; l uuid:=gen_random_uuid();
BEGIN
 SELECT j.execution_id INTO e FROM aiaj_gateway.jobs j JOIN aiaj_gateway.executions x USING(execution_id) JOIN aiaj_gateway.projects p ON p.project_id=x.project_id JOIN aiaj_gateway.project_credentials c ON c.credential_id=j.credential_id
 WHERE j.state='queued' AND x.status='queued' AND j.available_at<=clock_timestamp() AND j.expires_at>clock_timestamp() AND p.enabled AND p.free_only AND p.profile=x.requested_model AND c.project_id=p.project_id AND c.revoked_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>clock_timestamp())
 ORDER BY j.created_at FOR UPDATE OF j SKIP LOCKED LIMIT 1;
 IF e IS NULL THEN RETURN jsonb_build_object('status','empty'); END IF;
 UPDATE aiaj_gateway.jobs SET state='leased',lease_id=l,lease_until=clock_timestamp()+make_interval(secs=>p_lease_seconds) WHERE execution_id=e;
 UPDATE aiaj_gateway.executions SET status='running' WHERE execution_id=e;
 RETURN jsonb_build_object('status','leased','execution_id',e,'lease_id',l);
END $$;
REVOKE ALL ON FUNCTION aiaj_gateway.claim_job(integer) FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA aiaj_gateway TO service_role;
GRANT SELECT,UPDATE ON ALL TABLES IN SCHEMA aiaj_gateway TO service_role;
GRANT EXECUTE ON FUNCTION aiaj_gateway.claim_job(integer) TO service_role;
