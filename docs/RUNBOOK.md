# Operator runbook

This is the page to have open when you are on call for CISOKit. It assumes you deployed with [the three steps](../DEPLOY_WITH_CLAUDE.md) (Compose) or the [AWS module](TERRAFORM.md), and that you can reach the host or the AWS account as the operator. Commands are copy-pasteable. PowerShell is shown first where the repository ships a PowerShell script, and the POSIX shell version follows where one exists.

Ground rules before you touch anything:

- **Never delete a volume, the RDS instance or a key to "fix" startup.** The `local` volume (or the KMS key) is the only way to read the database. Losing it turns every record into noise.
- **Do not add debug logging during an incident.** The application logger redacts by design. Library debug output does not, and that is how credentials end up in log storage.
- **Keep secrets out of tickets and chat.** Logs, the dogfood report and the health endpoints never carry tokens, record contents or email addresses. If you find yourself pasting one, stop.
- **Rehearse on a copy.** Every key operation and every restore gets tried on an isolated project first. The [recovery drills](#recovery-drills) section shows how.

## Deploy

Local: run the [three steps](../DEPLOY_WITH_CLAUDE.md). `docker compose ps` should show web, api, worker, postgres and store healthy and the init job completed. AWS: follow the [operator sequence](TERRAFORM.md#operator-sequence).

Health signals: `/api/health` proves web, api and the database answer. System health shows the last automated check time. If it is older than two minutes, the worker has stopped even when the API is up.

What bootstrap actually does, so you know which step failed when it stops (`scripts/bootstrap.ps1` and `scripts/bootstrap.sh`):

1. Refuses to run if a `STOP` file or a `.env` file exists in the repository root.
2. Runs `node selfhost/config-check.mjs`, which prints missing or invalid setting names only (never values) and checks the shell against the provider and protocol saved by configure.
3. Checks `ADMIN_HASH` has the `s1:<32 hex>:<64 hex>` shape (PowerShell version).
4. Computes the source digest with `node scripts/source-digest.mjs` and builds the image with it as the `SOURCE_DIGEST` build argument.
5. `docker compose up -d --no-build --wait --wait-timeout 150`, so every health check must pass within 150 seconds.
6. Compares the `org.cisokit.source-digest` label on the api, worker and web containers with the digest it just computed. A mismatch means a container is running an image you did not just build.
7. Calls `http://127.0.0.1:<REVIEW_PORT or 8080>/api/health` and expects `{"ok":true}`.

`bootstrap aws` only validates. It runs `terraform init -backend=false`, `validate` and `test` against the mocked provider and prints the commands for your AWS operator. It never plans against an account.

## Health checks

Four layers, from the outside in. Work down the table until one fails.

| Signal | How to read it | What a pass proves |
| --- | --- | --- |
| `GET /api/health` | `{"ok":true}` with 200 | web proxies, api is up, and a transaction with `app.tenant` set can run `SELECT 1`. A database failure surfaces as a non-2xx answer (the API error handler returns 400 `{"error":"Request failed"}`) or a 502 from web if the API is down |
| `GET /api/public/status` | `components` array: Application, Control monitoring, Evidence storage, Evidence monitoring | Evidence storage and Evidence monitoring read the worker's `snapshot`. Both show `Unknown` when the snapshot is older than five minutes, which means the worker is not completing runs |
| Container health | `docker compose ps` | Compose probes: api and web fetch `/api/health` every 4 seconds, postgres runs `pg_isready`, store checks `:9333/cluster/status`, worker fails if `/tmp/heartbeat` is older than 100 seconds |
| System health page | Signed in as an administrator | Key provider and version, every automated check with its detail, last export and release |

Copy-paste versions:

```powershell
# Is the stack answering?
curl.exe -s http://127.0.0.1:8080/api/health
curl.exe -s http://127.0.0.1:8080/api/public/status
docker compose ps

# Why is a container unhealthy? (last probe output)
docker inspect --format '{{json .State.Health}}' (docker compose ps -q worker)

# How old is the worker heartbeat, in seconds?
docker compose exec -T worker node -e "console.log(Math.round((Date.now()-Number(require('fs').readFileSync('/tmp/heartbeat','utf8')))/1000))"

# Which source digest is each container running?
foreach ($s in 'api','worker','web') { "$s " + (docker inspect --format '{{json .Config.Labels}}' (docker compose ps -q $s) | ConvertFrom-Json).'org.cisokit.source-digest' }
```

```sh
curl -s http://127.0.0.1:8080/api/health
curl -s http://127.0.0.1:8080/api/public/status
docker inspect --format '{{json .State.Health}}' "$(docker compose ps -q worker)"
docker compose exec -T worker node -e "console.log(Math.round((Date.now()-Number(require('fs').readFileSync('/tmp/heartbeat','utf8')))/1000))"
for s in api worker web; do docker inspect --format "$s {{index .Config.Labels \"org.cisokit.source-digest\"}}" "$(docker compose ps -q $s)"; done
```

Use your `REVIEW_PORT` instead of 8080 if you changed it. Remember the image is built `FROM scratch`: there is no shell, `curl` or `wget` inside the app containers, so `docker compose exec api sh` fails by design. Use `node -e` as above.

On AWS, the ALB target group health checks `/api/health` on the web container, and the ECS deployment circuit breaker rolls a failing release back by itself.

## Logs

Every line the app writes is one JSON object from `log()` in `selfhost/crypto.mjs`:

```json
{"event":"collection","at":"2026-12-23T14:05:00.000Z","fields":{"failing":0,"drift":0}}
```

| Field | Meaning |
| --- | --- |
| `event` | One of a fixed list. Anything else is written as `unknown` |
| `at` | ISO 8601 UTC timestamp |
| `fields` | Optional. Passed through the redactor: field names matching the deny list (password, token, key, cookie, session, email, tenant, name, address, body, header, query and more) become `[redacted]`, values that look like credentials, email addresses, JWTs, PEM blocks or long base64 become `[redacted]`, and strings over 200 characters become `[long text]` |

The events and what they usually mean on call:

| Event | Written by | When |
| --- | --- | --- |
| `ready` | api, migrate | API listening on 3000, or migration finished (`fields.version` is the key version) |
| `collection` | worker | One run finished. `fields.failing` counts Failed or Error checks, `fields.drift` counts new regressions |
| `write` | api, worker | A record was saved. Volume, not content |
| `login` | api | A session was created (operator, SSO or invite) |
| `denied` | api | Wrong operator passphrase, a valid SSO identity that resolves to no role (inactive, no directory entry without first sign-in provisioning, or unmapped with `SSO_DEFAULT_ROLE=none`), an invalid or revoked invite, a failed sign-in test |
| `invite` | api | An invite was redeemed. `fields.role` is `auditor` or `guest` |
| `export` | api | An encrypted export was downloaded |
| `rejected` | api | The error handler caught a failed request: bad input, a failed query, a group overage, or an SSO token or assertion that failed validation (wrong domain, tenant, signature or audience) |
| `failed` | api, worker, migrate, key maintenance | Startup failed, the database pool errored, the worker loop crashed, or `fields.source` is `directory` for a failed Google directory poll |
| `rotation`, `shred` | key maintenance | Counts from a rotate, resume, rewrap or shred |

Reading them locally. Compose prefixes each line with the service name; `--no-log-prefix` strips it so the JSON parses:

```powershell
docker compose logs --since 1h api worker
docker compose logs --no-log-prefix --since 24h api | Select-String '"event":"denied"'
docker compose logs --no-log-prefix --since 24h api worker | Select-String '"event":"failed"'
```

```sh
docker compose logs --no-log-prefix --since 24h api worker | jq -R -c 'fromjson? | select(.event=="failed" or .event=="denied")'
docker compose logs --no-log-prefix --since 1h worker | jq -R -c 'fromjson? | select(.event=="collection") | .fields'
```

On AWS, logs go to the KMS-encrypted CloudWatch log group `/cisokit/<name>` with stream prefixes `web`, `api`, `worker` and `migrate`, kept 30 days by the module. Export them to longer storage if your policy needs 90 days (see [Logging](HARDENING.md#logging)). The module also creates alarms that publish to its SNS topic: `<name>-5xx` (target 5xx count, threshold 10 per 5 minutes), `<name>-denied-sign-ins` (metric filter on `event = "denied"`, threshold 20 per 5 minutes), `<name>-app-failures` (metric filter on `event = "failed"`, threshold 1) and `<name>-unhealthy` for the target group. A Logs Insights query your operator can run:

```text
fields @timestamp, @logStream, event, fields.failing, fields.source
| filter event in ["failed", "denied", "rejected"]
| sort @timestamp desc
| limit 100
```

## Rollback

| Change | Rollback |
| --- | --- |
| New image locally | `docker compose down`, check out the previous release, `docker compose build api`, `docker compose up -d`. Volumes stay |
| New image on AWS | Set `image` to the previous digest and apply. The service also rolls back automatically on failed health checks |
| Schema change | Schema changes are additive. Old images ignore new columns. Never drop a volume or the RDS instance |
| Identity settings | Restore the previous values in the runtime secret and restart api |

`docker compose down` without `-v` keeps the named volumes (`local`, `database`, `storage`, `objects`, `pg`). Never add `-v` to a production project. The only place this runbook uses `down -v` is the throwaway `cisokit-drill` project.

## Common problems

| Symptom | First action | Confirm |
| --- | --- | --- |
| API unavailable | Check postgres and store health and the app role. Never recreate keys | `/api/health` returns ok and an old evidence file downloads |
| Operator sign-in refused with 429 | Wait 15 minutes. Check the browser opens the exact `PUBLIC_ORIGIN` | Sign in once from the configured origin |
| SSO refused | Start a fresh sign-in, compare issuer, callback URL and email domain, check the person is active in the directory | See [troubleshooting](SSO_SETUP.md#troubleshooting) |
| Worker unhealthy | Check bucket access, then `docker compose restart worker` | Two new check times on System health |
| Checks failing on System health | Read the detail column, fix the named setting, Run checks now | Linked control returns to Passed |
| Upgrade failed | Stop writes, keep volumes, roll back the image | Run the E2E in an isolated project |
| Many people in one office are blocked at sign-in on AWS | The WAF sign-in limit counts one shared NAT or VPN address as one client. Compare the `sign-in-rate` WAF metric with the office's peak | Size `waf_signin_limit` with [Sign-in traffic](HARDENING.md#sign-in-traffic), then test one sign-in from that office |
| A `.sh` script fails on macOS or Linux with `$'\r': command not found` | The tree was copied from a Windows checkout and has Windows line endings | Clone on that machine, or repair as shown in [macOS and Linux](../DEPLOY_WITH_CLAUDE.md#macos-and-linux), then rerun preflight |
| SCIM push fails with 401, 403 or 429 | Read the status. 403 is the source network, 429 the one-minute limit, 401 the token digest | See [Troubleshooting](SSO_SETUP.md#troubleshooting) |
| api restarts in a loop, log shows only `failed` | Startup refuses on purpose and does not say why in the log. Check in this order: postgres healthy, store healthy (the API retries the bucket 20 times, 2 seconds apart), the `local` volume still has its `key` and `tenant` files, the database role is not a superuser and lacks BYPASSRLS | `docker compose ps` shows api healthy and the log shows `ready` |
| Every write returns 403 but reads work | The browser Origin does not equal `PUBLIC_ORIGIN` exactly (scheme, host and port). Common after putting a TLS proxy in front without updating `PUBLIC_ORIGIN` | A save succeeds from the configured origin |
| Everyone was signed out at once | Expected after any key rotate, resume or rewrap, which deletes all sessions and sign-in flows. Otherwise check whether someone restarted with a different `TENANT_ID` or key | People sign in again normally |
| Public status shows Evidence storage `Unknown` | The worker has not written a snapshot for five minutes. Check worker health and the heartbeat age | Status returns to Operational within two minutes of a healthy run |
| Bootstrap says `Source mismatch for <service>` | A container is running an image that was not built from this tree. Rebuild with bootstrap instead of `docker compose up --build` | Bootstrap finishes with `CISOKit healthy on loopback` |
| Bootstrap stops at `Run configure.ps1 in this shell first` | The new shell lost the protected settings | Reload them, then see [Recover after a shell restart](SSO_SETUP.md#recover-after-a-shell-restart) |
| `Port is already allocated` on start | Something else holds 8080 | Set `REVIEW_PORT` to a free port and update `PUBLIC_ORIGIN` to match |

## Incident checklist

1. Contain: restrict ingress (security group or `allowed_cidr`), pause SCIM provisioning in the IdP, revoke outstanding invites from Audit Manager and Trust Center requests.
2. Preserve: note UTC times and event names from logs. Logs never hold tokens or record contents, so do not add debug logging during an incident.
3. Rotate what may be exposed: operator passphrase (`configure.ps1`, update `ADMIN_HASH`), SCIM token, IdP client secret, data key (below). Each requires explicit approval.
4. Recover: if data was altered, restore into a clean instance from the last good export or backup and compare counts.
5. Review: record scope, timeline, containment, recovery and follow-up actions as Remediation items in CISOKit.

## Incident playbooks

These are the incidents operators actually hit. Each one follows the checklist above, with the specific moves filled in.

### Operator passphrase may be exposed

The operator passphrase is a shared break-glass credential with no second factor in this release, so treat any exposure as urgent.

1. Contain: restrict ingress to the admin network while you work.
2. In a protected shell, clear the old verifier and run configure again. It prompts for a new passphrase of at least 24 characters and writes a fresh `ADMIN_HASH` (salted scrypt) into the shell. On macOS or Linux, use `source scripts/configure.sh` with the same provider and protocol.

   ```powershell
   Remove-Item Env:ADMIN_HASH
   ./scripts/configure.ps1 -Provider <current provider> -Protocol <current protocol>
   ./scripts/bootstrap.ps1
   ```

3. On AWS, replace `ADMIN_HASH` in the runtime secret and force a new deployment.
4. Existing operator sessions keep working until they expire (30 minutes idle, 12 hours absolute). If you need them gone now, a data key rotation ends every session. That needs its own approval, see [Key maintenance](#key-maintenance).
5. Review `login` and `denied` events around the exposure window.

### A staff member left but still has access

1. In the IdP, deactivate or unassign the person. With SCIM (Okta, Entra ID, or your Google Workspace bridge), the push sets `active=false`, and the next API request from that person is denied because `roleFor()` checks the directory entry on every request.
2. Without SCIM, check `SSO_JIT`. With first sign-in provisioning, an existing session survives until it expires. For Google Workspace with `GOOGLE_DIRECTORY_TOKEN` set, the worker reconciles sessions against the directory every 15 minutes.
3. Confirm: the `directory-deactivated` check on System health should pass, and People should show the person as Left.
4. If they had admin through a broad group, review that mapping in `SSO_GROUP_ROLES`.

### SCIM token leaked

1. Pause provisioning in the IdP.
2. Follow [Rotate the SCIM token](#rotate-the-scim-token). The old token stops working the moment the API restarts with the new digest.
3. Review Users and Groups created or changed during the window. A leaked token only works from inside `SCIM_SOURCE_CIDRS`, so also ask how a request from an approved network was possible.
4. Check for a `SCIM rate limit` event, which marks the first request over the per-minute limit.

### A Trust Center link was forwarded or misused

1. In Trust Center requests, revoke the invite. Revoking the matching rule also ends every invite it created. Access ends on the next request.
2. Read the events for that invite: NDA acknowledgement, each view and each download is recorded.
3. Tell the legitimate requester through a separate channel and reissue if appropriate.

### Database unreachable

1. `docker compose ps`. If postgres is unhealthy, `docker compose logs postgres`.
2. Check disk space on the host. Postgres stops accepting writes on a full disk long before anything else complains.
3. Do not recreate the `pg` volume. If the data directory is damaged, restore into a new project from backup or the last export ([Restore drill](BACKUP_AND_DR.md#restore-drill)).

### The `local` volume or the KMS key is gone

Be honest with yourself early here: without the wrapping key, the database and object store cannot be decrypted, and no tool in this repository can change that. What you still have:

- **An encrypted export** (`.cskx`). It is sealed with its own passphrase, not the instance key, and the loader reseals everything under the destination key. Restore it into a fresh stack.
- **A backup of the `local` volume** taken separately from the database, as [BACKUP_AND_DR.md](BACKUP_AND_DR.md) recommends.
- On AWS, a KMS key pending deletion can be cancelled within its deletion window. Your AWS operator does that, not this tool.

If you have none of those, record the loss as an incident and rebuild.

## Key maintenance

The tool is outside the HTTP API. It reads JSON on stdin so the tenant id and keys never appear in arguments or logs, and prints counts only. Stop the writers first, because api and worker keep the key ring in memory.

Rotate the data key (local example):

```powershell
docker compose stop api worker
# Type the JSON at the prompt: {"action":"rotate","confirm":"<tenant id>","version":<current version>}
$request = Read-Host 'Maintenance request'
$request | docker compose run --rm -T --no-deps api node selfhost/key-maintenance.mjs
Remove-Variable request
docker compose up -d
```

System health shows the new version. Old key rows stay so older backups remain readable. Records, blind indexes and objects move to the new version. Sessions end, so everyone signs in again.

The same on macOS or Linux, in bash (`read -s` keeps the input off the screen, which matters for `rewrap` with a local key):

```sh
docker compose stop api worker
printf 'Maintenance request: '; IFS= read -rs request; echo
printf '%s' "$request" | docker compose run --rm -T --no-deps api node selfhost/key-maintenance.mjs
unset request
docker compose up -d
```

Where the inputs come from:

- `confirm` is the tenant id. In Compose it is the `tenant` file in the `local` volume, written once by init. On AWS it is `TENANT_ID`. Read it in your protected session and do not paste it into tickets.
- `version` is the current key version shown on System health. If it does not match the newest row in `tenant_keys`, the tool refuses with `Version mismatch` and changes nothing.
- The tool takes advisory lock `728161` (the same one startup uses), refuses an unsafe database role, and locks `tenant_keys`, `records` and `transient` exclusively for the database phase.

Output is one JSON line, for example `{"action":"rotate","records":412,"version":3,"objects":57}`.

Re-wrap under a new wrapping key: action `rewrap` with `nextKey` (64 hex characters, local) or `nextKmsKeyId` (AWS). After it succeeds, replace the local key file in the `local` volume or set `KMS_KEY_ID` to the new key, then start the services. On AWS, KMS automatic rotation already rotates the backing key material yearly without a rewrap.

`rewrap` now validates `nextKmsKeyId` (key ARN, alias ARN, key id or `alias/name`) and unwraps every newly wrapped data key with the new wrapper before the transaction commits. A key policy that allows `Encrypt` but not `Decrypt` aborts the rewrap and leaves the old wrapping in place. The output names the setting to change but never prints it. If startup later fails with "KMS_KEY_ID cannot unwrap tenant key version N", the running configuration does not match the last rewrap.

### Guided data key rotation (rotate, resume, verify, retire)

1. `rotate` adds a version, re-encrypts every record in one transaction, then reseals files and writes a progress record (kind `key-rotations`, key labels only).
2. If file resealing was interrupted, run `resume`. Files already at the newest version are skipped, so repeat it until the output shows `"state":"resealed"`.
3. `verify` opens every record and every file with the newest version. It reports `stale` and `failed` counts and records `verified` only when both are zero.
4. `retire` deletes older `tenant_keys` rows. It is refused unless the latest verify passed for the current version and no record remains on an older version. Older database backups still carry their own key rows, so they stay restorable with the same wrapping key.

### Evidence key change (S3 SSE-KMS)

`EVIDENCE_KMS_KEY_ID` is server side encryption on top of app sealing. Change it in this order: grant the API and worker the new key while keeping the old grant; on the Terraform module, first update the `DenyIncorrectKey` bucket policy statement, the bucket default key in `deploy/aws/main.tf` and the task setting and permissions in `deploy/aws/service.tf` so PUTs under the new key are allowed; run `evidence-rekey` with `nextEvidenceKmsKeyId` (canary round trip first, then each file is put under the new key, checked by HeadObject and read back, and restored under the old key if a check fails); set `EVIDENCE_KMS_KEY_ID` to the new key ARN and restart both services; run `evidence-rekey` again; then `evidence-retire`, which is refused unless `EVIDENCE_KMS_KEY_ID` already names the new key and every file reports and reads with it. Roll back before retire by restoring the old setting and restarting. Disable the old key only after backups that reference it expire. On the Terraform module the data key also protects RDS storage and Secrets Manager; check those, their snapshots and backup vaults before disabling it. Stop the API and worker before DEK `retire`; it re-verifies every record and file and keeps key versions referenced by policy audit history. The tool exits 2 for interrupted, verify-failed or refused steps and 3 for an uncertain rewrap commit; stop on any nonzero status. See [BYOK.md](BYOK.md).

### Customer key revoked or locked

The API and worker re-check the wrapping key every 5 minutes. On AccessDenied, Disabled, invalid state, NotFound, a missing or changed local key, or two failed checks in a row, each process erases its cached data keys and answers 423 to every data request. Hosting and support shows "Locked" with the reason code. The lock never clears by itself: restore the key grant or key file, confirm with a test decrypt in your AWS account, then restart the API and worker.

Crypto-shred a tenant: action `shred`. It deletes sessions, records and wrapped keys in one transaction, then the tenant's objects when the role may delete them. It cannot erase backups, earlier exports or snapshots; record each copy and its retention separately.

Rehearse every key operation on a restored copy first.

## Rotate the SCIM token

The operator generates a replacement in a protected session. Schedule a provisioning pause. Replace the stored digest, restart the API and install the new bearer value in the provider. The old token stops working when the new digest takes effect. Resume with one synthetic user. Check creation, deactivation and denial of the old session. If the push fails, keep provisioning paused and compare configuration names and the provider assignment.

The generation snippet (32 random bytes, SHA-256 digest into `SCIM_TOKEN_HASH`, token only to the clipboard) is in [Directory sync](SSO_SETUP.md#directory-sync). The API compares `SHA-256(bearer)` to `SCIM_TOKEN_HASH` in constant time, and only after the source address passed `SCIM_SOURCE_CIDRS` and the rate limit. Then:

```powershell
# After loading the new SCIM_TOKEN_HASH into this protected shell
node selfhost/config-check.mjs
docker compose up -d --no-build api
```

## Maintenance calendar

| When | Operator check |
| --- | --- |
| Monthly | Confirm automatic KMS wrapping key rotation and recovery access. Check the age of the active tenant data key. |
| Before 365 days or after suspected exposure | Schedule offline data key maintenance with writers stopped. Verify an isolated restore first. |
| After a wrapping key change | Verify the operator rewrap procedure and retain access to old backups through their retention period. |

Initialization writes the local configuration once. The API and worker mount it read only. The database and object store need writable data volumes to persist changes.

The fuller calendar most teams settle into:

| Cadence | Task | Where |
| --- | --- | --- |
| Daily | Glance at System health: last check time under two minutes old, no new Error results | System health |
| Daily (AWS) | Triage any SNS alarm: 5xx, denied sign-ins, app failures, unhealthy targets | [Logs](#logs) |
| Weekly | Read `denied` and `failed` events for patterns. Check host disk space for the `pg` and `objects` volumes | [Logs](#logs) |
| Monthly | Run the [restore drill](BACKUP_AND_DR.md#restore-drill) into `cisokit-drill`. Take an encrypted export (the `export-recent` check fails after 30 days without one). `npm audit --omit=dev --audit-level=high` on the workstation | [Recovery drills](#recovery-drills) |
| Monthly | Review active invites and Trust Center rules. Revoke what an engagement no longer needs | Audit Manager, Trust Center requests |
| Quarterly | Run an access review campaign. Test one sign-in per mapped group and one deactivation | [First sign-in checks](SELF_HOSTING.md#first-sign-in-checks) |
| Quarterly | Rotate the SCIM token and the IdP client secret on your schedule | [Rotate the SCIM token](#rotate-the-scim-token) |
| Yearly | Rotate the data key before the `key-rotation` check fails at 365 days. Rotate the operator passphrase | [Key maintenance](#key-maintenance) |
| Every upgrade | Back up, test the candidate in an isolated project, then apply | [Upgrades](UPGRADE.md) |

## Recovery drills

A drill you have not run is a guess. These four take under an hour each on a workstation and leave nothing behind.

### Drill 1: restore an export

The full procedure and the measurements to record are in [Restore drill](BACKUP_AND_DR.md#restore-drill). The short form on Windows:

```powershell
$env:REVIEW_PORT=18190
$env:PUBLIC_ORIGIN='http://127.0.0.1:18190'
docker compose -p cisokit-drill up -d --no-build --wait api web
./scripts/restore-local.ps1 -Archive .local-review/review.cskx
# Verify counts, open two evidence files, try a wrong passphrase (must fail)
docker compose -p cisokit-drill down -v
Remove-Item Env:REVIEW_PORT, Env:PUBLIC_ORIGIN
```

The restore script only works against the local Docker pipe and the `cisokit-drill` project, and `restore.mjs` refuses to run if `DATABASE_URL`, `EVIDENCE_BUCKET` or `KMS_KEY_ID` is set or `PUBLIC_ORIGIN` is not a loopback `http://127.0.0.1:<port>` address. It also refuses a destination that already has records. Those guards are what make it safe to run on a workstation that also hosts the real instance. The flip side: the loader runs inside the drill api container, which inherits the environment of the shell that started it. If that shell had your production HTTPS `PUBLIC_ORIGIN` loaded for SSO, the loader logs `failed` and the script stops with `Restore refused or failed`. Use a fresh shell with `PUBLIC_ORIGIN` unset or set to `http://127.0.0.1:18190`.

### Drill 2: rehearse a key rotation

Run [Key maintenance](#key-maintenance) against the restored `cisokit-drill` project (add `-p cisokit-drill` to every `docker compose` command). Afterwards check that System health shows the new version, an old evidence file still opens, the `instance-sealed` check passes, and you had to sign in again.

### Drill 3: worker failure

```powershell
docker compose -p cisokit-drill stop worker
# Wait five minutes, then:
curl.exe -s http://127.0.0.1:18190/api/public/status
docker compose -p cisokit-drill up -d --no-build --wait worker
```

Evidence storage and Evidence monitoring should show `Unknown` while the worker is stopped and return to Operational after the next run. If your monitoring did not notice, fix the monitoring.

### Drill 4: deactivation

With a synthetic test account in your IdP: sign in, then deactivate it in the IdP and click anything in CISOKit. With SCIM the next request must fail. Without SCIM, note how long the session survived. That number goes in your access review evidence. [Verify before admitting staff](SSO_SETUP.md#verify-before-admitting-staff) has the full checklist.

## Interrupted object resealing

Only the operator performs maintenance. Keep writers stopped. The database commits the wrapped key, record envelopes, refreshed indexes and session invalidation in one transaction. Object storage commits separately. If the database version advanced but object processing failed, retain previous keys and use the maintenance input action resume with the confirmed tenant and current version. This repeats object resealing without advancing the version. Verify the evidence canary and attachment downloads before restarting writers. If the database version did not advance, investigate the failed transaction before retrying.

The resume input looks like this, with `version` set to the new version the rotation already committed:

```json
{"action":"resume","confirm":"<tenant id>","version":<current version>}
```

Resealing is safe to repeat. Each object is downloaded with whatever key version its `<version>.` prefix names, then uploaded under the current key. Objects that already moved just get resealed again.
