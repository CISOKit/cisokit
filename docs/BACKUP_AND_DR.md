# Backup and disaster recovery

## What to protect

| Item | Local Compose | AWS module |
| --- | --- | --- |
| Records | `pg` volume, encrypted per record | RDS with KMS, 14 day automated backups plus AWS Backup daily copies |
| Evidence objects | `objects` volume, sealed by the app | S3 versioning with KMS default encryption plus AWS Backup |
| Data keys | `tenant_keys` table, wrapped | Same, wrapped by KMS |
| Wrapping key | `local` volume, kept apart from the database | KMS key with deletion protection window |
| Portable copy | Encrypted migration file (`.cskx`) | Same |

A database copy without its wrapping key cannot be read. Back up the wrapping key separately and restrict who can reach both.

There are two useful ways to recover. Keep **both** while the workspace fits in an export. A PostgreSQL dump with matching object storage and keys preserves the installation. A CSK1 archive lets you move the application data into a new local installation with fresh keys. An operator who has only tested the second path has yet to prove the first.

### Build a recovery inventory

| Dependency | What to retain | How to catch a bad pairing |
| --- | --- | --- |
| `records` and `tenant_keys` | Same database capture, schema revision, tenant identity and image digest | Compare per-kind counts before startup and decrypt records from different dates |
| `transient` | Include in a full dump and restrict access to it | Decide how to invalidate restored sessions, flows and invitation tokens before admitting clients |
| Evidence | Complete local store snapshot or recoverable S3 versions under the tenant prefix | Open a current file and one older version pinned to an audit |
| Local identity and credentials | Protected recovery copies of `local`, `database` and `storage` volumes | Check database login and store access from the restored stack without displaying files |
| Deployment | Reviewed Compose or Terraform revision, protected configuration references, provider assignment and routing plan | Bring up a private copy with the expected release and controlled sign-in |

The volume named `database` holds initialization credentials. PostgreSQL data lives in `pg`. The volume named `storage` holds the store configuration. The actual SeaweedFS data lives in `objects`. This distinction matters when a storage administrator asks which volumes to snapshot. A copy of the two configuration volumes alone contains no registers or evidence.

`selfhost/init.mjs` creates missing material, including the tenant UUID and local wrapping key. Do not start a replacement installation against an old database with an empty `local` volume. A fresh tenant can initialize successfully and show an empty workspace. Check the recovery inventory before running `init`. Keep source volumes untouched until acceptance.

### Retain keys for the life of every dependent copy

**Do not disable, schedule deletion of or discard an old wrapping key just because the newest backup works.** PostgreSQL holds wrapped data keys by tenant and version. Initialization opens every stored version. An older database backup can still require a wrapping key that has since been replaced. An object can still refer to an earlier data key version even after the database has moved on.

On AWS record references to the data key, recovery vault key and any previous keys required by retained copies in a restricted inventory. Include the account, region, permitted recovery principal and date of the last successful decrypt test. Check the key protecting each actual recovery point. The module configures a 30-day deletion window for the data and backup keys. That window gives you time to intervene if deletion is scheduled. It does not extend the life of a backup or guarantee access during the window.

Check the complete chain in an isolated account or recovery environment. The restore principal may need access to backup storage, the database and bucket encryption keys, and permission for the application to unwrap the tenant keys. The runtime policy in `service.tf` is scoped to the configured tenant, key and bucket. A replacement bucket has a different ARN. Review both object permissions and the S3 encryption context before blaming the file.

## Encrypted export

As an administrator, open Hosting and support and download an encrypted migration file. Use a unique password-manager passphrase of 24 to 512 characters over a trusted connection. Save the displayed SHA-256 separately from the file. Put the passphrase under separate access control and verify a second authorized operator can retrieve it during an outage.

`POST /api/export` is limited to three requests per minute at the route. The server reads the kinds listed in `selfhost/archive.mjs`, including company, setup, registers, history, observations, acknowledgements, test results, audit samples and events. It follows attachment references, including earlier versions and audit pins. The encrypted payload carries a manifest of SHA-256 hashes of the file bytes. See [CSK1](ARCHIVE_FORMAT.md) for the format and the scrypt and AES-256-GCM parameters.

The size check counts serialized register rows plus raw attachment bytes, with a 32 MiB ceiling. The encoded download can be larger. An `Archive limit` failure leaves you needing the database and object recovery path. Monitor growth before a maintenance window. Never delete history to make a backup fit.

The export reads kinds in sequence and fetches files individually. Schedule a quiet period and pause competing updates for a repeatable comparison. The export event is written **after** the bundle is built. Expect that event to be absent from its own archive. The `export-recent` check reads event dates and fails when there is no export or its age exceeds 30 whole days. It cannot know that the browser saved the file or that anyone can retrieve the passphrase.

The archive omits the source key ring, directory Users and Groups, invite links, sessions, sign-in flows, lockouts and the worker snapshot. People records can still contain personal information. Reprovision the directory, confirm current group mappings and issue new scoped invitations before relying on restored access. Review imported Trust Center rules before making the destination reachable.

## Targets

Agree on acceptable loss and downtime with whoever owns the records. The following are example objectives for a small deployment. The repository does not schedule local dumps or guarantee these times.

| Measure | Example objective | Start and finish |
| --- | --- | --- |
| Recovery point objective (RPO) | At most 24 hours of lost work | Last proven consistent point for records **and** files to the simulated outage |
| Recovery time objective (RTO) | At most two hours | Outage to verified access, including a successful attachment read |
| Exercise frequency | Monthly and after schema changes | Restore a recent copy in isolation and record discrepancies |
| Full recovery exercise | Quarterly | An alternate operator recovers both layers and rehearses cutover |

A daily job has little margin against a 24-hour RPO. If yesterday's dump failed, today's successful export does not tell you whether yesterday was covered. Alert on the age of the last usable pair and leave time to retry. A four-hour target needs both layers recoverable within four hours. Versioning alone gives no timestamp for the matching database state.

For AWS, check the 14-day RDS automated backup window separately from AWS Backup. The module selects RDS and S3 for the daily `cron(0 5 * * ? *)` rule with 35 days of retention by default. Confirm both jobs completed and identify a consistent point. One plan can still produce two different completion times. Validate retention against vault lock settings before changing it.

## Restore drill

Use an isolated host, synthetic records and a known attachment for a rehearsal. Keep outbound integrations, production callbacks, background provisioning and public traffic away from the copy. Give the recovery team a baseline made at capture time. Include counts by kind, the latest known synthetic edit, an older file hash, the current file hash and an expected access decision.

### Path A. Prepare a PostgreSQL recovery set

These shell commands are for the database operator on a protected backup host with PostgreSQL client tools. The example uses two operator-defined libpq service profiles, `cisokit_backup` and `cisokit_drill`. They are placeholders for independently verified connections. No profile is shipped. Keep credentials out of command arguments. Use a compatible PostgreSQL client and an encrypted destination outside the checkout.

1. Confirm the backup connection points to the intended source. Use a dedicated backup principal authorized to read the complete database under forced RLS. The restricted application login cannot produce an unrestricted dump. Do not change its privileges or disable policies. A row-security error is a failed backup. Do not accept a tenant-filtered substitute.
2. Record UTC time and pause all writers, including workers, provisioning and manual collection. For a local maintenance window with the correct project selected, `docker compose stop web worker api` leaves the database and store available. Keep them private. The supplied Compose stack publishes no database port. Use your approved internal backup connection or run the client in the database container.
3. Capture the dump while writes are stopped. Use a new private directory per run. This example expects the operator's backup home to be on encrypted storage.

```sh
set -eu
umask 077
run=$(mktemp -d "$HOME/cisokit-backup.XXXXXXXX")
PGSERVICE=cisokit_backup pg_dump --format=custom --file="$run/cisokit.dump"
pg_restore --list "$run/cisokit.dump" > "$run/contents.txt"
(cd "$run" && sha256sum cisokit.dump > cisokit.dump.sha256)
```

4. Review the contents list privately for the three tables and their data, policies, indexes and grants. A list shows that the archive directory can be read. Only a full restore exercises the data. PostgreSQL roles are cluster-level objects. Retain a reviewed role creation procedure separately.
5. While writes remain paused, take the matching object recovery point. For a cold local volume snapshot, stop `store` cleanly before capturing `objects`. Preserve its matching configuration and local secrets separately. If also taking a physical copy of `pg`, use a PostgreSQL-aware backup or shut PostgreSQL down cleanly first. Never copy a running data directory as an ordinary folder.
6. Record the object snapshot reference and capture window beside the dump checksum. Transfer the set through approved encrypted storage and verify the checksum independently. Resume the original services under the operator's change procedure, then check access and worker freshness. Keep testing on a different destination.

For a local Linux Compose backup, the following can replace the `pg_dump` line above when the local provisioning account is authorized and socket authentication permits it. Use a binary-safe shell and no pseudo-terminal. Do not pass a custom-format dump through a text pipeline.

```sh
docker compose exec -T postgres pg_dump -U postgres -d cisokit -Fc > "$run/cisokit.dump"
```

### Path A. Restore the dump and objects

1. Provision a new, empty, isolated database with the required roles already present. Keep the same owner and runtime role names and schema permissions. Use a restore principal able to restore ownership, grants and all data under RLS. A freshly initialized CISOKit Compose database already has tables, so it is unsuitable for this full-schema command.
2. Verify the destination independently with the database owner. Point the drill profile at the **empty** database. Check the connection privately, then use the directory containing the transferred backup as `run`. Compare its checksum with the separately retained value.

```sh
(cd "$run" && sha256sum -c cisokit.dump.sha256)
PGSERVICE=cisokit_drill psql -X -v ON_ERROR_STOP=1 -c \
  "SELECT current_database(), to_regclass('public.records'), to_regclass('public.tenant_keys'), to_regclass('public.transient')"
```

3. Stop if the database identity is wrong or any of those relations already exists. Restore once, retaining ownership and privileges. The service profile supplies the destination database name.

```sh
pg_restore --dbname='service=cisokit_drill' --exit-on-error \
  --single-transaction "$run/cisokit.dump"
```

4. On any error keep the failed target isolated. Check version compatibility, missing roles, ownership and permissions. Start a fresh drill target after correcting the problem. Avoid `--clean` against a shared environment. Compare the catalog with [database hardening](HARDENING.md#database) as the runtime login.
5. Restore the matching object snapshot into a separate store. Restore the original tenant identity and wrapping capability. For AWS use a new database instance and bucket for a recovery-point exercise, check the restored versions and grant the test application access only to its intended resources. Never point a drill worker at the live bucket. Its canary writes an object.
6. Before startup, compare counts with the source baseline. A privileged backup operator can check grouped counts in a single-tenant copy. An application connection without `app.tenant` should see no rows. Do not mistake this isolation result for an empty backup.
7. Treat restored authorization data as stale. A full database restore can bring back previously valid sessions and invitations, including access revoked after capture. Keep ingress closed while the operator invalidates stale access, reconciles directory changes and verifies current assignments. Restore the matching application digest, test sign-in and read old and new evidence before enabling any external route.

### Path B. Restore a CSK1 archive locally

Use PowerShell on Windows with local Docker and a fresh operator shell configured only for this drill. The helper requires a `default` or `desktop-linux` context, an `npipe:` endpoint and no `DOCKER_HOST` override. It targets **only** `cisokit-drill`. It accepts a workspace path ending in lowercase `.cskx`. Use a protected synthetic copy in `.local-review` and keep the master outside the tree.

```powershell
docker context show
docker compose -p cisokit-drill ps --all
docker volume ls --filter label=com.docker.compose.project=cisokit-drill
Get-FileHash -Algorithm SHA256 -LiteralPath .local-review/review.cskx
```

Stop if the project or volumes belong to an earlier drill. Compare the checksum before entering any passphrase. Load the drill-only operator verifier through protected configuration. Confirm port 18190 is unused and the reviewed local image is available. Match the origin to the new port so browser writes pass the origin check.

```powershell
$env:REVIEW_PORT = '18190'
$env:PUBLIC_ORIGIN = 'http://127.0.0.1:18190'
docker compose -p cisokit-drill up -d --no-build --wait api web
if ($LASTEXITCODE) { throw 'Drill startup failed' }
./scripts/restore-local.ps1 -Archive .local-review/review.cskx
```

Keep the worker offline until the restore finishes. Its first scheduled run writes records that make the destination ineligible for restore. Use the masked prompt. For a negative test first try an intentionally incorrect drill passphrase against the empty destination and require refusal. Then rerun the helper with the correct one. Never run Setup first. The loader locks `records` and refuses existing rows except `snapshot`. It rejects a configured external database, evidence bucket or KMS key and accepts only an unset or local HTTP loopback origin with a port.

For current archives look for `Attachment manifest verified` followed by `Restored local archive`. The first message precedes database insertion. It cannot establish completion on its own. Older archives without a manifest require an independent known-file check. Uploads occur before row insertion. A database rollback cannot undo writes to the object store, so retry a partial restore on fresh disposable storage.

Open the drill origin, compare register counts and file hashes, then run `docker compose -p cisokit-drill up -d --no-build --wait worker`. Confirm a new collection. The loader reseals under the destination key, restores row timestamps and recomputes lookup and search terms. Compare application data because resealing changes ciphertext.

After recording results, verify the Docker context and disposable project again. Only when its volumes are approved for destruction use `docker compose -p cisokit-drill down -v`. Close the drill shell. Dispose of temporary copies according to the recovery plan.

## Measure the drill

Record the times for outage, recovery authorization, database availability, object availability, successful login and first verified file read. If the newest consistent pair is 08:00, the incident begins at 09:15 and verification finishes at 09:45, the recovery point gap is 75 minutes and recovery took 30 minutes. Include time spent locating keys and getting approvals.

## Measure a restore drill

Check the latest synthetic edit and an older audit attachment. Compare file bytes with `Get-FileHash -Algorithm SHA256` and compare counts before the worker adds new history. Find a synthetic contact by lookup and a policy by title. Verify public statements, negative access for a deactivated user and an auditor's scope using a newly authorized test link. Stop on any unexplained difference.

The automated browser review writes `.local-review/restore-drill.json` with before and after counts, checksum, decryption, tamper rejection, manifest result and generation time. The PowerShell helper does not create that report. Keep separate evidence of elapsed time and actual recovery permissions.

## Record a recovery drill

### Quarterly DR checklist

- [ ] Have an alternate operator retrieve a recent set and an older retained set. Prove the older wrapping key and recovery permissions still work.
- [ ] Rehearse a missing object or unavailable credential using synthetic fixtures. Record which alert fired and how the team selected another consistent point.
- [ ] Complete the dump restore and a separate archive restore where size permits. Exercise the AWS recovery path if that is where the instance runs.
- [ ] Verify tenant isolation, sign-in, revocation, scoped access, search and downloads. Record only counts, digest comparisons, times and outcomes.
- [ ] Rehearse a traffic switch with one writable destination. Identify changes after the selected recovery point and assign reconciliation before reopening. Leave live DNS untouched during the drill.
- [ ] Compare measured loss and downtime with both targets. Assign each miss an owner and retest date. Confirm temporary access and disposable storage were removed.

Keep a short decision record with the incident or exercise ID, UTC timestamps, recovery set reference, image digest, tested paths, differences and sign-off. A fast restore missing a single pinned attachment still needs investigation. Preserve the original set until the discrepancy is understood.
