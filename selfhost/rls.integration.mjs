// Emit synthetic SQL for the isolated PostgreSQL test in test-rls.ps1.
import {readFileSync,readdirSync} from "node:fs";
import {unsafeRole} from "./database-role.mjs";
const dir=new URL("./migrations/",import.meta.url);
const migrations=readdirSync(dir).filter(file=>file.endsWith(".sql")).sort()
  .map(file=>readFileSync(new URL(file,dir),"utf8")).join("\n");
const sql=`
  BEGIN;
  CREATE ROLE app LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
  CREATE ROLE cisokit_owner NOLOGIN NOSUPERUSER NOBYPASSRLS;
  GRANT CREATE, USAGE ON SCHEMA public TO cisokit_owner;
  SET ROLE cisokit_owner;
  ${migrations}
  DO $$ BEGIN
    IF has_table_privilege('app','evidence_capture_records','UPDATE,DELETE,TRUNCATE')
      THEN RAISE EXCEPTION 'Excess evidence privileges'; END IF;
  END $$;
  -- Exercise the trigger even if a future grant accidentally permits changes.
  GRANT UPDATE,DELETE,TRUNCATE ON evidence_capture_records TO app;
  GRANT SELECT,INSERT,UPDATE ON policy_exceptions TO app;
  GRANT SELECT,INSERT,UPDATE,DELETE,TRUNCATE ON policy_check_audit_log TO app;
  GRANT EXECUTE ON FUNCTION sweep_policy_exceptions() TO app;
  GRANT SELECT,INSERT,UPDATE,DELETE ON tenant_keys,records,transient TO app;
  SET ROLE app;
  DO $$
  DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); t text; t_check bigint;
  BEGIN
    IF ${unsafeRole} THEN RAISE EXCEPTION 'Unexpected app privilege'; END IF;
    PERFORM set_config('app.tenant',a::text,true);
    INSERT INTO tenant_keys(tenant,version,wrapped) VALUES(a,1,uuid_send(a));
    INSERT INTO records(tenant,kind,id,version,ciphertext) VALUES(a,'risks',gen_random_uuid(),1,'fixture');
    INSERT INTO transient(tenant,purpose,lookup,ciphertext,expires) VALUES(a,'session','probe','fixture',now());
    FOREACH t IN ARRAY ARRAY['records','tenant_keys','transient'] LOOP
      IF NOT row_security_active(t::regclass) THEN RAISE EXCEPTION 'Inactive RLS on %',t; END IF;
      EXECUTE format('SELECT 1 FROM %I',t) INTO STRICT t_check;
      BEGIN
        EXECUTE format('UPDATE %I SET tenant=$1',t) USING b;
        RAISE EXCEPTION 'Tenant reassignment allowed on %',t;
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
    END LOOP;
    PERFORM set_config('app.tenant',b::text,true);
    FOREACH t IN ARRAY ARRAY['records','tenant_keys','transient'] LOOP
      EXECUTE format('SELECT count(*) FROM %I',t) INTO t_check;
      IF t_check<>0 THEN RAISE EXCEPTION 'Tenant leak on %',t; END IF;
      EXECUTE format('DELETE FROM %I',t);
      GET DIAGNOSTICS t_check = ROW_COUNT;
      IF t_check<>0 THEN RAISE EXCEPTION 'Cross-tenant delete on %',t; END IF;
    END LOOP;
    BEGIN
      INSERT INTO records(tenant,kind,id,version,ciphertext) VALUES(a,'actions',gen_random_uuid(),1,'fixture');
      RAISE EXCEPTION 'Foreign POAM insert allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END $$;
  DO $$
  DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); command text; h text:=repeat('0',64);
  BEGIN
    PERFORM set_config('app.tenant',a::text,true);
    IF NOT row_security_active('evidence_capture_records') THEN RAISE EXCEPTION 'Inactive evidence RLS'; END IF;
    INSERT INTO evidence_capture_records(tenant,seq,evidence_id,record_type,content_sha256,content_bytes,
      actor_id,actor_name,policy_rules_hash,rubric_version,prev_hash,record_hash)
    VALUES(a,1,gen_random_uuid(),'capture',h,1,'actor','Actor',h,'1',h,h);
    IF NOT EXISTS(SELECT FROM evidence_capture_records) THEN RAISE EXCEPTION 'Missing capture'; END IF;
    FOREACH command IN ARRAY ARRAY['UPDATE evidence_capture_records SET note=''changed''',
      'DELETE FROM evidence_capture_records','TRUNCATE evidence_capture_records'] LOOP
      BEGIN
        EXECUTE command;
        RAISE EXCEPTION 'Evidence change allowed';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Evidence capture history is append-only' THEN RAISE; END IF;
      END;
    END LOOP;
    PERFORM set_config('app.tenant',b::text,true);
    IF EXISTS(SELECT FROM evidence_capture_records) THEN RAISE EXCEPTION 'Evidence tenant leak'; END IF;
    BEGIN
      INSERT INTO evidence_capture_records(tenant,seq,evidence_id,record_type,content_sha256,content_bytes,
        actor_id,actor_name,policy_rules_hash,rubric_version,prev_hash,record_hash)
      VALUES(a,2,gen_random_uuid(),'capture',h,1,'actor','Actor',h,'1',h,h);
      RAISE EXCEPTION 'Foreign capture allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END $$;
  SELECT set_config('app.tenant',gen_random_uuid()::text,true);
  DO $$
  DECLARE a uuid:=current_setting('app.tenant')::uuid;
  BEGIN
    BEGIN
      INSERT INTO policy_exceptions(tenant,policy_key,subject,rationale,compensating_controls,owner,approver,starts_at,status)
      VALUES(a,'inventory','program','Review','Daily check','Owner','Admin',now(),'active');
      RAISE EXCEPTION 'Missing expiry allowed';
    EXCEPTION WHEN not_null_violation THEN NULL;
    END;
    INSERT INTO policy_exceptions(tenant,policy_key,subject,rationale,compensating_controls,owner,approver,starts_at,expires_at,status)
    VALUES(a,'inventory','program','Review','Daily check','Owner','Admin',clock_timestamp(),clock_timestamp()+interval '100 milliseconds','active');
  END $$;
  SELECT pg_sleep(0.12);
  SELECT sweep_policy_exceptions();
  SELECT sweep_policy_exceptions();
  DO $$
  DECLARE e uuid; command text;
  BEGIN
    SELECT id INTO STRICT e FROM policy_exceptions WHERE status='expired';
    IF (SELECT count(*) FROM policy_check_audit_log WHERE event_type='exception_auto_expired' AND exception_id=e)<>1
      OR (SELECT count(*) FROM policy_check_audit_log WHERE event_type='exception_granted' AND exception_id=e)<>1
      THEN RAISE EXCEPTION 'Missing or duplicate event'; END IF;
    BEGIN
      INSERT INTO policy_check_audit_log(tenant,policy_key,subject,exception_id,event_type,actor_label,reason)
      VALUES(current_setting('app.tenant')::uuid,'inventory','program',e,'exception_granted','Spoof','Invalid');
      RAISE EXCEPTION 'Forged lifecycle event';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'Lifecycle event requires an exception transition' THEN RAISE; END IF;
    END;
    FOREACH command IN ARRAY ARRAY['UPDATE policy_exceptions SET status=''active''',
      'UPDATE policy_exceptions SET subject=''other''','UPDATE policy_exceptions SET starts_at=starts_at-interval ''1 day''',
      'UPDATE policy_exceptions SET expires_at=expires_at+interval ''1 day'',status=''active'''] LOOP
      BEGIN
        EXECUTE command;
        RAISE EXCEPTION 'Unaudited exception change';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT IN ('Invalid exception status change','Exception terms are immutable',
          'Exception terms change only through renewal','Expiry must be in the future',
          'Renewal must extend the term and record the previous expiry') THEN RAISE; END IF;
      END;
    END LOOP;
    FOREACH command IN ARRAY ARRAY['UPDATE policy_check_audit_log SET reason=''changed''',
      'DELETE FROM policy_check_audit_log','TRUNCATE policy_check_audit_log'] LOOP
      BEGIN
        EXECUTE command;
        RAISE EXCEPTION 'Mutable policy audit';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Policy audit history is append-only' THEN RAISE; END IF;
      END;
    END LOOP;
    PERFORM set_config('app.tenant',gen_random_uuid()::text,true);
    IF EXISTS(SELECT FROM policy_exceptions) OR EXISTS(SELECT FROM policy_check_audit_log)
      THEN RAISE EXCEPTION 'Policy tenant leak'; END IF;
    BEGIN
      INSERT INTO policy_check_audit_log(tenant,policy_key,subject,exception_id,event_type,decision,actor_label,reason)
      VALUES(current_setting('app.tenant')::uuid,'inventory','program',e,'check_bypassed_via_exception','excepted','System','Review');
      RAISE EXCEPTION 'Cross-tenant exception allowed';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
  END $$;
  RESET ROLE;
  CREATE ROLE elevated NOLOGIN BYPASSRLS;
  GRANT elevated TO app;
  SET ROLE app;
  DO $$ BEGIN
    IF NOT ${unsafeRole} THEN RAISE EXCEPTION 'Missed NOINHERIT membership'; END IF;
  END $$;
  ROLLBACK;
`;
process.stdout.write(sql);
