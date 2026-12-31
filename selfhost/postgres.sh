#!/bin/sh
set -eu
# Only the init container generates the role password, as hexadecimal.
password="$(cat /run/database/db)"
case "$password" in *[!a-f0-9]*|'') exit 1;; esac
psql -v ON_ERROR_STOP=1 --username postgres --dbname cisokit <<SQL
SET log_statement = 'none';
CREATE ROLE app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '$password';
CREATE ROLE cisokit_owner NOLOGIN NOSUPERUSER NOBYPASSRLS;
GRANT CREATE, USAGE ON SCHEMA public TO cisokit_owner;
GRANT USAGE ON SCHEMA public TO app;
SET ROLE cisokit_owner;
BEGIN;
\i /opt/cisokit/migrations/001-tenant-store.sql
\i /opt/cisokit/migrations/002-search-and-session.sql
\i /opt/cisokit/migrations/003-instance-log-index.sql
\i /opt/cisokit/migrations/004-policy-exceptions-audit.sql
\i /opt/cisokit/migrations/005-evidence-capture-integrity.sql
GRANT SELECT, INSERT, UPDATE ON policy_exceptions TO app;
GRANT SELECT, INSERT ON policy_check_audit_log TO app;
GRANT EXECUTE ON FUNCTION sweep_policy_exceptions() TO app;
GRANT SELECT, INSERT, UPDATE, DELETE ON records, tenant_keys, transient TO app;
COMMIT;
SQL
