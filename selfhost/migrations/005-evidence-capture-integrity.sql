DO $$ BEGIN
IF to_regclass('public.evidence_capture_records') IS NULL THEN
CREATE TABLE evidence_capture_records (
 tenant uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), PRIMARY KEY (tenant,id),
 seq bigint NOT NULL CHECK (seq > 0), UNIQUE (tenant,seq),
 evidence_id uuid NOT NULL, record_type text NOT NULL CHECK (record_type IN ('capture','signoff')),
 capture_id uuid, FOREIGN KEY (tenant,capture_id) REFERENCES evidence_capture_records(tenant,id),
 content_sha256 text CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
 content_bytes bigint CHECK (content_bytes >= 0),
 actor_id text NOT NULL, actor_name text NOT NULL,
 policy_rules_hash text NOT NULL CHECK (policy_rules_hash ~ '^[0-9a-f]{64}$'),
 rubric_version text NOT NULL, signoff_decision text, note text NOT NULL DEFAULT '',
 metadata jsonb NOT NULL DEFAULT '{}', captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 prev_hash text NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
 record_hash text NOT NULL CHECK (record_hash ~ '^[0-9a-f]{64}$'),
 CHECK (CASE record_type WHEN 'capture' THEN
   capture_id IS NULL AND signoff_decision IS NULL AND content_sha256 IS NOT NULL AND content_bytes IS NOT NULL
 ELSE capture_id IS NOT NULL AND content_sha256 IS NULL AND content_bytes IS NULL
   AND signoff_decision IS NOT NULL AND signoff_decision IN ('approved','rejected','needs_revision') END)
);
END IF;
END $$;

ALTER TABLE evidence_capture_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_capture_records FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON evidence_capture_records;
CREATE POLICY tenant_scope ON evidence_capture_records USING (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid)
 WITH CHECK (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid);
CREATE INDEX IF NOT EXISTS evidence_capture_item ON evidence_capture_records(tenant,evidence_id,seq DESC);
CREATE INDEX IF NOT EXISTS evidence_capture_head ON evidence_capture_records(tenant,seq DESC);

CREATE OR REPLACE FUNCTION reject_evidence_capture_change() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Evidence capture history is append-only';
END $$;
REVOKE ALL ON FUNCTION reject_evidence_capture_change() FROM PUBLIC;
DROP TRIGGER IF EXISTS protect_evidence_capture_history ON evidence_capture_records;
CREATE TRIGGER protect_evidence_capture_history BEFORE UPDATE OR DELETE OR TRUNCATE ON evidence_capture_records
 FOR EACH STATEMENT EXECUTE FUNCTION reject_evidence_capture_change();

DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='app') THEN
   GRANT SELECT, INSERT ON evidence_capture_records TO app;
   REVOKE UPDATE, DELETE, TRUNCATE ON evidence_capture_records FROM app;
 END IF;
END $$;
