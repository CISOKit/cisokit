# Integrations

This handbook covers everything that moves data into or out of a CISOKit instance automatically: the collectors that test your controls, the cloud, identity and code hosting readers behind them, the SCIM provisioning endpoint, the optional Trust Center CRM lookup, and the HTTP routes you can script against to bring your own evidence.

Collectors read and never change the systems they look at, and results carry counts and fixed messages, never provider responses. Failures give `Error` or `Not run` with a short fixed message instead of a stack trace full of account ids. That keeps evidence clean of personal data; the troubleshooting section shows how to work with it.

Sources include routes in `selfhost/api.mjs`, `selfhost/ai-routes.mjs` and `selfhost/interactivity.mjs`, checks in `selfhost/collectors.mjs`, `aws-checks.mjs`, `idp-checks.mjs` and `github-checks.mjs`, wiring in `selfhost/runtime.mjs` and `selfhost/worker.mjs`.

## How collection works

1. The worker container (`node selfhost/worker.mjs`) logs collection results or a redacted failure, refreshes `/tmp/heartbeat` and waits 60 seconds before trying again. A current heartbeat means the worker is running. Check the logs for collection failures.
2. An admin can run the same collection on demand with **Run checks now** in System health, which calls `POST /api/cloud/check`. Completing setup also runs one collection.
3. Both paths take a per-tenant advisory lock (`withCollectionLock`), so a manual run and a scheduled run never interleave writes.
4. Each check returns one of the four `Test result` choices: `Passed`, `Failed`, `Error` or `Not run`, plus a detail string of at most 200 characters. `defineCheck` in `collectors.mjs` rejects any detail that the redacting logger would alter, so emails, long tokens and URLs with credentials cannot end up in a result.
5. `record()` applies results to every control whose hidden `check` field names that check id:
   - the control's `Test result` and `Last tested` are updated, and a `control-tests` row is written, when the result changed, when the last recorded result is more than a day old, or when the control has never been tested;
   - a change from `Passed` to `Failed` or `Error` writes an `observations` row (drift) and opens one `Investigate: <control>` remediation item due in seven days, unless the control already has an open one.
6. The run also opens `Refresh evidence` items for stale evidence files, `Review supplier` reminders for suppliers past their review date, and `Collect acknowledgements` reminders for policies approved more than 14 days ago that not every active person has acknowledged. Then it saves the `snapshot` singleton.

A check that has no data source returns `Not run`. **Not run is never evidence of a pass.** If a control shows Not run, you have no automated test for it, whatever the dashboard colour suggests.

### Binding checks to controls

Starter setup creates controls from `catalog.mjs` and, when the matching connection is configured at API start, from `awsControls`, `githubControls` and `idpControls`. Those controls carry the `check` id. The generic edit form never sets `check` (it is in the `hidden` list in `api.mjs`), so you cannot bind a check by editing a control. If you add a connection after setup, restart the API with the new settings and repeat starter setup; starter records use stable ids, so setup does not duplicate them.

You can list what this build supports at any time:

```sh
# Staff session required. Returns id, collector, label and requirement for each check.
curl -s -b cookies.txt https://cisokit.example.com/api/checks/catalog | jq .
```

## Check catalog by collector

The full table also lives in the [automated check catalog](guides/automated-checks.md#automated-check-catalog). This section adds what each check reads and what it needs.

### Program checks (always on)

These read your own CISOKit records. No external access.

| ID | Passes when | Reads |
| --- | --- | --- |
| `asset-inventory` | Every asset has an Owner and a Location | `assets` |
| `access-review-current` | No access review entry is empty or `Pending` | `access` |
| `vendors-reviewed` | Every supplier has Questionnaire status `Reviewed`, a non-pending Decision, and is not past its review date | `vendors` |
| `actions-overdue` | No open remediation item is past its Due date | `actions` |
| `policies-approved` | Every policy is `Approved` | `policies` |
| `policies-acknowledged` | Every active person acknowledged the current version of every approved policy | `policies`, `acknowledgements`, `people` |
| `risks-reviewed` | Every risk has a Review date that has not passed | `risks` |

A supplier with no Review date gets a due date from its Tier and last review: Critical 180 days, High and Medium 365, Low 730.

### Directory checks (always on, need SCIM data)

| ID | Passes when | Reads |
| --- | --- | --- |
| `directory-inactive-members` | Every member of an active SCIM group is an active SCIM user | `Users`, `Groups` |
| `directory-deactivated` | Nobody whose People Status is Left, Inactive or Departed still has an active SCIM account | `people`, `Users` |

Without SCIM provisioning these report `Not run` (no directory records). See [SSO_SETUP.md](SSO_SETUP.md) for provisioning.

### Instance checks (always on)

| ID | Passes when | Needs |
| --- | --- | --- |
| `instance-sealed` | A random canary object seals and opens with the current data key | Object store reachable |
| `storage-private` | All four bucket public access blocks are on | AWS bucket: `s3:GetBucketPublicAccessBlock`. Local store reports Not run |
| `storage-versioned` | Bucket versioning is `Enabled` | AWS bucket: `s3:GetBucketVersioning`. Local store reports Not run |
| `key-rotation` | Current data key version is at most 365 days old, and on KMS, automatic key rotation is on | `kms:GetKeyRotationStatus` when `KMS_KEY_ID` is set |
| `export-recent` | An encrypted export happened in the last 30 days | `events` |

The bucket inspection also calls `GetBucketEncryption`; the Terraform task policy grants `s3:GetEncryptionConfiguration` for it.

### AWS checks

Enabled when both `AWS_REGION` and `KMS_KEY_ID` are set (`runtime.mjs`), which in practice means the AWS deployment in `deploy/aws`. On the Compose stack they report `Not run` with "Runs on AWS deployments".

Credentials come from the default AWS SDK chain, which on ECS is the task role. No keys go in configuration. Each SDK call uses `maxAttempts: 2` and a 6 second timeout. Regional services (EC2, GuardDuty, RDS) are read in `AWS_REGION` only, so a GuardDuty detector in another region does not count.

| ID | Passes when | IAM actions (same names as the API calls) |
| --- | --- | --- |
| `aws-credential-report` | The existing credential report is under 24 hours old, root has no active access keys, and every user with a console password has MFA | `iam:GetCredentialReport` |
| `aws-cloudtrail` | At least one multi-region trail is logging | `cloudtrail:DescribeTrails`, `cloudtrail:GetTrailStatus` |
| `aws-root-mfa` | `AccountMFAEnabled` is 1 | `iam:GetAccountSummary` |
| `aws-root-access-keys` | `AccountAccessKeysPresent` is 0 | `iam:GetAccountSummary` |
| `aws-password-policy` | Minimum password length is at least 14 (no policy counts as a failure) | `iam:GetAccountPasswordPolicy` |
| `aws-console-mfa` | Every IAM user with a login profile has an MFA device | `iam:ListUsers`, `iam:GetLoginProfile`, `iam:ListMFADevices` |
| `aws-access-key-age` | No active user access key is older than 90 days | `iam:ListUsers`, `iam:ListAccessKeys` |
| `aws-s3-account-block` | All four account-level public access blocks are on | `s3:GetAccountPublicAccessBlock` (via S3 Control, after `sts:GetCallerIdentity`, which needs no grant) |
| `aws-ebs-default-encryption` | EBS encryption by default is on | `ec2:GetEbsEncryptionByDefault` |
| `aws-guardduty` | A detector in the region has Status `ENABLED` | `guardduty:ListDetectors`, `guardduty:GetDetector` |
| `aws-admin-ports` | No security group allows `0.0.0.0/0` or `::/0` on all protocols, or on a TCP or UDP range that includes 22 or 3389 | `ec2:DescribeSecurityGroups` |
| `aws-rds-encrypted` | Every DB instance has storage encryption | `rds:DescribeDBInstances` |

The detail is always `<n> exceptions`. An `AccessDenied`, `AccessDeniedException`, `UnauthorizedOperation` or `ForbiddenException` gives `Error` with "Permission missing for this check". Any other failure gives `Error` with "Check could not complete".

The minimum read-only policy for the collectors is exactly the list `deploy/aws/service.tf` attaches to the runtime role. If you run the AWS checks from a role you manage yourself, this is the statement to copy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Resource": "*",
      "Action": [
        "cloudtrail:DescribeTrails", "cloudtrail:GetTrailStatus",
        "iam:GetAccountSummary", "iam:GetCredentialReport", "iam:GetAccountPasswordPolicy",
        "iam:ListUsers", "iam:GetLoginProfile", "iam:ListMFADevices", "iam:ListAccessKeys",
        "s3:GetAccountPublicAccessBlock",
        "ec2:GetEbsEncryptionByDefault", "ec2:DescribeSecurityGroups",
        "guardduty:ListDetectors", "guardduty:GetDetector",
        "rds:DescribeDBInstances"
      ]
    }
  ]
}
```

The instance checks add bucket-scoped `s3:GetBucketPublicAccessBlock`, `s3:GetBucketVersioning` and `s3:GetEncryptionConfiguration`, and key-scoped `kms:GetKeyRotationStatus`, all already in the module.

Gotcha: the collector never generates a credential report, and the task role is not granted `iam:GenerateCredentialReport`. Something you control has to generate one at least daily (for example a scheduled job in your own tooling with its own role). Without a fresh report, `aws-credential-report` shows `Error`. The [automated check catalog](guides/automated-checks.md#credential-report) notes the same rule.

### AWS multi-account scope

By default the AWS checks read the deployment account through the task role. To cover other accounts, declare them. A declared list replaces the default scope completely: the deployment account is read only if you declare it too, with a role in it.

| Setting | Rule |
| --- | --- |
| `AWS_CHECK_ACCOUNTS` | Comma-separated `<account id>=<role ARN>` pairs, up to 50. The account ID is 12 digits. The ARN must be an IAM role in that same account (`arn:aws:iam::<account>:role/<optional path/><name>`), and every ARN must use one partition |
| `AWS_CHECK_EXTERNAL_ID` | Required with a declared list. 2 to 1224 characters from letters, digits and `+=,.@:/-`. Sent as the STS external ID. Keep it in Secrets Manager rather than a plain environment value |
| `AWS_CHECK_REGIONS` | Optional, up to 10 comma-separated regions. Defaults to `AWS_REGION`. Regional checks run in each one |
| `AWS_REGION` | Required. STS is called in this region |

The API and worker validate the declared scope before contacting AWS. Deployment and check regions must be listed in the regional endpoint catalog in `selfhost/aws-checks.mjs` and belong to the role partition. Configure all multi-account settings together. An invalid declaration makes every AWS check `Error`; it never falls back to the deployment account. With all three multi-account settings unset, the single-account behavior above is unchanged.

For each declared account, once per collection run:

1. `sts:AssumeRole` on the declared role with `ExternalId`, `RoleSessionName` `cisokit-evidence` and `DurationSeconds` 900.
2. `sts:GetCallerIdentity` with the new session. The returned `Account` must equal the declared account and the `Arn` must equal `arn:<partition>:sts::<account>:assumed-role/<role name>/cisokit-evidence`. Anything else marks the account unavailable.
3. The twelve checks read with that session. Account-level checks (IAM, CloudTrail, account storage settings) run once in the first region. Regional checks (`aws-ebs-default-encryption`, `aws-guardduty`, `aws-admin-ports`, `aws-rds-encrypted`) run in every declared region.

The session credentials live only in memory for that run and are then dropped. They are never written to the database, logs, receipts or population files. SDK clients use the standard AWS endpoints (`ignoreConfiguredEndpointUrls`), two attempts and a 6 second timeout per call, and the same bounded paging as the single-account checks.

Results are aggregated across accounts. Totals and failures are summed and the detail reads `<n> exceptions across <m> accounts`. If any declared account cannot be assumed, fails the identity check, refuses a call or returns a partial page, the check is `Error` for the whole scope ("Permission missing for this check" when a call was refused, otherwise "Check could not complete"), even when the other accounts pass. The **Recent provider runs** list on the Scheduled collection panel (admins only) shows how many accounts were declared and which account IDs were unavailable. Incomplete runs also identify accounts with observed failures. The sealed JSON includes the account scope and applicable regions, including targets with no matching items. An empty aggregate inventory returns `Not run`. Account IDs never appear in the check detail, control tests or public status.

**Role in each target account.** Trust policy, with your deployment account's runtime role as the only principal and the external ID required:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "AWS": "arn:aws:iam::111122223333:role/cisokit-runtime" },
      "Action": "sts:AssumeRole",
      "Condition": { "StringEquals": { "sts:ExternalId": "<your external ID>" } }
    }
  ]
}
```

Permissions: attach exactly the read-only statement shown above for the deployment account (the fifteen `Describe`, `Get` and `List` actions). That is the least-privilege set. A broad managed audit policy also works but grants far more read access than these checks use. Do not grant `iam:GenerateCredentialReport`; schedule credential report generation in each account yourself, as the gotcha above describes. Keep the role's maximum session duration at its default; CISOKit asks for 15 minutes.

**Grant in the deployment account.** Add one statement to the runtime role, listing the declared role ARNs and nothing wider:

```json
{ "Effect": "Allow", "Action": "sts:AssumeRole", "Resource": ["arn:aws:iam::444455556666:role/CISOKitEvidenceRead"] }
```

The `deploy/aws` module does not pass these settings or this grant by default. Add `AWS_CHECK_ACCOUNTS` and `AWS_CHECK_REGIONS` to the `api` and `worker` container environment, `AWS_CHECK_EXTERNAL_ID` as a Secrets Manager reference for both, and the statement above to the runtime role policy, in your reviewed fork of `deploy/aws/service.tf`. Then use **Test AWS** on the Scheduled collection panel; it reads without saving evidence.

The account IDs above (`111122223333`, `444455556666`) are documentation examples.

### Identity provider checks (Okta)

Enabled when `SSO_PROVIDER=okta` and `OKTA_CHECKS_TOKEN` is set. This connection is separate from sign-in and from SCIM: it uses its own token, and you can turn it off without touching how people sign in.

| Setting | Role |
| --- | --- |
| `OKTA_ISSUER` | Its origin is the API base. Must be `https`, with no port and no embedded credentials |
| `SSO_DOMAIN` | Only accounts whose email ends in `@<domain>` are counted |
| `OKTA_CHECKS_TOKEN` | Okta API token, sent as `Authorization: SSWS <token>` |
| `IDP_MAX_ADMINS` | Upper limit for administrator count, default 5 |

Calls, all `GET` with `redirect: "error"`:

- `/api/v1/users?limit=200&filter=status eq "ACTIVE"` (paged by the `Link: rel="next"` header)
- `/api/v1/users/{id}/factors` for each in-domain active user, four at a time
- `/api/v1/users/{id}/roles` for each in-domain active user, four at a time

| ID | Passes when |
| --- | --- |
| `idp-mfa-enrolled` | Every in-domain active account has an ACTIVE factor of type push, sms, call, webauthn, u2f, token, token:software:totp or token:hardware |
| `idp-admin-count` | Between 1 and `IDP_MAX_ADMINS` accounts hold an ACTIVE admin role |
| `idp-stale-accounts` | No active account has gone 90 days without sign-in (creation date counts if it never signed in) |
| `idp-directory-drift` | The set of active in-domain Okta accounts equals the set of active in-domain SCIM users in CISOKit |

One snapshot is read per collection and shared by the Okta checks. Limits: 2000 rows and 30 pages per listing, and one 15 second time budget for the whole snapshot. A directory larger than 2000 active users reports `Not run` with "Directory larger than this check reads".

Permissions: Okta API tokens act with the permissions of the admin who created them. Create the token from a dedicated service admin holding a read-only administrator role. If the factor or role reads are refused, the affected checks show `Error` with "Permission missing for this check" while the drift and stale checks keep working, by design.

Gotcha: in a larger org, per-user factor and role calls can use up the 15 second budget. When that happens `idp-mfa-enrolled` and `idp-admin-count` show `Error` ("Check could not complete") even though permissions are fine. Okta rate limits make this worse.

### Google Workspace directory reconciliation

This is not a check and produces no test results. It is a worker-only safety net for Google Workspace sign-in.

- Enabled when `SSO_PROVIDER=google_workspace` and `GOOGLE_DIRECTORY_TOKEN` is set. In Compose, only the `worker` service receives `GOOGLE_DIRECTORY_TOKEN`.
- Every 15 minutes, the worker reads `https://admin.googleapis.com/admin/directory/v1/users?domain=<SSO_DOMAIN>&maxResults=500&fields=nextPageToken,users(primaryEmail,suspended,aliases)` with `Authorization: Bearer <token>`, up to 30 pages.
- For every signed-in identity provider session whose email is in the domain and is suspended or missing from the directory, it marks the matching People record `Left`, deletes the sessions, and writes one `Workspace sessions revoked` event with the count.
- A read failure logs `{"event":"failed","fields":{"source":"directory"}}` and retries on the next loop.

The token needs read access to users through the Admin SDK Directory API (the `admin.directory.user.readonly` scope is the narrow choice). Google OAuth access tokens are short lived. Plan how your protected environment refreshes this value, otherwise reconciliation quietly stops after the token expires and you only see `failed` log lines.

### GitHub checks

Enabled when `GITHUB_ORG` or `GITHUB_REPOS` is set. `GITHUB_TOKEN` is then required.

| Setting | Rule |
| --- | --- |
| `GITHUB_ORG` | Organization login, 1 to 39 letters, digits or hyphens |
| `GITHUB_REPOS` | Up to 20 comma-separated repository names in that organization |
| `GITHUB_TOKEN` | Sent as `Authorization: Bearer <token>` with `Accept: application/vnd.github+json` |

Every call is a `GET` to `https://api.github.com/` with no redirects and a 6 second timeout.

| ID | Passes when | Calls |
| --- | --- | --- |
| `github-mfa` | `two_factor_requirement_enabled` is true on the organization | `GET /orgs/{org}` |
| `github-review` | Each listed repository's default branch protection requires at least one approving review | `GET /repos/{org}/{repo}`, `GET /repos/{org}/{repo}/branches/{branch}/protection` |
| `github-scanning` | `security_and_analysis.secret_scanning.status` is `enabled` on each listed repository | `GET /repos/{org}/{repo}` |
| `github-alerts` | Dependency (vulnerability) alerts are enabled on each listed repository | `GET /repos/{org}/{repo}/vulnerability-alerts` (expects 204) |

Detail: `<failures> of <total> need review`.

Permissions: GitHub only returns the organization 2FA field and the repository `security_and_analysis` block to callers with administrative read access, and the branch protection and vulnerability alerts endpoints need it too. A fine-grained token with read-only **Administration** and **Metadata** on the selected repositories, plus read-only organization **Administration**, covers these calls. Confirm against GitHub's current permission tables when you create the token; if a field is hidden from the token, the check reports `Error` with "Permission missing for this check" rather than guessing.

Two honest gotchas, both visible in `github-checks.mjs`:

- A default branch with no classic branch protection returns 404 from GitHub, and a repository with dependency alerts turned off returns 404 from the alerts endpoint. The reader treats any non-2xx response as unavailable, so both cases show `Error` ("Check could not complete"), not `Failed`. Treat an `Error` on `github-review` or `github-alerts` as "possibly off" until you have looked.
- Only classic branch protection is read. Repository rulesets that require reviews are not seen by `github-review`.

Watch the request budget too: with 20 repositories, one collection makes roughly 80 GitHub API calls, and the worker collects every minute.

### Where the settings go

| Variable | Compose `api` | Compose `worker` | AWS module |
| --- | --- | --- | --- |
| `GITHUB_ORG`, `GITHUB_REPOS`, `GITHUB_TOKEN` | yes | yes | not passed by default |
| `OKTA_CHECKS_TOKEN`, `IDP_MAX_ADMINS` | yes | yes | not passed by default |
| `GOOGLE_DIRECTORY_TOKEN` | no | yes | not passed by default |
| `AWS_REGION`, `KMS_KEY_ID` | n/a | n/a | both containers |
| `AWS_CHECK_ACCOUNTS`, `AWS_CHECK_REGIONS`, `AWS_CHECK_EXTERNAL_ID` | not passed | not passed | not passed by default, see [AWS multi-account scope](#aws-multi-account-scope) |
| `COLLECTION_POPULATION_DAYS` | yes | yes | not passed by default (400 days applies) |

In `deploy/aws/service.tf`, the `identity` variable is merged into the `api` container only, the worker receives the common settings plus `DATABASE_URL`, and only a fixed list of names comes from Secrets Manager. If you add GitHub or Okta checks on AWS, extend the task definition deliberately and keep tokens in Secrets Manager rather than plain environment values. Without that, only **Run checks now** in the API sees those connections, and the scheduled worker reports them as `Not run`. See [TERRAFORM.md](TERRAFORM.md).

## Collection receipts and sealed population files

Every provider check (`aws`, `github`, `idp`, `entra`, `google`) writes one receipt per bound control per UTC day to `collection-receipts`, with scope, assertion, a one-line summary, Pass, Fail and Exception counts, a manifest of artifact hashes and its own SHA-256. Receipts carry counts only.

Behind each Passed or Failed receipt is a sealed population file: every item the rule evaluated, with `Pass` or `Fail`, so an auditor can re-perform the check or draw a sample. Item IDs use the least identifying value that still lets someone find the item at the source:

| Collector | Item IDs |
| --- | --- |
| `aws` | `user/<IAM user name>`, `key/<IAM user name>/<access key ID>`, `security-group/<group ID>`, `db-instance/<identifier>`, `public-access-block/<setting>`, `root/access_key_1`, or the rule name for account policies. Regional items start with the region; multi-account items start with the account ID |
| `github` | `org/<org>` or `repo/<org>/<repo>` |
| `idp` (Okta) | `user/<Okta user ID>`; drift adds `provisioned/<SCIM record ID>` for local accounts Okta does not list. Administrator count is one `admin-policy` item listing the administrators' user IDs |
| `entra`, `google` | The provider's opaque user or device ID. Tenant policies are one item each; administrator counts are one `admin-policy` item listing principal IDs |

Directory checks use opaque IDs. IAM user names can contain personal information, including email addresses. Protect downloaded files accordingly.

**Sealing.** Each file is a `collection-populations` record, sealed like every record with the tenant data key (AES-256-GCM, bound to tenant, kind, record ID and key version), so key rotation, rewrap and shredding cover it. The file has a canonical JSON form (`"format": "cisokit-population/1"`) and a CSV view (`id,result,members`; a cell starting with a formula character gets a leading apostrophe, and the JSON stays authoritative). Three digests are recorded: the SHA-256 of the JSON bytes, the SHA-256 of the CSV bytes, and the population SHA-256, which is the SHA-256 of the sorted item IDs joined by newlines. That is the same digest the audit sampler records, so a population can be sampled directly.

The receipt's `populationFile` names the status and digests, never the items:

| Status | Meaning |
| --- | --- |
| `Sealed` | File written, read back and matched before the receipt was recorded |
| `Not provided` | A custom reader returned counts without item IDs |
| `Not collected` | The receipt is `Not run`, so nothing was evaluated |

Not run is never a pass. If a population fails validation (counts that do not match, duplicate or malformed IDs) or does not read back byte for byte, the check is recorded as `Error` with "Population file could not be sealed" before any control is updated, and its receipt is `Not run`. A database error while writing rolls back the whole collection run.

**Bounded storage.** There is one current file per rule per UTC day. An explicit sample pins a separate sealed copy by file digest so later runs cannot change the draw. Identical draws share the same file and retention applies to both kinds of file. The worker runs about every minute but rewrites a file only when its population changes. When the first file of a new day is written, files whose last write is older than `COLLECTION_POPULATION_DAYS` (default 400, accepted range 30 to 3650, anything else falls back to 400) are deleted. Receipts keep their digests after that, and an audit pack lists such a file as "Pruned by retention". Collection samples keep their receipt and digests, so set the retention to outlast your audit periods.

**Who can see what.**

| Reader | Receipts and digests | Population items |
| --- | --- | --- |
| Admin | Yes | Yes, download JSON or CSV |
| Editor, viewer | Yes, in the audit's Collection receipts panel | No (403) |
| Assigned auditor | Yes, for their audit's control and period | Yes, download, plus the selected items of each recorded sample |
| Other auditors, guests, machine credentials | No | No |

Summaries, control tests, the snapshot, the run history, public status and logs stay free of item IDs. Every download writes a `population` event with the actor and role.

**Sampling and re-performance.** On an audit whose control is bound to a provider check, the **Collection receipts** panel lists each in-period day. An admin can **Draw a sample from this population**; the sample stores the seed, size, receipt SHA-256, population file SHA-256, population SHA-256 and a SHA-256 of the selected IDs, not the IDs. When the assigned auditor opens the sample, CISOKit redraws it from the sealed file and refuses (409) if any digest no longer matches. To check a downloaded file yourself, print its population SHA-256 and, given a recorded seed and size, the selected IDs:

```js
// check-population.mjs: node check-population.mjs <file.json> [seed] [size]
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
const [path, seed, size] = process.argv.slice(2);
const ids = JSON.parse(readFileSync(path)).items.map(item => item.id);
console.log(createHash("sha256").update([...ids].sort().join("\n")).digest("hex"));
if (seed) console.log(ids
  .map(id => [createHmac("sha256", Buffer.from(seed, "hex")).update(id).digest("hex"), id])
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).slice(0, Number(size)).map(([, id]) => id));
```

**Audit pack.** The ZIP adds `collection/receipts.json` (every in-period receipt for the audit's control), `collection/index.csv` (period, rule, result, receipt SHA-256, whether the receipt digest still matches, population status and all three population digests), `collection/populations/<day>-<rule>.json` and `.csv` for the latest sealed day and every sampled day, and `collection/samples/<sample id>.json` with the selected items, original receipt and path to the sampled file. Superseded sampled files use the file digest as their base name. All of them are listed in `SHA256SUMS.txt`, so `verify-pack.sh` and `verify-pack.ps1` cover them. Earlier sealed days are listed in the index and can be downloaded from the panel. A population file that no longer matches its receipt stops the pack with 409, like a mismatched evidence file.

## Inbound HTTP: what you can call

There is no inbound webhook receiver. Every workspace write is made by a signed-in session, through the same routes the SPA uses and checked by the same role rules in `policy.mjs`, with two machine-to-machine exceptions that have their own bearer tokens: SCIM provisioning, and [machine credentials](#machine-credentials) that can only push evidence and control test results.

### Authentication and request rules

| Rule | Detail |
| --- | --- |
| Session | `sid` cookie, `HttpOnly`, `SameSite=Lax`, `Secure` when `PUBLIC_ORIGIN` is https |
| Session lifetime | 30 minutes idle, 12 hours maximum |
| Origin | Every non-GET request outside SCIM and the machine credential routes must send `Origin` exactly equal to `PUBLIC_ORIGIN`, or it gets 403 |
| Body | JSON (`application/json` or `application/scim+json`) up to 6 MB; URL-encoded up to 512 KB |
| Form fields | Strings only, at most 16000 characters each |
| Errors | After sign-in, 4xx responses under `/api` are fixed JSON: `{"code","message","fix"}`. Submitted values are never echoed |

`GET /api/health` is served before the rate limiter and checks the database with `SELECT 1`.

### Rate limits

All limits are per client IP per minute unless stated. The API trusts exactly one proxy hop (`trust proxy` is 1), so the client IP is the address reported by the proxy directly in front of it.

| Route | Limit |
| --- | --- |
| Everything after `/api/health` | 300 |
| `POST /api/login` | 8, plus a database lockout of 5 attempts per source and 20 per instance in 15 minutes |
| `POST /api/public/request` | 5 |
| `POST /api/invite/accept` | 10 |
| `POST /api/search` | 60 |
| `POST /api/export` | 3 |
| `/scim/v2/*` | 60 per source network address, 600 per tenant |
| `/api/machine/v1/*` | 60 per client address, then 30 per machine credential |
| `/api/machine-credentials` writes | 20 |

### Routes useful for automation

| Method and path | Role | Body | Returns |
| --- | --- | --- | --- |
| `POST /api/machine/v1/evidence` | machine credential, `evidence:write` | Metadata line plus file bytes, see [Machine credentials](#machine-credentials) | `{"id","digest"}` |
| `POST /api/machine/v1/controls/:id/test` | machine credential, `tests:write` | `{"result","note","evidenceId"}` | `{"id","at"}` |
| `GET /api/audits/:id/collection` | staff, assigned auditor | none | Collection receipts and digests for the audit |
| `POST /api/login` | none | `{"password": "..."}` | `{"ok":true}` and `sid` cookie (local operator, admin role) |
| `POST /api/logout` | any | none | `{"ok":true}` |
| `GET /api/data/:kind` | per kind | none | Array of records |
| `POST /api/data/:kind` | admin or editor per kind | `title` plus the kind's fields, optional `id` to update | `{"id"}` |
| `POST /api/data/evidence-vault` | admin, editor | `title`, `Owner`, `Description`, `Control`, `file` (standard base64) | `{"id","form","digest"}` |
| `POST /api/controls/:id/test` | admin, editor | `{"result":"Passed"or"Failed","note","evidenceId"}` | `{"id","at"}` |
| `POST /api/bulk/:kind` | admin, editor | `{"ids":[...],"set":{...}}`, up to 200 ids, kinds `controls`, `actions`, `access`, `evidence-mapping` | `{"updated"}` |
| `POST /api/actions/from-gap` | admin, editor | `title`, `Owner`, `Due date`, and at least one of `control`, `evidence`, `risk` | `{"id","duplicate"}` |
| `POST /api/cloud/check` | admin | none | `{"title","checks":[{id,label,collector,result,detail}]}` |
| `GET /api/checks/catalog` | staff | none | Check list |
| `GET /api/public/status` | none | none | Component status, counts, public subprocessors |

Updates to an existing record must send its `id`. The API compares the stored `updated` time under a row lock and returns 409 if the record changed since you read it. Risks use `revision` instead. Read, then write promptly.

### Machine credentials

A machine credential lets a script push evidence and control test results without the break-glass operator login. It is a bearer token with fixed, narrow scopes.

**Create one (admins only).** Open **Access review**, then **Attestation and reconciliation**, then **Machine credentials**. Give it a name, pick the permissions and an expiry, and optionally limit it to specific controls.

| Field | Rule |
| --- | --- |
| Name | 1 to 80 characters, shown in the actor of every event the token writes (`Machine credential: <name>`) |
| Permissions | `evidence:write` (upload evidence), `tests:write` (record a Passed or Failed control test), or both |
| Expires after | 1 to 365 days. The UI offers 30, 90, 180 and 365 |
| Controls | Optional. Up to 200 controls; empty means every control without an automated check |

The token, `cskm_<credential id>_<43 random characters>` (256 random bits), is shown once. Only its SHA-256 is stored. The list displays the first 12 hex characters of that hash as a fingerprint. **Rotate** issues a new token for the same credential and the old token stops working when the change commits; **Revoke** deletes the hash immediately. Up to 50 credentials can be active. Creation, rotation and revocation write events, and the list shows the last use time.

**What a token can never do.** It cannot sign in or create a session, read any record (including the evidence it uploaded), call `/api/data/*` or any other workspace route, manage people, invites or credentials, approve exceptions, download packs, or change settings. It cannot upload evidence or record a result on a control bound to an automated check (409), so collector results stay authoritative. A test result may only point at evidence the same credential uploaded for the same control.

**Calls.** Send the token as `Authorization: Bearer <token>`. Never put it in a URL: a token in the query string gives 400. No `Origin` header or cookie is needed.

| Method and path | Scope | Body | Returns |
| --- | --- | --- | --- |
| `POST /api/machine/v1/evidence` | `evidence:write` | `application/octet-stream`: one JSON line `{"title","Control","filename","size","sha256","Description"?,"Owner"?,"Cadence days"?}`, a newline, then the original file bytes | 201 `{"id","digest"}` |
| `POST /api/machine/v1/controls/:id/test` | `tests:write` | `application/json`: `{"result":"Passed" or "Failed","note","evidenceId"?}` | 201 `{"id","at"}` |

Rules: the metadata line is at most 64 KB and the file at most 25 MB with the same file type checks as Evidence Vault; `size` and `sha256` must match the bytes; title up to 200 characters, description and note up to 2000, owner and filename up to 200. Test bodies are JSON up to 16 KB. The token is checked before any body is read. Responses: 401 for a missing, unknown, revoked, expired or rotated token; 403 for a missing scope or a control outside the credential's list; 404 for an unknown control; 409 for a control bound to a check; 413 for an oversized body; 415 for the wrong content type; 429 over the rate limit. Pushed evidence is sealed like any upload, tagged `machine`, with `source: machine` and the credential ID. The test is recorded with `source: machine`.

Rate limits: 60 requests per minute per client address before authentication, then 30 per minute per credential. The limiter is per API process; with several API tasks each has its own window.

### SCIM 2.0

`/scim/v2/Users` and `/scim/v2/Groups`, plus discovery (`ServiceProviderConfig`, `Schemas`, `ResourceTypes`). Gate order: a token in the query string gives 400; a provider without SCIM support or a missing `Authorization: Bearer` header gives 401; a client IP outside `SCIM_SOURCE_CIDRS` gives 403; an exhausted counter gives 429 (the first refusal in a window writes a `SCIM rate limit` event); a token whose SHA-256 hex differs from `SCIM_TOKEN_HASH` gives 401 and still counts toward the limit.

Supported: `eq` filters on `userName` or `externalId` (Users) and `displayName` or `externalId` (Groups), paging up to 200, `POST`, `PUT`, `PATCH`, and `DELETE` (deactivates). Not supported: bulk, sort, ETags, password change. Deactivating a user ends their sessions immediately. Setup is in [SSO_SETUP.md](SSO_SETUP.md).

A discovery probe that keeps the token out of process arguments (`printf` is a shell builtin):

```sh
printf 'header = "Authorization: Bearer %s"\n' "$SCIM_TOKEN" |
  curl -s --config - https://cisokit.example.com/scim/v2/ServiceProviderConfig | jq .patch
```

`$SCIM_TOKEN` here is a variable in your own shell, loaded from your secret store. Run it from an address inside `SCIM_SOURCE_CIDRS`.

## Outbound connections and what they carry

| Destination | When | Sends | Never sends |
| --- | --- | --- | --- |
| AWS APIs | AWS deployment, every collection | Signed read-only SDK calls; with a declared account list, also `sts:AssumeRole` and `sts:GetCallerIdentity` per account | Workspace records, population items |
| Okta org | Okta checks configured | `GET` requests with the checks token | Workspace records |
| `admin.googleapis.com` | Google directory token configured, every 15 minutes | Domain, page token, field mask | Workspace records |
| `api.github.com` | GitHub checks configured | `GET` requests for the org and listed repos | Workspace records |
| Trust Center CRM URL | A public Trust Center request arrives | The requester's email domain only | See below |
| `MANAGED_HOSTING_URL` | Never called by the server | n/a: the SPA renders it as a link with `from` and `v` (release) parameters only | Company, user or instance details |

### Trust Center CRM lookup

When someone submits the public Trust Center request form (`POST /api/public/request`), CISOKit can label the request with a CRM match to help triage. This is advisory only: a CRM result is never treated as proof that the requester owns the mailbox, and it never approves anything by itself. Approval comes from an administrator, or from an allowlist rule (`POST /api/trust/rules`) set to `auto` for an exact email or domain. A company name rule can never auto-approve.

Settings (leave `TRUST_CRM_URL` empty to keep lookups off):

| Variable | Rule |
| --- | --- |
| `TRUST_CRM_PROVIDER` | `salesforce` or `webhook`. Anything else gives `Unavailable` |
| `TRUST_CRM_URL` | `https` only, no credentials, no query, no fragment. For Salesforce it must be the instance root, a host ending in `.my.salesforce.com` with path `/` |
| `TRUST_CRM_TOKEN` | Sent as `Authorization: Bearer <token>` |
| `TRUST_QUALIFIED_STAGE` | Salesforce only: an open opportunity stage name that counts as a qualified prospect |

Webhook mode sends exactly this, with a 3 second timeout and no redirects:

```http
POST <TRUST_CRM_URL>
Authorization: Bearer <TRUST_CRM_TOKEN>
Content-Type: application/json

{"domain":"example.com"}
```

Your endpoint answers with JSON. `{"match":"Customer"}` or `{"match":"Qualified prospect"}` sets that label; any other value becomes `No match`. A non-2xx response, a timeout, bad JSON or a redirect becomes `Unavailable`. Salesforce mode runs a fixed SOQL query against `/services/data/v61.0/query` for won or open opportunities whose account website matches the domain. The label is stored as `crm` inside the encrypted request record.

What is sent: the domain part of the requester's email. What is not sent: the local part of the email, the requester's name, company, reason or requested documents, their IP address, anything from your workspace, and nothing at all when the request is approved, declined or revoked.

An administrator can optionally email a scoped invite link when approving a Trust Center request. See [Outbound email](EMAIL_SETUP.md).

A synthetic request, for testing a staging instance:

```sh
curl -s https://cisokit.example.com/api/public/request \
  -H "Origin: https://cisokit.example.com" \
  -H "Content-Type: application/json" \
  -d '{"email":"reviewer@example.org","title":"Example Org","reason":"Supplier review"}'
# {"ok":true}
```

## Bringing your own checks and evidence

You have two routes. Pick based on whether the thing you want to test can be read safely from inside CISOKit.

### Route 1: external script, evidence upload, manual test result

Best for anything CISOKit cannot or should not reach: an on-premises backup appliance, a vulnerability scanner export, a quarterly report from another team. Your script runs the check where the data lives, uploads the result as sealed evidence, and records a control test that points at it. The result shows up in the control timeline with `source: "machine"` and the credential's name as the actor, which is honest: CISOKit did not run this test, it holds the evidence for it.

Worked example: a nightly backup report. All values are synthetic.

**Once, in the UI:** create a control called "Nightly backups complete" with a test procedure that describes what your script checks. Do not bind it to an automated check. Copy its id from the address bar (`/controls#<id>`). Then create a [machine credential](#machine-credentials) with both permissions, limited to that control, and store the token in the job's secret store.

**Each night, from a host that can reach the instance:**

```sh
#!/usr/bin/env bash
set -eu
umask 077
BASE=https://cisokit.example.com
CONTROL=3f0c2a9e-1b7d-4c55-9e1a-2d4b6f8a0c11   # synthetic control id
trap 'rm -f report.json upload.bin test.json' EXIT

# 1. Run your own check and write a small, data-minimal report. No names or emails.
cat > report.json <<'JSON'
{"job":"nightly-backup","date":"2026-12-22","volumes":12,"succeeded":12,"failed":0}
JSON
FAILED=$(jq .failed report.json)
RESULT=$([ "$FAILED" -eq 0 ] && echo Passed || echo Failed)

# 2. Frame the upload: one JSON metadata line, then the original bytes.
SIZE=$(wc -c < report.json | tr -d ' ')
SHA=$(sha256sum report.json | cut -d' ' -f1)
jq -cn --arg c "$CONTROL" --arg sha "$SHA" --argjson size "$SIZE" \
  '{title:"Backup report 2026-12-22", Owner:"Infrastructure", Description:"Nightly job summary",
    Control:$c, filename:"report.json", size:$size, sha256:$sha}' > upload.bin
cat report.json >> upload.bin

# 3. Upload it as sealed evidence. CISOKIT_MACHINE_TOKEN is a variable in your own job
#    environment, loaded from your secret store. printf is a shell builtin, so the token
#    never appears in process arguments.
EVIDENCE=$(printf 'header = "Authorization: Bearer %s"\n' "$CISOKIT_MACHINE_TOKEN" |
  curl -sf --config - -H "Content-Type: application/octet-stream" --data-binary @upload.bin \
       "$BASE/api/machine/v1/evidence" | jq -er --arg sha "$SHA" 'select(.digest == $sha) | .id | select(type == "string" and length > 0)')

# 4. Record the test result against the control, pointing at the evidence.
jq -n --arg r "$RESULT" --arg e "$EVIDENCE" \
  '{result:$r, note:"Nightly backup job: see attached report", evidenceId:$e}' > test.json
printf 'header = "Authorization: Bearer %s"\n' "$CISOKIT_MACHINE_TOKEN" |
  curl -sf --config - -H "Content-Type: application/json" --data-binary @test.json \
       "$BASE/api/machine/v1/controls/$CONTROL/test"
```

`sha256sum` is GNU coreutils; on macOS use `shasum -a 256`.

On the server, the upload is sealed with the tenant data key and the response returns its SHA-256 `digest` (worth keeping in your job log). The test call locks the control, writes a `control-tests` row with your note, result, `evidenceId`, `source: machine` and the credential, saves the prior control to `history`, updates `Test result` and `Last tested`, and writes a `Machine control test` event. To count the evidence toward requirement coverage, add one `evidence-mapping` row in the UI.

The older pattern, signing in as the local operator and calling `/api/data/evidence-vault` and `/api/controls/:id/test`, still works, but that account is the break-glass admin and the script would hold full admin rights. Prefer a machine credential. If the host is ever in doubt, revoke the credential; there is no admin password to rotate.

### Route 2: a built-in check in source

Best when the data is already in CISOKit (your records) or the system exposes a read-only API you are comfortable letting the instance call. This is a code change to your fork, reviewed and tested like any other.

`defineCheck` in `collectors.mjs` enforces the contract:

- `id` matches `^[a-z0-9-]{3,64}$` and is unique;
- `collector` is one of `instance`, `directory`, `program`, `aws`, `github`, `idp`;
- `run(ctx)` returns `{result, detail}` with a valid `Test result` choice and a detail of at most 200 characters that the redacting logger leaves unchanged.

`countCheck` handles the common "N of M need review" case for you. A program check that flags integrations past their review date:

```js
// In the checks array in selfhost/collectors.mjs, before the spread of awsChecks.
countCheck({
  id: "integrations-reviewed",
  collector: "program",
  label: "Integrations have a current review date",
  async read(ctx) {
    const rows = await ctx.list("integrations");
    const due = rows.filter(r => !r["Review date"] || r["Review date"] < today(ctx.now));
    return { total: rows.length, violations: due.length };
  },
}),
```

`countCheck` returns `Not run` when `total` is 0 and throws on impossible counts, which `runChecks` turns into `Error`.

To bind it, add a starter control in `catalog.mjs` with `check: "integrations-reviewed"`, requirements from the requirement library and a procedure, then rerun setup. Run `npm test` and `npm run lint` before you ship; the source checks scan collector copy too.

If your check calls an external API, copy the patterns from `github-checks.mjs` and `idp-checks.mjs`: fixed hosts, `redirect: "error"`, a timeout, a bounded number of pages, and fixed error messages. Return counts only. Never put provider response text in `detail`.

## Troubleshooting failed syncs and collector errors

Start with the result word, then the detail message. They are fixed strings, so you can match on them.

| Result and detail | What it means | What to do |
| --- | --- | --- |
| `Not run` / "Add a ... connection" or "Runs on AWS deployments" | The settings did not reach the container that ran the check | Check "Where the settings go", restart, repeat setup to bind controls |
| `Not run` / "No active accounts in domain" | `SSO_DOMAIN` does not match account emails | Compare it with your users' primary emails |
| `Error` / "Permission missing for this check" | Provider refused the call (401, 403 or AWS access denied) | Compare the role or token with the permission tables above |
| `Error` / "Check could not complete" | Timeout, non-2xx response, unexpected shape, bad configuration or a thrown exception | See below |
| `Error` on `aws-credential-report` | Credential report missing, older than 24 hours, or incomplete | Generate the report on a schedule you own |
| `Failed` on `key-rotation` or `export-recent` | Data key older than a year, KMS rotation off, or no export in 30 days | See [RUNBOOK.md](RUNBOOK.md) and [BACKUP_AND_DR.md](BACKUP_AND_DR.md) |

"Check could not complete" is deliberately vague in the UI. Narrow it down:

1. **Configuration.** A bad `GITHUB_ORG`, more than 20 repositories, a missing `GITHUB_TOKEN`, an `OKTA_ISSUER` with a port, or an invalid `SSO_DOMAIN` all throw a configuration error before any request. Run `node selfhost/config-check.mjs` for missing names, then re-read your values against the rules above.
2. **Provider state that looks like an outage.** For GitHub, an unprotected default branch or disabled dependency alerts returns 404, which shows as this error. Check the repository settings directly.
3. **Time budget.** AWS calls get 6 seconds each, GitHub 6 seconds, Okta 15 seconds for the whole snapshot, Google 15 seconds per poll. Slow egress or provider throttling shows up here. Check from the worker's network, not your laptop.
4. **Network path.** On Compose, the worker sits on the `outbound` network. On AWS, the tasks need egress to the provider (NAT or endpoints). A blocked path is indistinguishable from a timeout in the result.

Then look at the platform:

- **Is the worker running?** Compose marks it unhealthy when `/tmp/heartbeat` is more than 100 seconds old (`docker compose ps worker`, `docker compose logs --tail 50 worker`). On AWS, read the `worker` stream prefix in the CloudWatch log group.
- **Read the log events.** Logs are JSON with a fixed `event` name: `collection` (with `failing` and `drift` counts) after each run, `failed` when the loop or the directory poll fails (`"source":"directory"`). Fields are redacted, so tokens and addresses never appear, by design.
- **Public status.** `GET /api/public/status` shows `Evidence monitoring: Degraded` when any check is in `Error`, and `Unknown` when the snapshot is more than five minutes old, which usually means the worker stopped.
- **Run checks now** after restarting the affected container, so you do not wait for the next loop.
- **A control still shows the old result.** Only controls whose `check` field names the check receive results. Hand-made controls have no binding; repeat starter setup after enabling a connection.
- **SCIM sync failures.** 401: wrong token or unsupported provider. 403: source IP outside `SCIM_SOURCE_CIDRS` (check what IP the API sees behind your proxy). 429: per-minute limit. 409: duplicate `userName` or an attempt to change it.
- **Trust Center label says Unavailable.** The CRM URL failed validation, the provider value or token is missing, the endpoint took more than 3 seconds, or it redirected. The request itself is still saved.

## Related reading

- [Automated checks guide](guides/automated-checks.md) and [integrations and ingest guide](guides/integrations-and-ingest.md)
- [DATA_MODEL.md](DATA_MODEL.md): where results, tests and evidence are stored
- [SSO_SETUP.md](SSO_SETUP.md) and [OKTA_SETUP.md](OKTA_SETUP.md): sign-in, groups and SCIM
- [TERRAFORM.md](TERRAFORM.md): the AWS task roles and settings
- [ADR 0008 collectors](adr/0008-collectors.md): why collectors read and never write

## BYO Enterprise AI

**Advisory only: human review required**

AI is off by default. Leave `AI_PROVIDER`, `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` and `QUESTIONNAIRE_LLM_URL` empty for zero AI egress. Drafting and matching run locally. Only an explicit request from an admin or editor can start inference. Choose `openai` or `anthropic` with a model and key, or `openai-compatible` with a model and explicit base URL. Compatible servers may omit the key.

Use `POST /api/ai/review-evidence` with `controlId` to review a control and its linked evidence. Use `POST /api/ai/advisor` with a `question` of up to 1,000 characters for computed workspace facts. Advice, evidence review and polish share a limit of 12 requests per user per minute on each API instance. OpenAI and compatible servers use Chat Completions. Anthropic uses Messages. For Ollama, vLLM or a private gateway, include the API path prefix in the base. The adapter appends `/chat/completions`. See [server settings](SELF_HOSTING.md#byo-enterprise-ai).

The provider receives selected text and counts. Evidence files stay local. Redaction filters recognizable credentials and email addresses but can miss sensitive text. Keep secrets out of questions, titles, test procedures and descriptions. Questionnaire polish sends only recognized topic words and control statuses. Advice cites every workspace fact with its record label, such as [Policy: title], [Control: title], [Evidence: title] or [Risk/Exception: title], and never treats facts outside the workspace as given. Extrapolations, recommendations and indirect reasoning start with [Inference], so readers can separate verified records from model judgment. When no policy, control, evidence or compensating control supports an objective, the reply states Gap: no supporting record found. The redacted context is grouped into four layers: Layer 1 Policy, Layer 2 Control and Procedure, Layer 3 Evidence, and Layer 4 Compensating or Mitigating Controls, which covers related controls, risk treatments and approved exceptions. Questionnaire polish receives the same layers as recognized topic words and statuses, and still accepts wording changes only.

A configured `QUESTIONNAIRE_LLM_URL` takes precedence for polish and uses its existing optional `QUESTIONNAIRE_LLM_MODEL`.

Workspace events record `ai.review_evidence`, `ai.advisor` and `ai.questionnaire_polish` with actor, target, provider, model and outcome. Prompts and answers stay out of the audit trail.
