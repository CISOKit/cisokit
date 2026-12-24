# Upgrade and maintenance

## Versions

Check release notes for manual steps and confirm CSK1 compatibility against the candidate. System health shows the running release.

Keep the exact version from package.json, including its release candidate suffix, with the deployment revision and recovery point.

### Identify the build you can actually restore

Three identifiers answer different questions. Compare each one with the same kind of identifier from the review.

| Identifier | What it tells you | Where to look |
| --- | --- | --- |
| Source digest | Which packaged paths and bytes the review used | `node scripts/source-digest.mjs` and `org.cisokit.source-digest` on a review build |
| Local image ID | Which local image a container was created from | Container `.Image` and image `.Id` in Docker |
| Registry digest | Which immutable registry artifact the task definition requests | Repository reference ending in `@sha256:` and 64 lowercase hex characters |

Retain the working image. Local builds can lack a registry digest or source label. Investigate missing evidence before promotion.

## Before you upgrade

Check volume ownership on a rehearsal copy. The local database runs as UID 70 and the object store runs as UID 1000. If an older object volume belongs to root, restore the encrypted export into fresh volumes or have the operator migrate ownership offline. Keep the original volumes intact until the rehearsal passes.

### Pre-upgrade checklist

- [ ] Name the change owner, database operator and person authorized to call rollback. Set a deadline that leaves the measured restore time inside the maintenance window. If recovery takes 40 minutes and the window is one hour, a decision at minute 45 is already late.
- [ ] Compare `Dockerfile`, `docker-compose.yml`, `.env.example`, `selfhost/migrations` and the selected deployment files between releases. Identify changes to the base images, database major version, object store and volume layout. Give a database major upgrade its own tested procedure.
- [ ] Record the current Compose project name or ECS service and task revision, selected image, storage references and tenant identity in protected inventory. Confirm the old image is still available. Avoid full container inspection output and rendered Compose output in a change ticket.
- [ ] Download a CSK1 export if it fits the 32 MiB limit. Verify [recovery](BACKUP_AND_DR.md#restore-drill) of the database, objects and keys separately.
- [ ] Check disk and inode headroom for image layers, database indexes, temporary work and the retained fallback. Measure startup and index backfill against a representative copy.
- [ ] Recheck the public origin, callback, group mapping, default role and provisioning source networks. Load protected settings in the deployment shell and run `node selfhost/config-check.mjs` for a local installation. The saved selection cannot supply missing secret values.
- [ ] Plan the write freeze. Include the worker, manual checks, provisioning and any clients that can submit changes without an open browser. Defer key maintenance to a separate window.

Use the same Compose project throughout. Include its explicit `-p` argument if you normally specify one.

```powershell
docker compose ls
docker compose ps --all
docker compose images
foreach ($service in 'api','worker','web','postgres','store') {
  $id = docker compose ps -q $service
  if (!$id) { throw "Missing service $service" }
  docker inspect --format '{{.Name}} {{.Image}}' $id
  docker inspect --format '{{range .Mounts}}{{.Destination}} {{.Type}} {{.Name}}{{println}}{{end}}' $id
}
```

Compare the volume names with the last known good inventory. In particular, `local` holds the tenant and wrapping key, `pg` the database and `objects` the store data. If any appears to be new, stop before starting the candidate. A healthy empty workspace can mean you selected another project.

## Test the candidate

```powershell
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npm run lint
npm run review:docker
```

Use a clean review checkout. Initialize the locked Terraform provider for local validation and cache the pinned Semgrep image from CI before the Docker review. Run the default review with synthetic data, away from live credentials. Keep any required recovery files outside the review output directory.

Match the source digest in `review-run.json` and `evidence-index.json` under `.local-review`. Check the image ID, `restore-drill.json` counts and hashes, and `dogfood.json` role checks. An unavailable scanner is an open check, including Trivy without its offline database.

### Pin the candidate once

Compose uses `cisokit-review:` followed by `REVIEW_IMAGE_TAG`, defaulting to `local`. Web, API, worker and init share that reference. Keep a unique tag for each reviewed build. Do not overwrite the fallback tag. The PostgreSQL and SeaweedFS references are pinned separately in Compose. The Node base images are pinned in the Dockerfile.

Use the retained review image on the same Docker daemon. Confirm the review succeeded before tagging.

```powershell
$review = Get-Content -Raw .local-review/review-run.json | ConvertFrom-Json
$source = node scripts/source-digest.mjs
if ($LASTEXITCODE -or !$source -or $source -ne $review.sourceDigest) {
  throw 'Candidate source differs from the review'
}
$image = $review.imageId.Trim()
if ($image -notmatch '^sha256:[0-9a-f]{64}$') { throw 'Missing review image' }
$labels = docker image inspect --format '{{json .Config.Labels}}' $image | ConvertFrom-Json
if ($LASTEXITCODE -or $labels.'org.cisokit.source-digest' -ne $source) { throw 'Image label mismatch' }
$env:REVIEW_IMAGE_TAG = 'candidate-' + $image.Substring(7,16)
$ref = "cisokit-review:$env:REVIEW_IMAGE_TAG"
docker image tag $image $ref
if ($LASTEXITCODE) { throw 'Candidate tagging failed' }
```

Recover a missing build from approved storage or repeat review. For ECS use the published registry digest.

## Verify the upgrade in staging

The first start fills the keyed search index from existing records. Allow extra time for that step. Stop older writers before upgrading. If you roll back and edit records with an older version, have the database operator clear the derived search terms before upgrading again so startup rebuilds them.

Build a small baseline that will reveal a partial upgrade. Use a synthetic control linked to evidence, replace the file once, pin the earlier version to an audit request and record both file checksums. Include a policy with an acknowledgement and a risk with a review date. Keep expected counts and outcomes separate from the recovery copy.

1. Restore the old release in isolation and verify the baseline **before** applying changes. A mismatch here belongs to the recovery procedure.
2. Time the writer shutdown, owner transaction, application initialization and first worker collection separately. Watch for blocked database sessions and disk pressure during index creation.
3. Verify a long title prefix and an owner lookup. Rename the synthetic record to an unrelated title and confirm the old unique term disappears. Check the original file through the audit request and the replacement through the vault.
4. Rehearse the actual fallback on this staging copy. If the previous image cannot open a new record or read both files, plan a matched data restore and agree how to reconcile writes after cutover.

## Apply

### Compose maintenance window

Close ingress and pause upstream provisioning. Confirm you are in the intended project with the candidate tag selected and all protected settings loaded. Capture the final consistent recovery point while writers are stopped. Keep the existing database and store available for the owner step.

```powershell
docker compose stop web worker api
if ($LASTEXITCODE) { throw 'Writers did not stop' }
docker compose ps --all
```

Complete the [database ownership](#database-ownership) procedure below before continuing. Confirm that no other project or task writes to these stores. Recheck the local reference against the recorded candidate ID.

```powershell
$selected = docker image inspect --format '{{.Id}}' $ref
if ($LASTEXITCODE -or $selected -ne $image) { throw 'Unexpected candidate' }
docker compose up -d --no-build --wait
if ($LASTEXITCODE) { throw 'Keep ingress closed and inspect service state' }
docker compose ps --all
foreach ($service in 'api','worker','web') {
  $id = docker compose ps -q $service
  if (!$id) { throw "Missing $service" }
  $running = docker inspect --format '{{.Image}}' $id
  if ($LASTEXITCODE -or $running -ne $image) { throw "Unexpected image for $service" }
}
```

`--no-build` prevents an unreviewed rebuild during startup. Check the dependency image pins as part of the same change. Do not use `down -v` during an upgrade. It can remove the very volumes needed for rollback.

### AWS maintenance window

The operator publishes the reviewed artifact, verifies the scan and records the complete ECR digest reference. Review the change to `image` in [the deployment module](TERRAFORM.md). It feeds **both** task definitions. Applying a new digest to an enabled service can start the rollout before the one-off task has run.

For a planned outage, use a separately reviewed change with the current image and `enable_service=false` to reach zero tasks. Confirm old writers have stopped. Take the final recovery set, apply owner SQL, then review the candidate digest with service still disabled. Run exactly one candidate migration revision in the private subnets with the app security group. Check the stopped container's exit code and the expected `ready` event. Keep service disabled on failure.

After success, review the plan enabling the service at the tested digest. Check two healthy targets and the actual running revisions. The circuit breaker can roll back a failed deployment. It cannot undo SQL or validate a user workflow. If continuous availability is required, engineer and rehearse a separate staging mechanism for the migration definition and prove mixed-version compatibility before relying on rolling replacement.

## Roll back

First close ingress, stop candidate writers and record the time of the last accepted change. Preserve the failed state for investigation under the same controls as a backup. Decide whether the incident changes data or only application behavior.

| Finding | Recovery choice |
| --- | --- |
| Candidate fails before migration commits | Confirm the transaction rolled back and verify the previous schema before restarting the old build |
| Migration committed, old build passed compatibility rehearsal | Restore the previous application image and matching settings, leaving compatible schema additions in place |
| New writes cannot be read safely, a file is missing or compatibility is unknown | Recover the matching database, object versions and keys into an isolated replacement |
| Only a verified CSK1 copy is available | Restore into a clean local instance, reconcile the recovery gap and rebuild access before switching |

For Compose, use the previous deployment files, reload their protected configuration and select the retained old tag through `REVIEW_IMAGE_TAG`. Verify the tag resolves to the recorded old ID before repeating `docker compose up -d --no-build --wait` and the service ID checks with the old expected ID. For AWS, review the prior digest and task settings with the operator. Keep the same tenant, bucket and key references unless you are intentionally switching to a verified recovery environment.

Do not reverse migrations by dropping columns or indexes on the live database. If you switch to restored data, account for every change after capture and designate one writable copy. Repeat sign-in, access, search, evidence and worker tests before routing traffic. Keep the failed deployment isolated until the recovery owner accepts the result.

## Notes for 0.2.0

- Replace a plain digest with a salted scrypt verifier through protected configuration, then rerun `scripts/configure.ps1`.
- Setup can add the Essentials set to an existing instance. Starter records use stable ids, so running it twice adds nothing.
- Requirement titles from 0.1 remain valid crosswalk choices.
- Restart api and worker after the upgrade so the worker starts the new collectors.

## Database ownership

Fresh projects initialize the schema as `cisokit_owner`. Recreating containers on existing volumes does not repeat that step.

Existing volumes retain their original ownership and migration path. To adopt the split, restore an encrypted archive into a fresh isolated project and verify register counts, search, evidence downloads and sign-in before switching traffic. Reprovision directory entries and issue new invitations. Retain the previous stack offline until rollback is no longer needed.

### Owner transaction for this revision

The example assumes a protected `psql` connection to the correct database, permission to assume `cisokit_owner`, the existing `app` login and a working directory at the repository root. Use `psql -X` and verify the destination privately first. Run this as a reviewed script with error stopping enabled. If a command fails in an interactive session, roll back and close the session before troubleshooting.

```sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE cisokit_owner;
SET LOCAL search_path = public;
\i selfhost/migrations/001-tenant-store.sql
\i selfhost/migrations/002-search-and-session.sql
GRANT SELECT, INSERT, UPDATE, DELETE ON records, tenant_keys, transient TO app;
COMMIT;
```

This mirrors the current ordered files in `selfhost/postgres.sh`. Migration 001 refreshes policies even when tables already exist. Schedule the locks accordingly. A legacy table owned by a different principal needs a separate ownership plan. Do not grant owner membership to the application as a shortcut.

At startup `initialize()` in `selfhost/db.mjs` takes transaction advisory lock 728161 and checks the role. It executes the sorted SQL files only if the login has CREATE on schema `public`. It checks forced row security and policies for all three tables and loads the tenant key ring. The migration task calls the same function. A successful startup on a legacy installation does not establish that the restricted path was tested.

## Check access and reviews after upgrading

Reissue auditor links from Audit Manager. Earlier links without an audit reference cannot read requests. Admin clients posting to `/api/invite` now supply the audit ID in `audit` and optional lifetime in `days`. The server derives the recipient and role. Issue NDA access through the Trust Center request approval flow.

Verify a runtime connection without tenant context sees no rows even after a tenant transaction commits.

NDA statements with a blank approved email now stay hidden until an administrator assigns a named reader or selects Every approved reader. Review old statements before inviting guests again. Auditor invites grant no NDA access. Confirm the result with two different guest addresses. Keep the old encrypted export until the restore drill and access checks pass.

## Decide whether to switch over

Require the pilot checks to pass and a tested fallback to be available. Keep the old stack offline to prevent competing writes.

## Check the database changes

Check disk space before indexing. Verify that samples from older audits without a period still download.

Run these catalog checks after the owner transaction. Compare the results with the reviewed SQL and the [runtime role checks](HARDENING.md#database).

```sql
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema='public' AND
  ((table_name='records' AND column_name='search_terms') OR
   (table_name='transient' AND column_name='started'));

SELECT indexname, indexdef FROM pg_indexes
WHERE schemaname='public'
  AND indexname IN ('directory_identity','contact_lookup',
                    'record_search','active_sessions');
```

Expect the search array and session start timestamp. Check that `record_search` uses GIN, `active_sessions` covers tenant, purpose and expiry, and directory uniqueness applies only to Users and Groups. A matching index name alone cannot prove its definition. There is no migration history table in these two files. Retain the actual filenames and source revision with the change record.

## Decide whether to keep the upgrade

Decide before the rollback deadline. Preserve the previous recovery set through the agreed observation period.

## Check the upgrade before admitting users

Keep ingress closed on any unexplained count difference, missing evidence or unexpected access.

### Post-upgrade smoke checks

```powershell
curl.exe --fail --silent --show-error http://127.0.0.1:8080/api/health
docker compose exec -T worker node -e "console.log(Date.now()-Number(require('fs').readFileSync('/tmp/heartbeat')))"
```

Adjust the port for your project. The first command should return `{"ok":true}`. The second reports heartbeat age in milliseconds. Compose flags an age above 100000. Repeat after another collection and confirm a fresh result in System health. On AWS use the real HTTPS origin and worker collection events.

- [ ] Confirm the running version and artifact identity across every replica. Check login and logout from a clean browser.
- [ ] Repeat the pilot group and deactivation checks, then verify viewer restrictions and the auditor's assigned scope.
- [ ] Compare baseline counts, both evidence hashes and search results. Test writes only with approved synthetic data in staging.
- [ ] Review `failed` and `denied` counts, database pressure and worker freshness. Confirm backup scheduling and the rollback owner's availability before releasing the freeze.
