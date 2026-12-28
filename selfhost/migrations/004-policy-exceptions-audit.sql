DO $$ BEGIN
IF to_regclass('public.policy_exceptions') IS NULL THEN
CREATE TABLE policy_exceptions (
 tenant uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), PRIMARY KEY (tenant,id),
 policy_key text NOT NULL, control_id uuid, subject text NOT NULL,
 rationale text NOT NULL, compensating_controls text NOT NULL, owner text NOT NULL, approver text NOT NULL,
 starts_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 status text NOT NULL CHECK(status IN ('pending','active','expired','revoked')),
 revoked_at timestamptz, revoked_by text, revocation_reason text,
 renewals integer NOT NULL DEFAULT 0, previous_expiry timestamptz,
 CHECK(isfinite(starts_at) AND isfinite(expires_at) AND expires_at > starts_at
       AND expires_at - starts_at <= interval '365 days'),
 CHECK((status='revoked') = (revoked_at IS NOT NULL)),
 CHECK(status <> 'revoked' OR (revoked_by IS NOT NULL AND coalesce(btrim(revocation_reason),'') <> ''))
);
END IF;
IF to_regclass('public.policy_check_audit_log') IS NULL THEN
CREATE TABLE policy_check_audit_log (
 tenant uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), PRIMARY KEY (tenant,id),
 policy_key text NOT NULL, control_id uuid, subject text NOT NULL, exception_id uuid,
 FOREIGN KEY (tenant,exception_id) REFERENCES policy_exceptions(tenant,id),
 actor_label text NOT NULL, reason text NOT NULL, metadata jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 event_type text NOT NULL, decision text,
 CHECK(CASE event_type
   WHEN 'check_passed' THEN decision IS NOT DISTINCT FROM 'pass' AND exception_id IS NULL
   WHEN 'check_failed' THEN decision IS NOT DISTINCT FROM 'fail' AND exception_id IS NULL
   WHEN 'check_bypassed_via_exception' THEN decision IS NOT DISTINCT FROM 'excepted' AND exception_id IS NOT NULL
   ELSE event_type IN ('exception_granted','exception_renewed','exception_revoked','exception_auto_expired')
     AND decision IS NULL AND exception_id IS NOT NULL END)
);
END IF;
END $$;

ALTER TABLE policy_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_exceptions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON policy_exceptions;
CREATE POLICY tenant_scope ON policy_exceptions USING (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid)
 WITH CHECK (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid);
ALTER TABLE policy_check_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_check_audit_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON policy_check_audit_log;
CREATE POLICY tenant_scope ON policy_check_audit_log USING (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid)
 WITH CHECK (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid);
CREATE INDEX IF NOT EXISTS policy_audit_time ON policy_check_audit_log(tenant,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS policy_open ON policy_exceptions(tenant,policy_key,expires_at)
 WHERE status IN ('active','pending');

CREATE OR REPLACE FUNCTION reject_policy_audit_change() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Policy audit history is append-only';
END $$;
DROP TRIGGER IF EXISTS immutable_policy_history ON policy_check_audit_log;
CREATE TRIGGER immutable_policy_history BEFORE UPDATE OR DELETE OR TRUNCATE ON policy_check_audit_log
 FOR EACH STATEMENT EXECUTE FUNCTION reject_policy_audit_change();

-- Only the lifecycle trigger may insert lifecycle events.
CREATE OR REPLACE FUNCTION require_policy_transition() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog AS $$
BEGIN
 IF NEW.event_type LIKE 'exception_%' AND pg_trigger_depth() < 2 THEN
   RAISE EXCEPTION 'Lifecycle event requires an exception transition';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION require_policy_transition() FROM PUBLIC;
DROP TRIGGER IF EXISTS require_transition ON policy_check_audit_log;
CREATE TRIGGER require_transition BEFORE INSERT ON policy_check_audit_log
 FOR EACH ROW EXECUTE FUNCTION require_policy_transition();

-- The row transition and its event always commit together, including worker sweeps.
CREATE OR REPLACE FUNCTION policy_transition() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
DECLARE event text; actor text := NEW.approver; note text := NEW.rationale;
BEGIN
 IF TG_OP='UPDATE' AND OLD.status='revoked' THEN RAISE EXCEPTION 'Revocation is final'; END IF;
 -- Every change is one of the audited transitions below. Nothing else can alter a grant.
 IF TG_OP='INSERT' AND NEW.status NOT IN ('pending','active') THEN
   RAISE EXCEPTION 'A new exception must be pending or active';
 END IF;
 IF NEW.status='active' AND NEW.starts_at > clock_timestamp() THEN RAISE EXCEPTION 'Exception has not started'; END IF;
 IF NEW.status='expired' AND NEW.expires_at > clock_timestamp() THEN RAISE EXCEPTION 'Exception has not expired'; END IF;
 IF TG_OP='UPDATE' THEN
   IF (NEW.tenant,NEW.id,NEW.policy_key,NEW.control_id,NEW.subject,NEW.rationale,NEW.compensating_controls,NEW.owner)
      IS DISTINCT FROM (OLD.tenant,OLD.id,OLD.policy_key,OLD.control_id,OLD.subject,OLD.rationale,OLD.compensating_controls,OLD.owner) THEN
     RAISE EXCEPTION 'Exception terms are immutable';
   END IF;
   IF NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
     IF NEW.expires_at <= OLD.expires_at OR NEW.previous_expiry IS DISTINCT FROM OLD.expires_at
        OR NEW.renewals <> OLD.renewals + 1 OR NEW.status NOT IN ('pending','active') THEN
       RAISE EXCEPTION 'Renewal must extend the term and record the previous expiry';
     END IF;
   ELSIF (NEW.starts_at,NEW.approver,NEW.renewals,NEW.previous_expiry)
         IS DISTINCT FROM (OLD.starts_at,OLD.approver,OLD.renewals,OLD.previous_expiry) THEN
     RAISE EXCEPTION 'Exception terms change only through renewal';
   ELSIF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status IN ('pending','active') AND
         (NEW.status IN ('expired','revoked') OR (OLD.status='pending' AND NEW.status='active'))) THEN
     RAISE EXCEPTION 'Invalid exception status change';
   END IF;
 END IF;
 IF TG_OP='INSERT' OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
   IF NEW.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'Expiry must be in the future'; END IF;
   event := CASE WHEN TG_OP='INSERT' THEN 'exception_granted' ELSE 'exception_renewed' END;
 ELSIF OLD.status IN ('active','pending') AND NEW.status='expired' THEN
   event := 'exception_auto_expired'; actor := 'System'; note := 'Expiry reached';
 ELSIF OLD.status IN ('active','pending') AND NEW.status='revoked' THEN
   event := 'exception_revoked'; actor := NEW.revoked_by; note := NEW.revocation_reason;
 ELSE RETURN NEW;
 END IF;
 INSERT INTO public.policy_check_audit_log(tenant,policy_key,control_id,subject,exception_id,event_type,actor_label,reason,metadata)
 VALUES(NEW.tenant,NEW.policy_key,NEW.control_id,NEW.subject,NEW.id,event,actor,note,
   jsonb_build_object('starts_at',NEW.starts_at,'expires_at',NEW.expires_at,'previous_expiry',NEW.previous_expiry,
                      'renewals',NEW.renewals,'owner',NEW.owner,'compensating_controls',NEW.compensating_controls));
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS audit_policy_transition ON policy_exceptions;
CREATE TRIGGER audit_policy_transition AFTER INSERT OR UPDATE ON policy_exceptions
 FOR EACH ROW EXECUTE FUNCTION policy_transition();

CREATE OR REPLACE FUNCTION sweep_policy_exceptions() RETURNS void LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
DECLARE cutoff timestamptz := clock_timestamp();
BEGIN
 UPDATE public.policy_exceptions
 SET status=CASE WHEN expires_at<=cutoff THEN 'expired' ELSE 'active' END
 WHERE status IN ('pending','active') AND (expires_at<=cutoff
   OR (status='pending' AND starts_at<=cutoff));
END;
$$;
REVOKE ALL ON FUNCTION sweep_policy_exceptions(), policy_transition(), reject_policy_audit_change() FROM PUBLIC;
