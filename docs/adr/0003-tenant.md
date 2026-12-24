# Tenant isolation

## Status

Accepted for local review.

## Context

One deployment serves one configured tenant. That simplifies routing, but a missing SQL predicate can still matter during recovery, testing or maintenance. A pooled connection also outlives the request that borrowed it. A tenant setting left behind on that connection would silently change what the next query can see.

There are three kinds of data to protect here. A record, its wrapped key and its sign-in state all need the same isolation boundary.

## Decision

Start a transaction on one checked-out connection and call `set_config('app.tenant',$1,true)` with the configured tenant. The final argument makes the setting transaction-local. Commit or roll back before releasing the connection. Keep tenant predicates in repository queries too.

Enable and force row level security on `records`, `tenant_keys` and `transient`. Each `tenant_scope` policy uses `tenant=NULLIF(current_setting('app.tenant',true),'')::uuid` for both USING and WITH CHECK. Missing and empty settings yield no matching tenant. The write predicate prevents a visible row from being reassigned to another tenant.

On fresh Compose installations `cisokit_owner` owns the tables and cannot log in. The runtime login receives data privileges. Startup checks membership in roles with superuser, BYPASSRLS or CREATEROLE powers and in the named owner role. It checks active forced RLS and rejects an additional permissive policy on the three tables.

## Alternatives Considered

Filtering in the SPA leaves direct API requests outside the check. Depending on a WHERE clause in every query makes a single omission decisive. Session-wide settings require perfect cleanup on every error path. A separate database per installation is useful operational isolation but still leaves the current connection's privileges to manage.

## Consequences

This protects against accidental query scope mistakes. A principal able to execute arbitrary SQL and choose the setting remains powerful. Keep the database private, restrict credentials and authorize every API operation independently. RLS alone cannot decide which audit an invited reader may see.

### Trade-offs

When adding a table, include both predicates and force RLS in the creating migration. Extend startup checks and the synthetic drill. Check tenant A can see its fixtures, tenant B cannot read or delete them, reassignment fails and a fresh transaction with no context sees nothing. Review the policy expression itself as well as its name.

## Code References

- [selfhost/migrations/001-tenant-store.sql](../../selfhost/migrations/001-tenant-store.sql) defines keys, tables and policies.
- [selfhost/db.mjs](../../selfhost/db.mjs) binds tx and checks the catalog in initialize.
- [selfhost/database-role.mjs](../../selfhost/database-role.mjs) checks role membership.
- [selfhost/postgres.sh](../../selfhost/postgres.sh) sets up the owner and login.
- [selfhost/rls.integration.mjs](../../selfhost/rls.integration.mjs) builds the synthetic isolation exercise.
