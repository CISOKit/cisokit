# Architecture

Use this map to see which processes run, follow a browser request to an encrypted Postgres row and find the keys that protect it.

The Express 5 API handles identity, enforces permissions and encrypts record bodies with AES-256-GCM before writing them. The React SPA hides actions a role cannot use. The API checks access even when a caller skips the UI. All three Postgres tables force row level security. The runtime image starts `FROM scratch`. Include both the API and the worker in your security review because both can decrypt tenant data.

Related reading:

- [Data model](DATA_MODEL.md) for table columns, record kinds and safe inspection queries.
- [Access matrix](ACCESS_MATRIX.md) for which role can call which route.
- [Architecture decision records](adr/README.md) for the reasoning behind tenant isolation, envelope encryption, search, sessions, archives and collectors.
- [Threat model](THREAT_MODEL.md), [runbook](RUNBOOK.md) and [self-hosting](SELF_HOSTING.md) for the operator view.

## Services

The base Compose stack defines six services. Four share the same image, including the one-shot `init` service. On AWS, `web`, `api` and `worker` share an ECS task. A separate task runs database migrations.

```mermaid
flowchart TB
  browser["Browser"] -->|"HTTPS in production"| edge["TLS gateway<br/>Caddy or AWS ALB with WAF"]
  edge --> web
  browser -->|"Local HTTP on 127.0.0.1:8080"| web
  subgraph app["Application processes"]
    web["Web proxy<br/>Port 8080"] -->|"/api, /sso, /scim"| api["Express API<br/>Port 3000"]
    worker["Worker<br/>60 seconds between runs"]
  end
  subgraph data["Storage and keys you control"]
    pg[("PostgreSQL 17<br/>tenant_keys, records, transient")]
    store[("Sealed evidence<br/>SeaweedFS or Amazon S3")]
    keys["Key wrapping<br/>Local key or AWS KMS"]
  end
  subgraph local["Compose initialization"]
    init["init<br/>No network"] -->|"Writes missing files once"| vols[("local, database and storage volumes")]
  end
  vols -->|"Local wrapping key"| keys
  api --> pg
  api --> store
  api --> keys
  worker --> pg
  worker --> store
  worker --> keys
  idp["Identity provider"] -.->|"SCIM provisioning"| edge
  api -.->|"OIDC discovery and token exchange"| idp
  api -.-> siem["HTTPS SIEM webhook"]
  api -.-> providers["CRM or check providers"]
  worker -.-> checks["Directory and check providers"]
```

Postgres uses the transaction-local `app.tenant` setting to isolate rows. It holds wrapped data keys. The app seals evidence before sending it to the object store.

Dotted arrows show optional integrations. The local sample needs no external provider, but the API and worker have outbound network access. By default, the SIEM webhook rejects a literal IP or an entire DNS result if any address is on its blocklist. For a hostname, it pins the connection lookup to the first answer. That check applies to the SIEM sender only.

| Service | Entry point | What it does |
| --- | --- | --- |
| web | `selfhost/web.mjs` | Serves the built SPA from `dist/`, sets CSP and security headers, answers `/routes.json` and `/sitemap.xml`, and proxies `/api`, `/sso` and `/scim` to the API on port 3000 |
| api | `selfhost/api.mjs` | Sessions, sign-in (operator, invite, OIDC, SAML), SCIM 2.0, role checks, workspace reads and writes, setup, sampling, audit packs, Trust Center requests, encrypted export |
| worker | `selfhost/worker.mjs` | Waits a minute between collection runs, writes control test history and the `snapshot` record, opens drift actions, optionally reconciles Google Workspace sessions every 15 minutes, and touches `/tmp/heartbeat` |
| migrate | `selfhost/migrate.mjs` | AWS only. Applies ordered migrations under an advisory lock, creates the first data key if missing, backfills indexes, then exits. A non-zero exit stops the rollout |
| init | `selfhost/init.mjs` | Compose only. Runs with `network_mode: none`, writes the tenant UUID, the 32 byte local wrapping key, the database passwords and the object store credentials into named volumes, once. It never overwrites an existing file (`flag: "wx"`) |
| postgres | `postgres:17-alpine` pinned by digest | Runs `selfhost/postgres.sh` on first start: creates the `app` login role and the non-login `cisokit_owner` role, applies the three migrations as the owner, grants the app role data access only |
| store | `chrislusf/seaweedfs:3.85` pinned by digest | Local S3-compatible object store for evidence. On AWS this is an S3 bucket with KMS default encryption |

Base Compose publishes only `web` on `127.0.0.1:${REVIEW_PORT:-8080}`. The production override publishes Caddy on ports 80 and 443 instead. Postgres and SeaweedFS use internal networks (`database` and `evidence`) with no published ports. The API also joins `default` and the worker joins `outbound`. Every app container runs read-only with `cap_drop: [ALL]`, `no-new-privileges`, a 256 process limit and a 64 MB `noexec` tmpfs on `/tmp`.

The SPA is built from `src/selfhost` and reuses CISOKit primitives (`Surface`, `Stack`, `Typography`), the shared `RiskHeatmap`, risk scoring, CSV and date helpers. The build fails if any bundle contains a hosted backend reference or calibration marker.

## Technology choices

Each choice below trades something away. Here is what and why.

**Express 5 for the API and the web proxy.** The whole server side is plain Node modules on one framework. Express 5 forwards rejected promises from async handlers to the error handler, so a failed query cannot leave a request hanging or leak a stack trace. The single error handler logs `rejected` and answers `400 {"error":"Request failed"}` with no detail. The newer path syntax is visible in `app.get("/{*path}")` in web.mjs and `app.all("/scim/v2/:kind{/:id}")` in api.mjs. Dependencies stay short on purpose: `express`, `express-rate-limit`, `cookie`, `pg`, `openid-client`, `@node-saml/node-saml` and the AWS SDK clients for KMS, S3 and the read-only checks. That is the whole runtime list in `package.json`.

**React 18 and Vite 6 for the SPA.** Vite builds a static bundle (`npm run build`, config in `selfhost/vite.config.mjs`) that web serves as files. The guides in `docs/manifest.json` are bundled at build time and rendered as text, never as HTML, so a hostile Markdown block cannot inject script. The SPA never decides access. It asks `/api/config` for the role and hides what that role cannot use, and the API checks again on every call.

**PostgreSQL with forced row level security.** Three tables hold everything: `tenant_keys`, `records` and `transient`. Every table has a `tenant_scope` policy with both `USING` and `WITH CHECK` on `tenant = NULLIF(current_setting('app.tenant', true), '')::uuid`, and both `ENABLE` and `FORCE ROW LEVEL SECURITY`. An unset tenant compares to `NULL`, which matches no rows. The API refuses to start unless all three tables pass that test and the connected role is not a superuser, has no `BYPASSRLS` or `CREATEROLE`, and is not a member of `cisokit_owner` (`selfhost/database-role.mjs`). Sessions live in Postgres too, which is why two AWS tasks can serve traffic and a restart keeps everyone signed in.

**A `scratch` runtime image.** The Dockerfile builds in `node:24-bookworm-slim`, copies the musl loader, `libstdc++`, `libgcc_s`, the CA bundle and the `node` binary out of a pinned `node:24-alpine`, then assembles the final stage `FROM scratch`. There is no shell, no package manager and no `curl` inside. It runs as `USER 1000:1000` and carries the `org.cisokit.source-digest` label so bootstrap can prove the running containers match the source you reviewed. The trade-off is operational: you cannot `docker exec ... sh` into it. Health checks and diagnostics use `node -e` instead. See [Health checks](RUNBOOK.md#health-checks).

## Request flow

1. The browser calls `/api/*` on the same origin. Writes require the configured Origin and, when present, a same-origin Sec-Fetch-Site header.
2. The API loads the session from `transient` by an HMAC of the cookie token, resolves the role on every request (local operator, invite, or SSO with directory and group mapping) and checks the action server-side.
3. Each database call runs in a transaction that sets `app.tenant`. Forced row level security limits every table to that tenant, so the browser can never select one.
4. Records are JSON sealed with AES-256-GCM under the tenant data key. The AAD is `[tenant, kind, id, key version]`, so a ciphertext copied to another row, tenant or version fails to open.
5. Contact fields (people email, vendor contact, auditor email, Trust Center approvals, SCIM user names) also store an HMAC blind index, so lookups match without decrypting.

Here is the same flow for a staff write, step by step, in the order the middleware actually runs in `createApi()`:

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as web
  participant A as api
  participant P as PostgreSQL
  B->>W: POST /api/data/risks (cookie sid, Origin header)
  W->>W: set CSP, Referrer-Policy, nosniff
  W->>A: proxy, X-Forwarded-For replaced with the real peer
  A->>A: Cache-Control no-store, 300 requests per minute per IP
  A->>A: parse JSON (6 MB) or form (512 KB)
  A->>A: non-GET and Origin is not PUBLIC_ORIGIN? 403
  A->>P: BEGIN, set_config('app.tenant', tenant, true)
  A->>P: UPDATE transient SET expires ... WHERE lookup = HMAC(sid)
  P-->>A: sealed session row, tenant_scope filtered
  A->>A: open session, resolve role (operator, invite or SSO groups)
  A->>A: can(role, "write", "risks") or 403
  A->>A: seal JSON with DEK, AAD [tenant, "risks", id, version]
  A->>P: BEGIN, set_config, INSERT ... ON CONFLICT DO UPDATE
  P->>P: tenant_scope WITH CHECK on the new row
  P-->>A: COMMIT
  A-->>B: 200 {"id": "..."}
```

A few details worth knowing:

- **Where the client address comes from.** web never trusts an incoming `X-Forwarded-For`. It overwrites the header with the socket peer address, or, only when `TRUST_ALB=true`, with the last entry the AWS load balancer appended. The API sets `trust proxy` to one hop, so `req.ip` is exactly what web decided. Every rate limit and the operator lockout key on that value.
- **Ordering matters.** `/api/health`, `/api/sample`, `/scim/v2/*`, `/sso/start`, `/sso/callback` and machine ingest run before the Origin check. Machine ingest requires a scoped bearer token. The admin test link requires same-origin navigation. The callback checks OIDC state or SAML RelayState against the browser's flow before consuming it and verifying the identity response. SCIM has its own gate (source network, rate limit, then bearer digest). Everything after the Origin check (operator login, logout, public Trust Center routes, invite acceptance, then the session middleware) requires a matching Origin on writes.
- **Sessions slide.** Reading a session extends `expires` to the lesser of now plus 30 minutes and `started` plus 12 hours, in the same `UPDATE`. An idle session dies after 30 minutes, and no session outlives 12 hours.
- **Each call is its own short transaction.** `tx()` in `selfhost/db.mjs` checks out a pooled connection, runs `BEGIN`, sets `app.tenant` with `set_config(..., true)` (transaction-local, so it cannot leak to the next user of that pooled connection), runs the work and commits. Where two writes must commit together, for example a Trust Center approval and the guest invite it creates, handlers use `repository.transaction()` so both run on one locked connection.

## Keys

| Key | Where | Rotation |
| --- | --- | --- |
| Wrapping key (KEK) | AWS KMS key with automatic rotation, or local key file in its own volume | KMS rotates yearly. Local: `rewrap` action re-wraps every DEK under a new key |
| Data key (DEK) | `tenant_keys`, wrapped, one row per version | `rotate` action adds version n+1, re-encrypts records, blind indexes and objects |
| Blind index key | HKDF of the current DEK | Recomputed during rotation |
| Export key | scrypt of a separate passphrase per export | New salt per export |
| Backup key | Separate KMS key for the AWS Backup vault | KMS rotation |

Crypto-shredding deletes the tenant's sessions, records and wrapped keys in one transaction, then the objects. Copies in backups and earlier exports stay readable only to holders of those keys and passphrases.

### Envelope encryption flow

```mermaid
flowchart TB
  kek["Wrapping key: AWS KMS key, or 32 bytes in /run/local/key"]
  wrapped[("tenant_keys: tenant, version, wrapped, created")]
  dek["Data key version n: 32 random bytes, held in memory"]
  kek -->|"wrap: KMS Encrypt with context, or AES-256-GCM with context as AAD"| wrapped
  wrapped -->|"unwrap once at startup in initialize()"| dek
  dek -->|"AES-256-GCM, AAD tenant, kind, id, version"| rec[("records.ciphertext")]
  dek -->|"AES-256-GCM, AAD tenant, objects, id, version"| obj[("object tenant/id, body version.box")]
  dek -->|"AES-256-GCM, AAD tenant, purpose, lookup"| tr[("transient.ciphertext: sessions, flows, invites")]
  dek -->|"HKDF label directory-index, then HMAC-SHA256"| idx["records.lookup, transient.lookup"]
  dek -->|"HKDF label record-search-v1, keyed word prefixes"| st["records.search_terms, GIN index"]
```

How it works in `selfhost/crypto.mjs`:

- `seal(key, context, data)` picks a random 12 byte IV, encrypts with AES-256-GCM and a 16 byte tag, uses `JSON.stringify(context)` as AAD, and returns base64 of `iv | ciphertext | tag`. `open()` rejects anything shorter than 28 bytes or not canonical base64 before it tries to decrypt.
- `wrapper(tenant, version, local, keyId)` wraps data keys. With `KMS_KEY_ID` set, it calls KMS `Encrypt` and `Decrypt` with the encryption context `{tenant, version, purpose: "cisokit-data"}`, so a wrapped key copied to another tenant or version fails at KMS, and the context shows up in CloudTrail. Without KMS it seals the data key under the local 32 byte key using that same context as AAD. A local key of the wrong length throws `Key unavailable` and the service will not start.
- `index(key, value)` derives a separate key with HKDF-SHA-256 and the label `directory-index`, then HMACs the trimmed, lowercased value. Search terms use a second HKDF label, `record-search-v1`, so the contact index key and the search key are independent.
- Evidence objects are stored at `<tenant>/<object id>` with a body of `<key version>.<sealed box>`. That version prefix is how a rotated key ring still opens an object that has not been resealed yet.
- Sessions, sign-in flows, invites and rate-limit counters live in `transient`, keyed by an HMAC of the token and sealed under the current data key. That is why every key change ends all sessions: the old rows can no longer be opened, so `key-maintenance.mjs` deletes them on purpose.

On startup `initialize()` takes advisory lock `728161`, checks the role and the policies, unwraps every version in `tenant_keys`, and creates version 1 if the table is empty. The api and worker each hold that key ring in memory for their lifetime. That single fact explains most of the key maintenance rules in the [runbook](RUNBOOK.md#key-maintenance).

## Continuous evidence

`collectors.mjs` defines read-only checks grouped by collector: instance (sealed canary object, bucket privacy and versioning, key age and KMS rotation, recent encrypted export), directory (people marked as left with active accounts) and program (access review decisions, supplier reviews, overdue remediation, policy approval and acknowledgement coverage, risk review dates). Starter controls bind to a check. Each result updates the control's test result, keeps a daily `control-tests` history, and a change from Passed to Failed or Error records an observation and opens one remediation item.

`coverage.mjs` rolls controls up to requirements: a requirement is Covered when a linked control passed and has fresh evidence, Partial when a linked control is not ready, and a Gap with no linked control. One control counts for every requirement it links to.

The worker loop is short enough to read in one sitting (`selfhost/worker.mjs`): initialize the key ring, then forever run `collect()`, write the heartbeat file, log `collection` with `failing` and `drift` counts, and wait 60 seconds. `collect()` takes a transaction-scoped advisory lock derived from the tenant (`pg_advisory_xact_lock(hashtextextended(tenant, 1))`) so a manual "Run checks now" from the API and the scheduled run can never interleave and open duplicate actions. [ADR 0001](adr/0001-tenant-collection.md) explains why. Besides checks, each run also opens reminder actions for overdue supplier reviews, approved policies still missing acknowledgements after 14 days, and stale evidence files. It then writes the `snapshot` record that System health and the public status page read.

The `instance-sealed` check is the one to watch. It uploads a random canary to a fixed object id, downloads it, and compares. A pass proves in one go that the object store answers, the data key unwraps and AEAD binding works. Public status reports Evidence storage as Unknown when the snapshot is older than five minutes, which is the first outside sign of a dead worker.

## Trust Center access

1. A prospect submits the public form. The API stores a `trust-requests` record and checks it against active `trust-rules` (exact email, administrator-approved domain or company name). An automatic email or domain rule marks the request Preapproved. A company rule only flags it for manual review. The form never returns a link.
2. If `TRUST_CRM_URL` is set, `trust-access.mjs` sends only the email domain to Salesforce or a fixed webhook and stores an advisory label.
3. An administrator approves with a 30 or 90 day term and a statement list, or declines. Approval runs in one transaction that locks the request and its rule, writes an event and creates a guest invite. Only the token's HMAC is stored.
4. The guest redeems the invite, records the NDA acknowledgement in an event, and only then sees and downloads the approved statements. Each view and download writes an event. Revoking the invite or its rule ends access on the next request.

The CRM call is deliberately boring: HTTPS only, no credentials, query or fragment in the configured URL, `redirect: "error"`, a 3 second timeout, and any failure becomes the label `Unavailable`. For Salesforce the URL must be a `*.my.salesforce.com` origin with path `/`, and the API builds the query itself. For a webhook it POSTs `{"domain": "..."}` and accepts only `Customer` or `Qualified prospect` back. The label never approves anything by itself.

## Risk register

Risks are records of kind `risks` with inherent and optional residual likelihood and impact. The SPA scores them with the shared illustrative `riskScore` helper and draws both matrices with the shared `RiskHeatmap`. `risk-register.mjs` holds the server rules: a new or changed Mitigate treatment creates a linked remediation action, and an Accept response needs an owner, treatment and review date plus administrator approval bound to the record revision.

The revision binding is what keeps acceptance honest. `POST /api/risks/:id/accept` locks the risk row, and the request must name the `revision` the administrator looked at. If anyone edited the risk in between, or it is no longer pending acceptance, the API answers 409 and the administrator has to look again. On success it stores the prior version in `history`, issues a new revision and writes an `accept` event, all in one transaction. A staff edit that races another edit gets its own 409 with code `stale-risk`.

## Decision record

| Decision | Choice | Why | Alternatives considered |
| --- | --- | --- | --- |
| Backend | Small Node API with one encrypted record store | Keeps identity, encryption and authorization on the server; ships in one image | Porting the hosted backend (too large and carries hosted credentials and calibration) |
| Storage model | JSON records sealed per row, typed by `model.mjs` | Field-level protection for every register with one AEAD path; schema changes are additive | Column-per-field tables with per-column encryption |
| Tenancy | One tenant per deployment, schema enforced for many | Simple key custody; RLS and AAD tests prove isolation if more tenants share a database | Shared multi-tenant UI (out of scope for this release) |
| Sessions | Postgres `transient` table keyed by HMAC of the token | Restarts keep sessions; two tasks can serve traffic | In-memory maps |
| Outside parties | Invite links for auditors and NDA readers | They are not in the company directory; scope and revocation stay with the admin | Guest accounts in the IdP |
| Scoring | Likelihood times impact on five levels, labelled illustrative | Production calibration stays outside the package | Shipping weighted models |
| Release boundary | Repository root contains only the self-host tree | Secret, brand and hosted references cannot leak into the image | Generating a filtered copy from the full checkout |

The longer versions, with context and consequences, are the [ADRs](adr/README.md). Two are worth reading before you change anything: [tenant isolation](adr/0003-tenant.md) and [envelope encryption and rotation](adr/0002-envelope.md).

## Search and documentation

The build bundles the Markdown listed in `docs/manifest.json`. React displays text and links only to known guides. Guide search runs in the browser. Staff record queries use `POST /api/search` so search text stays out of URLs. Each write replaces the record's indexed word prefixes in the same transaction. PostgreSQL intersects keyed terms with a GIN index, then the API decrypts at most 50 candidates, checks matches and returns up to five titles and destinations. Restore and data key rotation rebuild the terms. See [search privacy](THREAT_MODEL.md#search-privacy).

Search is rate limited to 60 requests per minute and refuses queries over 100 characters. Auditors get a separate path that only matches their own scoped requests, and guests only search guides ([ADR 0004](adr/0004-search.md)).

## Limits

One API process holds the key ring in memory, so stop api and worker during key maintenance. Lists decrypt a whole kind per request, which suits hundreds to low thousands of records per kind. Exports are built in memory with a 32 MB limit. See [threats](THREAT_MODEL.md), [operations](RUNBOOK.md) and [Terraform](TERRAFORM.md).

The other limits you are likely to meet:

| Limit | Value | Where it comes from |
| --- | --- | --- |
| JSON request body | 6 MB (also for `application/scim+json`) | `express.json` in api.mjs |
| Form body | 512 KB | `express.urlencoded` in api.mjs |
| Audit pack | 32 MB of files, then 413 | `/api/pack/:id` |
| General API rate | 300 requests per minute per client address | `rateLimit` in api.mjs |
| Operator sign-in | 8 per minute at the route, plus 5 per source and 20 per instance in 15 minutes | `/api/login` and `reserveLogin()` |
| Search candidates | 50 decrypted, 5 returned | `search()` in db.mjs |
| Passphrase length | 24 to 512 characters, scrypt N=65536 | `operator.mjs` and `archive.mjs` |

## Cloud evidence scope

The API and worker use the task role when AWS_REGION and KMS_KEY_ID are set. Nine additional controls cover a logging multi-region trail, root MFA, password length, active user access key age, account storage public access blocks, default volume encryption, threat detection, unrestricted remote administration ports and database storage encryption. Regional checks inspect the configured region. The access key check pages through user and key metadata and never generates a credential report. Results store exception counts only. A missing permission produces Error. Local instances show Not run.

Fresh Compose databases create the tables under a non-login owner. The application role has data access only, with forced tenant policies. For upgrades see [database ownership](UPGRADE.md#database-ownership).

On the AWS module the shape is: one ECS Fargate service with two tasks (1 vCPU, 2 GB each, web, api and worker as three containers in the task, web reaching the API on `127.0.0.1`), a deployment circuit breaker with automatic rollback, RDS PostgreSQL 17 on `db.t4g.small` with 30 GB, KMS-encrypted storage, 14 day backups and deletion protection, and an ALB with the `ELBSecurityPolicy-TLS13-1-2-2021-06` policy that health checks `/api/health`. [Terraform](TERRAFORM.md) has the full inventory.

## Design rationale

The [architecture decisions](adr/README.md) explain tenant isolation, key rotation, sign-in, search and recovery.

If you only remember three things about this design, make them these:

1. **The server decides access, every time.** Roles are resolved per request from the session, the invite record or the directory. Nothing the browser sends can name a role or a tenant.
2. **The database never sees plaintext record bodies.** It sees tenant ids, kinds, record ids, key versions, timestamps, HMAC lookups and HMAC search prefixes. That is what a database-only attacker gets, and the [threat model](THREAT_MODEL.md#search-privacy) is candid about what those leak.
3. **Keys are separate from data on purpose.** A database dump without the `local` volume or KMS access is noise. That is good for confidentiality and dangerous for recovery, which is why the [backup guide](BACKUP_AND_DR.md) insists you protect both, separately.
