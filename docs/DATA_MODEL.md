# Data model

This handbook explains how CISOKit stores your GRC program: the three PostgreSQL tables, the row level security that keeps a tenant inside its own rows, the envelope encryption that keeps record contents unreadable to the database, the logical records (controls, evidence, risks and so on) that live inside those encrypted rows, and the CSK1 archive you export for backup and migration.

Everything here is taken from the source. Where a statement depends on a specific file, the file is named so you can check it yourself. If the code and this page ever disagree, the code wins and this page has a bug.

Main sources: `selfhost/migrations/*.sql`, `selfhost/postgres.sh`, `db.mjs`, `database-role.mjs`, `crypto.mjs`, `keyring.mjs`, `key-maintenance.mjs`, `storage.mjs`, `search.mjs`, `model.mjs`, `archive.mjs` and `restore.mjs`, all under `selfhost/`.

## The short version

- PostgreSQL holds exactly three tables: `tenant_keys`, `records` and `transient`. There is no table per module. A control, a risk and a supplier are all rows in `records`, told apart by the `kind` column.
- Every row carries a `tenant` UUID. Row level security is enabled and forced on all three tables, and the only policy compares `tenant` to the transaction setting `app.tenant`. If that setting is missing, the policy matches nothing.
- The record body is one AES-256-GCM ciphertext per row. PostgreSQL never sees field values. What it can see: tenant, kind, id, key version, timestamps, and HMAC digests used for exact-match lookups and search.
- Each tenant has a random 256-bit data key (DEK) per version. The DEK is stored wrapped by AWS KMS or by a local 32-byte master key, never in the clear.
- Evidence files live outside PostgreSQL in an object store, sealed with the same DEK.
- A CSK1 archive is a passphrase-encrypted JSON copy of the records and files, independent of any instance key.

## Physical schema

The migrations are written to be re-runnable. Tables are created inside `DO $$ ... IF to_regclass(...) IS NULL` blocks, and later changes use `ADD COLUMN IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS`. `selfhost/migrations/README.md` sets the rule for new tables: row security must be enabled and forced, with both a read (`USING`) and a write (`WITH CHECK`) predicate, in the same migration that creates the table.

### tenant_keys

One row per data key version per tenant. The `wrapped` value is the DEK encrypted by the wrapping key.

| Column | Type | Null | Default | Notes |
| --- | --- | --- | --- | --- |
| `tenant` | `uuid` | NOT NULL | | Tenant identifier |
| `version` | `int` | NOT NULL | | Key version, starts at 1 and increases on rotation |
| `wrapped` | `bytea` | NOT NULL | | DEK wrapped by KMS or the local master key |
| `created` | `timestamptz` | NOT NULL | `now()` | Added by `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` in 001 |

- Primary key: `(tenant, version)`.
- Referenced by `records(tenant, version)`, so a record can never point at a key version that does not exist, and a key row cannot be deleted while records still use it.

### records

Every durable business record: controls, evidence metadata, policies, risks, events, SCIM users and so on.

| Column | Type | Null | Default | Notes |
| --- | --- | --- | --- | --- |
| `tenant` | `uuid` | NOT NULL | | Tenant identifier |
| `kind` | `text` | NOT NULL | | Record kind, for example `controls` or `risks` |
| `id` | `uuid` | NOT NULL | | Record id (random, or a fixed singleton id) |
| `version` | `int` | NOT NULL | | DEK version that sealed `ciphertext` |
| `lookup` | `text` | NULL | | Blind index: hex HMAC of a contact field, or NULL |
| `ciphertext` | `text` | NOT NULL | | Base64 of `iv || ciphertext || tag` |
| `updated` | `timestamptz` | NOT NULL | `now()` | Set to `now()` on every update; used for optimistic locking |
| `search_terms` | `text[]` | NULL | | Base64 HMACs of word prefixes (added in 002) |

Keys and indexes:

| Name | Definition | Purpose |
| --- | --- | --- |
| primary key | `(tenant, kind, id)` | One row per record |
| foreign key | `(tenant, version) REFERENCES tenant_keys(tenant, version)` | Ciphertext always has a key row |
| `directory_identity` | `UNIQUE (tenant, kind, lookup) WHERE kind IN ('Users','Groups')` | SCIM userName and group displayName stay unique per tenant |
| `contact_lookup` | `(tenant, kind, lookup)` | Fast exact-match lookups by blind index |
| `record_search` | `GIN (search_terms)` | Containment search with `@>` |

History note: migration 001 originally created `UNIQUE (tenant, kind, lookup)` for every kind. The second half of 001 drops that constraint (`records_tenant_kind_lookup_key`) and replaces it with the partial unique index above, because two suppliers or two people can legitimately share a contact address. Only directory identities must be unique.

### transient

Short-lived state: sessions, sign-in flows, invite links, sign-in lockout counters and SCIM rate counters. None of it is exported.

| Column | Type | Null | Default | Notes |
| --- | --- | --- | --- | --- |
| `tenant` | `uuid` | NOT NULL | | Tenant identifier |
| `purpose` | `text` | NOT NULL | | `session`, `flow`, `invite`, `scim-limit` or `login:<digest prefix>` |
| `lookup` | `text` | NOT NULL | | HMAC of the token, never the token itself |
| `ciphertext` | `text` | NOT NULL | | Sealed value, or a plain counter for `scim-limit`, or empty for login attempts |
| `expires` | `timestamptz` | NOT NULL | | Row is ignored after this time |
| `started` | `timestamptz` | NOT NULL | `now()` | Added in 002, caps session lifetime |

- Primary key: `(tenant, purpose, lookup)`.
- Index `active_sessions` on `(tenant, purpose, expires)`.

How the purposes behave (from `db.mjs` and `api.mjs`):

| Purpose | Written by | Lifetime |
| --- | --- | --- |
| `session` | sign-in, invite acceptance, guest agreement | 1800 seconds at creation. Each authenticated request extends it to 30 minutes from now, capped at 12 hours after `started` |
| `flow` | `GET /sso/start` | 300 seconds, consumed once by `/sso/callback` |
| `invite` | `POST /api/invite` | Lifetime chosen at invite time; read without consuming |
| `login:<prefix>` | `POST /api/login` | One row per attempt, 15 minutes. Five per source or twenty per instance blocks further attempts |
| `scim-limit` | SCIM gate | One minute window. 60 per source, 600 per tenant |

### Roles and grants

On a fresh Compose database, `selfhost/postgres.sh` runs once inside the Postgres container:

- `app`: `LOGIN NOSUPERUSER NOBYPASSRLS`, password generated by the init container as hex. This is what the API and worker connect as.
- `cisokit_owner`: `NOLOGIN NOSUPERUSER NOBYPASSRLS`, owns the tables. The script switches to it with `SET ROLE cisokit_owner`, applies the migrations inside one transaction, then grants `SELECT, INSERT, UPDATE, DELETE` on `records`, `tenant_keys` and `transient` to `app`.

Because `app` has no `CREATE` on the schema in that layout, `initialize()` in `db.mjs` skips running migrations. On operator-managed databases (for example RDS through `DATABASE_URL`) where the connecting role does have `CREATE`, `initialize()` applies every `NNN-name.sql` file in filename order under advisory lock `728161`.

Either way, startup then refuses to continue unless:

1. `requireRestrictedRole` finds the current user is not a member of any role that is superuser, has `BYPASSRLS` or `CREATEROLE`, or is `cisokit_owner` (`database-role.mjs`). Membership is checked, not just effective privilege, because a member could `SET ROLE` into the privileged role.
2. All three tables have `relrowsecurity` and `relforcerowsecurity`, row security is active for the session, a permissive `tenant_scope` policy for all commands exists with both `USING` and `WITH CHECK`, and no other permissive policy exists. If that count is not 3, the API fails with `Database migration required`.

Gotcha: if you point CISOKit at a managed database using the master user, startup fails with `Unsafe database role`. That is on purpose. Create a dedicated login role without `BYPASSRLS` and connect as that.

## Row level security and transaction scoping

Every table carries the same policy:

```sql
CREATE POLICY tenant_scope ON records
  USING      (tenant = NULLIF(current_setting('app.tenant', true), '')::uuid)
  WITH CHECK (tenant = NULLIF(current_setting('app.tenant', true), '')::uuid);
```

Why it is written this way:

- `current_setting('app.tenant', true)` returns NULL instead of raising an error when the setting is absent. `NULLIF(..., '')` turns an empty string into NULL as well. `tenant = NULL` is never true, so an unscoped session reads nothing and writes nothing. The failure mode is an empty result, not a leak.
- `USING` filters reads, updates and deletes. `WITH CHECK` stops an insert or update from writing a row for another tenant.
- `FORCE ROW LEVEL SECURITY` applies the policy to the table owner too. Without `FORCE`, `cisokit_owner` would bypass it.
- Superusers and roles with `BYPASSRLS` still bypass RLS. That is a PostgreSQL rule, which is why startup rejects those roles.

The scope is set per transaction, never per connection. `tx()` in `db.mjs` does this for every database call:

```sql
BEGIN;
SELECT set_config('app.tenant', $1, true);  -- true = local to this transaction
-- work
COMMIT;  -- or ROLLBACK on any error
```

The third argument `true` makes the setting transaction-local, so when the pooled connection goes back to the pool the scope is gone. A later borrower cannot inherit another tenant's setting. Queries also repeat `WHERE tenant=$1` in the application code, so the policy is a second line of defense rather than the only filter.

Locks you may see in `pg_locks`:

| Lock | Holder | Why |
| --- | --- | --- |
| `pg_advisory_xact_lock(728161)` | startup and `key-maintenance.mjs` | Migrations, backfills and key changes never overlap |
| `pg_advisory_xact_lock(728162)` | `reserveLogin` | Sign-in attempt counting is serialized |
| `pg_advisory_xact_lock(hashtextextended(tenant, 1))` | `withCollectionLock` | Scheduled and manual collector runs do not interleave writes |
| `SELECT ... FOR UPDATE` on `records` | edits, approvals, rotation | Optimistic concurrency on `updated` or `revision` |
| `LOCK TABLE ... ACCESS EXCLUSIVE` | key maintenance | Writers are stopped while keys change |

The test file `selfhost/rls.integration.mjs` (run by `selfhost/test-rls.ps1`) exercises cross-tenant isolation against a real database if you want to see the policy fail closed.

## Envelope encryption

### Keys

| Key | Size | Where it lives | Used for |
| --- | --- | --- | --- |
| Wrapping key (KEK) | KMS key, or 32 bytes hex in `/run/local/key` | AWS KMS, or the local secrets volume created by `selfhost/init.mjs` | Wrapping and unwrapping DEKs only |
| Data key (DEK) | 32 random bytes per version | `tenant_keys.wrapped`, unwrapped in API and worker memory | Sealing records, sessions and evidence objects |
| Directory index key | 32 bytes, HKDF-SHA-256 of the DEK, info `directory-index` | Derived in memory | `records.lookup` and `transient.lookup` |
| Search key | 32 bytes, HKDF-SHA-256 of the DEK, info `record-search-v1` | Derived in memory | `records.search_terms` |

On the first start for a tenant, `initialize()` finds no `tenant_keys` row, generates a DEK with `randomBytes(32)`, wraps it, and inserts version 1.

### Wrapping with KMS or a local key

`wrapper()` in `crypto.mjs` chooses the backend:

- If `KMS_KEY_ID` is set (the AWS deployment sets it to the module's KMS key ARN), the DEK is wrapped with `kms:Encrypt` and unwrapped with `kms:Decrypt`, passing this encryption context:

  ```json
  { "tenant": "<tenant uuid>", "version": "<key version>", "purpose": "cisokit-data" }
  ```

  The Terraform policy in `deploy/aws/service.tf` only allows `kms:Encrypt` and `kms:Decrypt` on the data key when `kms:EncryptionContext:tenant` equals the deployment tenant and `purpose` is `cisokit-data`. A stolen `wrapped` value from one tenant cannot be unwrapped under another tenant's context, and every unwrap shows up in CloudTrail with that context.

- Otherwise the local key from `/run/local/key` must decode to exactly 32 bytes, or startup fails with `Key unavailable`. The DEK is sealed with AES-256-GCM using the same context object as associated data.

### Sealing records

`seal(key, context, data)` produces base64 of `iv (12 bytes) || ciphertext || tag (16 bytes)`, with `JSON.stringify(context)` as AES-GCM associated data. Each place that seals data binds it to where it belongs:

| Data | Associated data |
| --- | --- |
| Record body in `records.ciphertext` | `[tenant, kind, id, version]` |
| Transient value in `transient.ciphertext` | `[tenant, purpose, lookup]` |
| Evidence object body | `[tenant, "objects", objectId, version]` |
| Wrapped DEK (local mode) | `{tenant, version, purpose: "cisokit-data"}` |
| CSK1 archive | `["cisokit-export", 1]` |

Why bind to the row's own coordinates: if someone with database write access copies the ciphertext of an approved policy into the row of a draft policy, or moves a row to another tenant or version, the tag check fails and `open()` throws `Invalid sealed value`. Swapping ciphertext between rows does not work.

### What PostgreSQL can and cannot see

| Visible to anyone with database read access | Not visible |
| --- | --- |
| Tenant id, kind, record id, key version | Titles, owners, statements, policy text, answers, notes |
| `updated`, `expires`, `started`, `created` timestamps | Email addresses and account names |
| Row counts per kind (how many risks, how many suppliers) | Evidence file contents (not in PostgreSQL at all) |
| Equality of blind indexes (two rows share a contact) | Which contact that is, without the DEK |
| Equality of search term hashes | The words themselves, without the DEK |

Plan your threat model around the left column. Kind names and counts are metadata someone could learn from a stolen backup.

### Blind indexes

`index(key, value)` lowercases and trims the value, then computes hex HMAC-SHA-256 with the directory index key. `keyring.mjs` names one indexed field per kind:

| Kind | Indexed field |
| --- | --- |
| `people` | `Email` |
| `access` | `Account` |
| `trust` | `Approved email` |
| `trust-requests` | `Email` |
| `audits`, `auditor` | `Auditor email` |
| `vendors` | `Contact email` |
| `invites` | `email` |
| `Users` | `userName` |
| `Groups` | `displayName` |

This is how an auditor session lists only its own requests (`db.list("auditor", email)`) and how SCIM finds a user by `userName` without decrypting every row. Session and invite tokens use the same function, so a leaked `transient` table does not hand out live session tokens.

### Search terms

`search.mjs` covers navigation fields only: the kind label, title, owner and a few status facets, for the kinds listed in `searchable`. Bodies, contact fields and history are excluded. Each word of 2 to 12 characters is expanded into its prefixes, and each prefix is stored as a base64 HMAC with the search key. A query hashes its tokens the same way and matches with `search_terms @> $tokens`. Results are decrypted and re-matched in memory before being returned.

A non-word marker (`!facets-v4`) is stored with every row's terms. When the marker changes in a release, or after a key rotation, `initialize()` rebuilds the terms for rows that lack the current marker.

### Evidence objects

Files are stored at `<tenant>/<object id>` in `EVIDENCE_BUCKET` on AWS, or in the bucket `cisokit` on the local object store at `http://store:8333`. The object body is `<key version>.<sealed box>`, so after a rotation older objects still open with their original version. On AWS the bucket also applies SSE-KMS by default, and the task policy denies uploads that try to override encryption headers. That is a second, independent layer under the application seal.

The worker's `instance-sealed` check uploads a random canary to the fixed id `00000000-0000-4000-8000-0000000000c1` and reads it back every run, which proves the store, the DEK and the AEAD binding all work.

### Key rotation, rewrap and shredding

All three are operator actions in `selfhost/key-maintenance.mjs`. Input arrives as JSON on stdin so nothing sensitive lands in shell history or process arguments, and the output is counts only. CISOKit's own repository rules reserve this tool for the operator; follow [the runbook](RUNBOOK.md) rather than running it during a review.

| Action | What changes | What does not |
| --- | --- | --- |
| `rotate` | New DEK version inserted; every record re-sealed under it with new blind indexes and search terms, in one transaction under `ACCESS EXCLUSIVE` locks; then every object re-sealed after commit | Old `tenant_keys` rows stay so a partially re-sealed object store still opens |
| `resume` | Re-seals objects again with the current version | Database rows |
| `rewrap` | Every `tenant_keys.wrapped` value re-wrapped under a new local key or new KMS key ARN | No record is decrypted, so it is fast on large tenants |
| `shred` | Deletes `transient`, then `records`, then `tenant_keys` for the tenant in one transaction, then tries to delete objects | If object deletion is not permitted, objects stay but are unreadable without the key rows |

Every action except `shred` also deletes the tenant's `transient` rows first, because sessions are sealed with the current key. Expect everyone to sign in again after a rotation.

Gotcha on backups: crypto-shredding only protects you if old copies of `tenant_keys` and the wrapping key are gone too. A database snapshot from before the shred, plus the KMS key or local key file, can still open everything. The ADR [0002-envelope](adr/0002-envelope.md) covers why prior versions are retained until every object and recovery copy is accounted for.

## Logical GRC entities

Inside the encrypted body, a record is a JSON object. `model.mjs` defines the editable kinds in `sections`: the first entry of each array is the display name, and the remaining entries are field labels. The form always adds `title`. Field keys are part of the CSK1 format, so they are added over time and never renamed (comment on line 3 of `model.mjs`).

### Editable kinds (`sections`)

| Kind | Display name | Fields (after `title`) | Who may write |
| --- | --- | --- | --- |
| `controls` | Controls | Owner, Test procedure, Test result, Status, Cadence days | admin, editor |
| `evidence-vault` | Evidence Vault | Owner, Description, Control | admin, editor |
| `evidence-mapping` | Evidence Mapping | Evidence, Control, Rationale | admin, editor |
| `control-crosswalk` | Control Crosswalk | Control, Requirement, Rationale | admin, editor |
| `policies` | Policies | Owner, Policy text, Review state | admin, editor (only admins approve) |
| `vendors` | Vendor risk | Public subprocessor, Owner, Contact email, Questionnaire, Questionnaire response, Answer 1..N, Questionnaire status, Tier, Decision, Review date | admin, editor |
| `risks` | Risk register | Owner, Treatment, Response, Likelihood, Impact, Residual likelihood, Residual impact, Review date, Mitigating controls | admin, editor |
| `actions` | Remediation | Owner, Due date, Status | admin, editor |
| `audits` | Audit Manager | Auditor email, Scope, Control, Frequency, Due date, Period start, Period end | admin |
| `auditor` | Auditor Portal | Auditor email, Audit, Evidence request, Sample, Method, Response, Status, Due date | admin |
| `access` | Access reviews | Reviewer, Account, System, Decision | admin, editor |
| `assets` | Assets | Owner, Location, Status | admin, editor |
| `people` | People | Email, Team, Status | admin, editor |
| `trust` | Trust Center | Audience, Statement, Approved email, Readers, Control | admin |
| `trust-requests` | Trust Center requests | Email, Reason, Status | admin |
| `integrations` | Integrations | Owner, System, Review date | admin |

Customer replies are stored separately in `questionnaire-runs`. Each run has a revision, a creation time and rows with matched sources, reply text and review state. Approval records the reviewer and time. A saved edit removes both and requires fresh approval. See [Security Questionnaires](GRC_INVENTORY.md#security-questionnaires) for backup and restore behavior.

The number of supplier `Answer N` fields equals the length of `questionnaireTemplate` in `catalog.mjs`. Admin-only kinds come from `adminKinds` in `model.mjs`; server-side checks live in `policy.mjs`. The SPA hides what a role cannot use, but the API is what refuses.

Choice fields are validated against `choices` in `model.mjs`. For example `Test result` must be one of `Not run`, `Passed`, `Failed`, `Error`; `Response` one of `Mitigate`, `Accept`, `Transfer`, `Avoid`; `Likelihood` and `Impact` one of the five `levels` (`Very Low` to `Very High`). Fields in `optionalChoices` also accept an empty string, so rows saved before the field existed remain editable.

### Kinds the API and worker write

These never go through the generic form. They are stored in the same `records` table.

| Kind | Written by | Holds |
| --- | --- | --- |
| `company`, `setup` | `POST /api/setup` | Company name, approval count; setup completion. Singleton id `00000000-0000-4000-8000-000000000001` |
| `snapshot` | worker | Latest collection summary and per-check state. Singleton id |
| `history` | every edit | `{kind, previous}`: the full prior version of a record |
| `events` | most actions | Audit trail: action, kind, record, actor, time |
| `control-tests` | collectors, manual tests | One row per recorded test result |
| `observations` | collectors | Pass to fail or error regressions (drift) |
| `acknowledgements` | `POST /api/acknowledge` | Who acknowledged which policy version |
| `audit-samples` | `POST /api/audits/:id/sample` | Seed, population digest and ids, method, selected ids. Collection samples (`mode: collection`) retain the original count-only receipt and digests: period, rule, receipt SHA-256, population file SHA-256, population SHA-256, seed, size and the SHA-256 of the selected ids |
| `collection-receipts` | collectors | One row per UTC day: the latest provider receipt per control. Each receipt references its population file by digest and holds counts only |
| `collection-runs` | collectors | Singleton. The last 12 provider runs with fixed diagnostics, plus declared and unavailable AWS account IDs for multi-account scope |
| `collection-populations` | collectors | Sealed population file per rule per UTC day: every evaluated item ID with Pass or Fail, its canonical JSON SHA-256, CSV SHA-256 and population SHA-256. Item IDs are provider object IDs, repository names, AWS resource IDs or IAM user names, which may contain addresses. Explicit samples pin a separate copy by file digest. Rewritten only when the population changes; rows older than `COLLECTION_POPULATION_DAYS` (default 400) are deleted |
| `machine-credentials` | `POST /api/machine-credentials` | Scoped machine credential: name, scopes, optional control list, SHA-256 of the token, expiry, rotation, revocation and last use. The token itself is never stored |
| `exceptions` | `POST /api/data/exceptions` | Control exceptions with reason, expiry and approver |
| `trust-rules` | `POST /api/trust/rules` | Email, domain or company allowlist rules |
| `invites` | `POST /api/invite` | Auditor and guest invites, scope, revocation |
| `Users`, `Groups` | SCIM 2.0 | Directory identities. A SCIM user also writes a `people` row with the same id |
| `preferences`, `playbook-progress` | `interactivity.mjs` | Overview layout per user; playbook step progress per control |
| `evidence-versions` | computed on read | Assembled from `evidence-vault` plus `history`; listed for the archive |

Some edit forms also carry hidden keys the API sets itself and carries forward on edit, such as `check`, `key` and `Last tested` on controls, `object`, `digest`, `form` and `uploadedAt` on evidence, and `revision` on risks (see `hidden` in `api.mjs`).

### How entities link

There are no SQL foreign keys between business records, because the links live inside ciphertext. The API validates them on write instead: a `Control`, `Audit` or `Evidence` field must name an existing record id of the right kind, or the save is rejected with 400.

```mermaid
erDiagram
    TENANT_KEYS ||--o{ RECORDS : "seals (tenant, version)"
    TENANT_KEYS ||--o{ TRANSIENT : "current key seals"
    TENANT_KEYS {
        uuid tenant PK
        int version PK
        bytea wrapped
        timestamptz created
    }
    RECORDS {
        uuid tenant PK
        text kind PK
        uuid id PK
        int version FK
        text lookup
        text ciphertext
        timestamptz updated
        text_array search_terms
    }
    TRANSIENT {
        uuid tenant PK
        text purpose PK
        text lookup PK
        text ciphertext
        timestamptz expires
        timestamptz started
    }
    RECORDS ||--o{ CONTROLS : "kind = controls"
    RECORDS ||--o{ EVIDENCE_VAULT : "kind = evidence-vault"
    CONTROLS ||--o{ EVIDENCE_MAPPING : "Control"
    EVIDENCE_VAULT ||--o{ EVIDENCE_MAPPING : "Evidence"
    CONTROLS ||--o{ CONTROL_CROSSWALK : "Control to Requirement"
    CONTROLS ||--o{ CONTROL_TESTS : "control"
    CONTROLS ||--o{ OBSERVATIONS : "control"
    CONTROLS ||--o{ ACTIONS : "control"
    CONTROLS ||--o{ EXCEPTIONS : "Control"
    CONTROLS }o--o{ RISKS : "Mitigating controls"
    CONTROLS ||--o{ AUDITS : "Control"
    AUDITS ||--o{ AUDITOR_REQUESTS : "Audit"
    AUDITS ||--o| AUDIT_SAMPLES : "audit"
    EVIDENCE_VAULT ||--o{ AUDITOR_REQUESTS : "objectId pin"
    POLICIES ||--o{ ACKNOWLEDGEMENTS : "policy and version"
    PEOPLE ||--o{ ACKNOWLEDGEMENTS : "actor email"
    PEOPLE ||--o| USERS : "same id when SCIM provisioned"
    USERS }o--o{ GROUPS : "members"
    TRUST_STATEMENTS ||--o{ INVITES : "documents"
    TRUST_REQUESTS ||--o| INVITES : "request"
    TRUST_RULES ||--o{ TRUST_REQUESTS : "rule"
    ACCESS_REVIEWS ||--o{ ACTIONS : "access"
```

Read the top three entities as real tables. Everything below them is a logical kind stored as rows of `RECORDS`, with the relationship field named on each line. `HISTORY` and `EVENTS` are omitted to keep the diagram readable; both can point at any kind through their `kind` and `record` fields.

A few relationships worth knowing in practice:

- Map once, satisfy many. A control links to requirements through `control-crosswalk` rows, and to evidence through `evidence-mapping` rows. One evidence item mapped to one control counts toward every requirement that control covers. See `coverage.mjs`.
- Evidence mapping receipts. When you map evidence that has no uploaded file yet, the API writes a sealed mapping receipt object and stores its id in the mapping row's `object`. Receipts are not uploaded evidence. Audit sampling keeps the two draw modes (`files` and `requests`) separate; see [ARCHIVE_FORMAT.md](ARCHIVE_FORMAT.md#sampling-contract).
- Collector bindings. A control with a `check` field (set at setup from `catalog.mjs` and the `awsControls`, `githubControls` and `idpControls` lists) receives automated results. Each change records a `control-tests` row; a pass to fail change adds an `observations` row and opens one `actions` item if none is open.
- Optimistic concurrency. Most edits compare the stored `updated` timestamp under `FOR UPDATE` and return 409 if it moved. Risks use a random `revision` instead, because two writes can land in the same millisecond.

## CSK1 encrypted archive

The authoritative specification is [ARCHIVE_FORMAT.md](ARCHIVE_FORMAT.md). This section explains how it relates to the data model.

### Shape

An admin creates an archive with `POST /api/export` (3 per minute) and a passphrase. The result is one line of ASCII:

```
CSK1.<salt>.<box>
```

- `CSK1` is the format version. Anything else is rejected.
- `salt` is base64 of 16 random bytes, always 24 characters.
- `box` is the same `seal()` framing used everywhere else: base64 of `iv (12) || ciphertext || tag (16)`, associated data `["cisokit-export",1]`.

### Key derivation

The archive key is `scrypt(passphrase, salt, 32 bytes, N = 65536)` with Node's defaults r = 8 and p = 1. The passphrase must be 24 to 512 characters. It is never stored. Note what is absent: the archive does not use the tenant DEK, the KMS key or the local master key. That is the point. You can restore onto a fresh instance with different keys, and losing your KMS key does not lose your archive. It also means the passphrase is the only thing protecting the file, so treat it like a root credential and store it apart from the file.

### Payload and the versioned notice

Decrypted, the payload is JSON with `notice`, `records`, `files` and `manifest`.

- `notice` is `archiveNotice` from `archive.mjs`: `{ version: 1, text: "<readiness disclaimer>" }`. Importers accept archives without it (older exports) and must not treat it as data.
- `records` is keyed by the kinds in `archive.mjs` `kinds`: `company`, `setup`, every key of `sections`, then `history`, `exceptions`, `trust-rules`, `evidence-versions`, `observations`, `acknowledgements`, `control-tests`, `audit-samples`, `events`. Each row is plaintext JSON with `id` and `updated`.
- `files` maps object ids to base64 file bytes, covering current attachments, `history` attachments and objects pinned by audit requests.
- `manifest` maps each object id to the SHA-256 of its raw bytes.

Not exported on purpose: `invites` (links only work on the issuing instance), `snapshot` (the worker rebuilds it), everything in `transient`, `tenant_keys`, and wrapping keys. Also absent from the `kinds` list today: `Users`, `Groups`, `preferences` and `playbook-progress`. After a restore, SCIM reprovisions directory identities on its next sync, and per-user layout and playbook ticks start fresh. Plan for that when you run a restore drill.

### Size and integrity

The exporter stops with `Archive limit` once record JSON plus raw file bytes pass 32 MiB, rather than writing a partial archive. On import, `unpack()` authenticates the box, then `verifyAttachments()` checks that every referenced object is present exactly once, that pinned digests match, and that the manifest matches every file. Archives from before the manifest existed still get the authentication and reference checks.

### Backwards compatibility rules

- Field labels in `sections` are only ever added, never renamed.
- New kinds can appear in `records` when `sections` grows.
- `notice` is optional on import.
- `audit-samples` rows gained `populationIds` and `size`; older rows without them still import, but their draw cannot be replayed from the pack alone.

### Restore

`selfhost/restore.mjs` refuses to run against `DATABASE_URL`, `EVIDENCE_BUCKET`, `KMS_KEY_ID` or a non-loopback `PUBLIC_ORIGIN`: restores happen into an isolated local instance. It requires a destination with no records other than `snapshot`, re-seals every file and record under the destination's own DEK and tenant with associated data `[tenant, kind, id, version]`, and recomputes blind indexes and search terms. No ciphertext from the source is reused. See [BACKUP_AND_DR.md](BACKUP_AND_DR.md) for the drill.

## Safe SQL inspection for operators

These queries show structure, counts and timing. None of them decrypts anything, and none of them selects `ciphertext`, `wrapped` or `lookup` values. Even though those are not plaintext, keep them out of terminals, tickets and chat; there is no operational reason to look at them.

Ground rules:

- Use `BEGIN READ ONLY` and end with `ROLLBACK`. You are looking, not fixing.
- Use the restricted role, not a superuser. A superuser bypasses RLS, so a query that "works" as `postgres` tells you nothing about what the app can see.
- Supply the tenant UUID from your protected configuration (`TENANT_ID` on AWS, the local secrets volume on Compose). Do not paste it into chat or tickets. The value below is a placeholder.

On the Compose stack, the `postgres` service accepts a local superuser connection, so drop to the `app` role inside the transaction:

```sh
docker compose exec postgres psql -U postgres -d cisokit
```

### Confirm row security is enforced

```sql
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname IN ('records', 'tenant_keys', 'transient');

SELECT tablename, policyname, permissive, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename;
```

Expect `t`, `t` for all three tables and exactly one `tenant_scope` policy per table with `cmd = ALL`.

### Show that an unscoped session sees nothing

```sql
BEGIN READ ONLY;
SET LOCAL ROLE app;
SELECT count(*) FROM records;   -- 0: app.tenant is not set
ROLLBACK;
```

### Count records by kind

```sql
BEGIN READ ONLY;
SET LOCAL ROLE app;
SET LOCAL app.tenant = '00000000-0000-4000-8000-000000000000';
SELECT kind, count(*) AS rows, max(updated) AS last_change
FROM records
GROUP BY kind
ORDER BY kind;
ROLLBACK;
```

### Check key versions and rotation progress

```sql
BEGIN READ ONLY;
SET LOCAL ROLE app;
SET LOCAL app.tenant = '00000000-0000-4000-8000-000000000000';
SELECT version, created, now() - created AS age
FROM tenant_keys
ORDER BY version;

SELECT version, count(*) AS records
FROM records
GROUP BY version
ORDER BY version;
ROLLBACK;
```

After a completed `rotate`, every record shows the newest version. A key older than 365 days makes the `key-rotation` check fail.

### Check search and lookup coverage

```sql
BEGIN READ ONLY;
SET LOCAL ROLE app;
SET LOCAL app.tenant = '00000000-0000-4000-8000-000000000000';
SELECT kind,
       count(*) FILTER (WHERE search_terms IS NULL) AS no_search_terms,
       count(*) FILTER (WHERE lookup IS NULL)       AS no_lookup
FROM records
GROUP BY kind
ORDER BY kind;
ROLLBACK;
```

Non-searchable kinds (for example `events`) legitimately have empty terms, and kinds without an indexed field have no lookup.

### Count live sessions and lockouts

```sql
BEGIN READ ONLY;
SET LOCAL ROLE app;
SET LOCAL app.tenant = '00000000-0000-4000-8000-000000000000';
SELECT split_part(purpose, ':', 1) AS purpose,
       count(*) AS active,
       max(expires) AS latest_expiry
FROM transient
WHERE expires > now()
GROUP BY 1
ORDER BY 1;
ROLLBACK;
```

`login` rows are recent failed or pending sign-in attempts. If an operator is locked out, the rows expire 15 minutes after each attempt; wait it out rather than deleting rows by hand.

## Gotchas worth remembering

- The record body is one blob. You cannot `UPDATE` a single field in SQL, and you should not try: writes go through the API so history, events, blind indexes and search terms stay consistent.
- `updated` changes on every write, including automated ones, which is why a long-open edit form can come back with 409.
- Database backups, object store backups and the matching wrapping key must be restorable together. A database restore without the KMS key or local key file is a pile of ciphertext.

## Related reading

- [ARCHIVE_FORMAT.md](ARCHIVE_FORMAT.md): CSK1 specification and import rules
- [ARCHITECTURE.md](ARCHITECTURE.md): containers and network boundaries
- [THREAT_MODEL.md](THREAT_MODEL.md): what the encryption design defends against
- [BACKUP_AND_DR.md](BACKUP_AND_DR.md) and [RUNBOOK.md](RUNBOOK.md): restore drills and key maintenance
- [INTEGRATIONS.md](INTEGRATIONS.md): collectors and the data they write
- ADRs: [tenant collection](adr/0001-tenant-collection.md), [envelope](adr/0002-envelope.md), [tenant](adr/0003-tenant.md), [search](adr/0004-search.md), [sessions](adr/0005-sessions.md), [archives](adr/0006-archives.md)
