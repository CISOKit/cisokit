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
