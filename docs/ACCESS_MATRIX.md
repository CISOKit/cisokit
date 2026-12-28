# CISOKit access matrix

Who can reach what, and where the code enforces it. Route and role checks include `selfhost/api.mjs`, `selfhost/ai-routes.mjs`, `selfhost/interactivity.mjs`, `selfhost/policy.mjs`, `selfhost/auth.mjs`, `selfhost/web.mjs` and the SQL migrations. If you change one of those files, update this page in the same change.

For the day-to-day version of the same rules, read the [administrator guide](ADMIN_GUIDE.md).

## The model in plain words

Think of three rings.

1. **Anonymous visitors** reach only the public Trust Center, its status, the request form, the bundled guides (unless `PUBLIC_GUIDES=false`), the sample workspace (when `SAMPLE_WORKSPACE=on`) and the sign-in endpoints.
2. **Staff** (`admin`, `editor`, `viewer`) sign in through your identity provider, or as the local operator, and work inside the registers. Admin is the only role that changes configuration, publishes to the Trust Center, issues invites or exports data.
3. **Outside parties** (`auditor`, `guest`) hold a scoped invite link. Each request re-reads the invite, so revocation or expiry ends access on the next click.

Two design choices make this hold up:

- **The server decides.** The SPA hides buttons a role cannot use, but every refusal that matters is a 401, 403 or 404 from the API. A crafted request from a viewer gets exactly what the viewer's browser would have.
- **Roles are resolved per request.** For SSO sessions, `roleFor` re-checks the directory record and group mapping on every call. Removing a group membership or deactivating a person takes effect immediately, with no session hunt.

## Role Definitions

| Role | Group | How someone gets it | Ends when |
| --- | --- | --- | --- |
| `admin` | staff | Local operator passphrase (`ADMIN_HASH`), or an SSO group mapped to `admin` in `SSO_GROUP_ROLES` | Session idle 30 minutes, 12 hours from start, sign out, group removed, directory deactivation |
| `editor` | staff | SSO group mapped to `editor` | Same as admin (SSO) |
| `viewer` | staff | SSO group mapped to `viewer`, or `SSO_DEFAULT_ROLE=viewer` | Same as admin (SSO) |
| `auditor` | outside | Invite from Audit Manager, bound to one audit and the audit's Auditor email, 1 to 90 days | Invite expiry or revocation, plus session limits |
| `guest` | outside | Approved Trust Center request (30 or 90 days, named documents), or an SSO user with no mapped group when `SSO_DEFAULT_ROLE` is unset or `guest` | Invite expiry, revocation, or revocation of the trust rule that issued it |

Role precedence when several groups map: `admin`, `editor`, `viewer`, `auditor`, `guest` (order of `roles` in `selfhost/sso-presets.mjs`). `SSO_DEFAULT_ROLE=none` refuses unmapped people entirely, which is the setting I recommend once your groups are in place.

A guest who signed in through SSO is not the same as an invited guest. Only an invite carries a document scope, so only an invited guest who accepted the current agreement can read NDA statements.

Terms used below, from `selfhost/policy.mjs`: **adminOnly** means role `admin`; **staffOnly** means `admin`, `editor` or `viewer`; **write(kind)** means the kind is a register in `sections` and the role is `admin`, or `editor` when the kind is not one of the `adminKinds` (`audits`, `auditor`, `trust`, `trust-requests`, `integrations`).

## Request Pipeline

Middleware runs in this order in `createApi()`. Where a route sits in this list decides which protections apply to it.

| Step | Applies to | Effect |
| --- | --- | --- |
| 1. `Cache-Control: no-store` | Everything | No API response is cached |
| 2. `GET /api/health` | Only this route | Answers before rate limits and cookies |
| 3. Global rate limit, cookies, body parsers | Everything after health | 300 requests per minute per client; JSON (and `application/scim+json`) up to 6 MB; form bodies up to 512 KB |
| 4. Sample, SCIM, SSO start and callback | `/api/sample`, `/scim/v2`, `/sso/*` | Mounted before the Origin check |
| 5. **Origin check** | Every later non-GET request | 403 unless `Origin` equals `PUBLIC_ORIGIN` exactly |
| 6. Login, logout, public Trust Center, invite redemption | Those routes | Run without a session |
| 7. Session resolution | Every later request | Reads `sid`, resolves role (local, invite or SSO) |
| 8. `GET /api/config` | Only this route | Answers with or without a session |
| 9. **401 gate** | Every later request | No resolved role means 401 |
| 10. Error envelope | `/api` 4xx | `{code, message, fix}`; submitted values are never echoed |

CSRF protection is the pair of `SameSite=Lax` on `sid` and the exact Origin check on every state-changing method after step 5. Some GET routes append audit events (Trust Center views and downloads, audit packs) but none change register data.

## API Route Access Matrix

Legend: **Y** allowed, **N** refused, **S** scoped (see notes). "Guest" is an invited guest; an SSO guest gets the same minus NDA reads. Editor and Viewer appear in the notes where they differ from Admin.

### Unauthenticated and sign-in routes

| Method | Path | Public | Guest | Auditor | Admin | Auth, CSRF and rate-limit notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/health` | Y | Y | Y | Y | Runs `SELECT 1`. No rate limit |
| GET | `/api/sample/*` | Y | Y | Y | Y | 404 unless `SAMPLE_WORKSPACE=on`; non-GET gets 405. Synthetic, allowlisted reads only |
| GET, POST, PUT, PATCH, DELETE | `/scim/v2/:kind{/:id}` | N | N | N | N | Bearer token whose SHA-256 equals `SCIM_TOKEN_HASH`; source inside `SCIM_SOURCE_CIDRS` (else 403); 60 per minute per source and 600 per tenant (else 429); token in the query string is 400. Kinds: `Users`, `Groups`, `ServiceProviderConfig`, `Schemas`, `ResourceTypes` (discovery is GET only). No Origin check |
| GET | `/sso/start` | Y | Y | Y | Y | Starts a five-minute flow, sets `flow` cookie (`SameSite=None`). `?test=1` requires an admin SSO session or the local operator, never an invite session |
| ALL (GET for OIDC, POST for SAML) | `/sso/callback` | Y | Y | Y | Y | Requires a live `flow` cookie matching the current provider and protocol (else 403). Creates `sid` only when a role resolves; test flows never create a session |
| POST | `/api/password-reset/request`, `/api/password-reset/confirm` | Y | Y | Y | Y | Origin checked. Per action, 5 per IP and 30 per tenant in ten minutes. [Operator recovery](EMAIL_SETUP.md#operator-recovery) requires local login and configured mail |
| POST | `/api/login` | Y | Y | Y | Y | Local login checks the database verifier if present, otherwise `ADMIN_HASH`. 8 per minute, plus 5 per source and 20 per instance per 15 minutes (429). Origin checked |
| POST | `/api/logout` | Y | Y | Y | Y | Deletes the server session, clears `sid`. Origin checked |
| GET | `/api/public` | Y | Y | Y | Y | Public statements only, with linked control results |
| GET | `/api/public/status` | Y | Y | Y | Y | Component health, published counts, public subprocessor names. No check details |
| POST | `/api/public/request` | Y | Y | Y | Y | Trust Center request. 5 per minute. Origin checked. Optional CRM lookup sends only the email domain |
| POST | `/api/invite/accept` | Y | Y | Y | Y | 64-hex token; 401 if unknown, revoked or expired. 10 per minute. Origin checked. Redeemable until expiry |
| POST | `/api/machine/v1/evidence`, `/api/machine/v1/controls/:id/test` | N | N | N | N | Machine credential only (`Authorization: Bearer cskm_...`), no session and no Origin check. Token hash compared in constant time; revoked or expired gives 401; missing scope or control outside the credential's list gives 403; a control bound to an automated check gives 409. 60 per minute per address before authentication and 30 per minute per credential after it. Token in the query string is 400. Bodies are read only after authentication: evidence is the vault framing (one JSON line, then the file, 25 MB), test results are JSON up to 16 KB. Logs `create` or `test` events with `actorRole: machine` |
| GET | `/api/config` | Y | Y | Y | Y | Role and public flags for everyone. Admin also gets missing setting names, group mapping, default role, callback, SCIM base, key version and provider, last export |

### Authenticated routes (401 without a session)

| Method | Path | Public | Guest | Auditor | Admin | Auth, CSRF and rate-limit notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/data/:kind` | N | S | S | Y | `can(role,"read",kind)`. Staff read every readable kind except `invites` and `events` (admin only). Guest and auditor read `trust` (public projection, plus named NDA statements for an invited guest who accepted). Auditor reads `auditor` rows assigned to their email and audit |
| POST | `/api/data/:kind` | N | N | N | Y | `write(kind)`. Editor: all registers except `adminKinds`. Viewer: N. Extra rules below |
| POST | `/api/data/exceptions` | N | N | N | Y | adminOnly. Existing control, reason, future expiry, State `Requested` or `Approved` |
| GET | `/api/exceptions` | N | N | N | Y | adminOnly |
| GET | `/api/trust/rules` | N | N | N | Y | adminOnly. Active rules |
| POST | `/api/trust/rules` | N | N | N | Y | adminOnly. `email`, `domain` or `company`; `manual` or `auto`; company cannot be auto |
| POST | `/api/trust/rules/:id/revoke` | N | N | N | Y | adminOnly. Revokes rule invites and withdraws its pending requests |
| POST | `/api/trust/acknowledge` | N | S | N | N | Invited guest only, `version` must equal the current agreement version. Records text hash and reissues the session |
| GET | `/api/trust/:id/download` | N | S | N | N | Invited guest who accepted, statement eligible for their email and named in their invite. Logs `download` |
| POST | `/api/trust-requests/:id/:decision` | N | N | N | Y | adminOnly. `approve` (needs `documents` and `days` 30 or 90), `decline` (alias `deny`), `revoke`. 409 if already decided |
| POST | `/api/invite` | N | N | N | Y | adminOnly. Auditor invite for an audit; email taken from the audit; `days` 1 to 90; a `role` key is rejected |
| POST | `/api/invite/:id/revoke` | N | N | N | Y | adminOnly. Also marks a linked approved Trust Center request Revoked |
| POST | `/api/search` | N | N | S | Y | Staff search records and guides; auditor searches assigned requests only; guest 403. Query up to 100 characters. 60 per minute |
| GET | `/api/policies/:id/history` | N | N | N | Y | staffOnly |
| POST | `/api/acknowledge` | N | N | N | Y | Any staff role, including viewer. Approved policy, current version only |
| GET | `/api/checks/catalog` | N | N | N | Y | staffOnly |
| GET | `/api/catalog` | N | N | N | Y | staffOnly |
| GET | `/api/coverage` | N | N | N | Y | staffOnly. `?library=*` adds framework examples |
| POST | `/api/storage/check` | N | N | N | Y | adminOnly |
| POST | `/api/identity/check` | N | N | N | Y | adminOnly. OIDC discovery and key count, or SAML certificate dates |
| POST | `/api/cloud/check` | N | N | N | Y | adminOnly. Runs every collector now |
| GET | `/api/audits/:id/population` | N | N | N | Y | staffOnly. Sampling preview |
| POST | `/api/audits/:id/sample` | N | N | N | Y | adminOnly. `mode` `files`, `requests`, `tickets` or `collection`; verifies digests before saving. `collection` draws from the sealed population of one in-period receipt and stores the receipt and digests with a sealed snapshot |
| GET | `/api/audits/:id/collection` | N | N | S | Y | Staff, or the assigned auditor (else 404). Receipts for the audit's control and period with digests and counts, no item IDs |
| GET | `/api/audits/:id/collection/:period/population` | N | N | S | Y | Admin, or the assigned auditor (else 404). Editors and viewers get 403. `?format=csv` for CSV. File no longer matching its receipt gives 409. Logs `population` |
| GET | `/api/audits/:id/collection/samples/:sample` | N | N | S | Y | Admin, or the assigned auditor. Recomputes the selected items from the sealed file and checks both digests (409 on mismatch). Logs `population` |
| GET, POST | `/api/machine-credentials`, `/api/machine-credentials/:id/rotate`, `/api/machine-credentials/:id/revoke` | N | N | N | Y | adminOnly. Create returns the token once. 20 writes per minute. Logs `create`, `rotate`, `revoke` |
| GET | `/api/pack/:id` | N | N | N | Y | adminOnly. 32 MB limit (413), digest mismatch 409, including a population file that no longer matches its receipt. Logs `pack` |
| GET | `/api/auditor/:id/file` | N | N | S | Y | Staff, or the assigned auditor (else 404). Digest mismatch 409 |
| POST | `/api/auditor/:id/respond` | N | N | N | Y | Admin, editor or the linked control owner. Submit or resubmit up to 16,000 characters |
| POST | `/api/auditor/:id/comment` | N | N | S | Y | Staff or assigned auditor |
| POST | `/api/auditor/:id/return`, `/api/auditor/:id/accept` | N | N | S | Y | Assigned auditor or admin. Returns and admin acceptance require a reason. Uploaders cannot accept |
| GET | `/api/reminders`, `/api/executive-summary` | N | N | N | Y | staffOnly |
| POST | `/api/reminders/send` | N | N | N | Y | Empty object for webhook. Email requires `sendEmail: true` and is limited to 5 batches per IP in ten minutes |
| POST | `/api/access/:id/attest`, `/api/access/:id/verify` | N | N | N | Y | Admin or assigned editor, excluding self-review |
| GET | `/api/file/:id` | N | N | N | Y | staffOnly. Evidence Vault file |
| GET | `/api/ai/status` | N | N | N | Y | Admin or editor. Enabled flag, provider and model only |
| POST | `/api/ai/advisor`, `/api/ai/review-evidence` | N | N | N | Y | Admin or editor. Rate limit shared with questionnaire polish per user |
| GET, POST | `/api/questionnaires` | N | N | N | Y | Admin or editor. List packs and runs or generate new templated drafts |
| GET | `/api/questionnaires/:id` | N | N | N | Y | Admin or editor. Read a saved run |
| POST | `/api/questionnaires/:id/:action` | N | N | N | Y | Admin or editor. Edit, approve or polish at the current revision. Editing clears sign-off |
| GET | `/api/questionnaires/:id/export/:format` | N | N | N | Y | Admin or editor. Only approved replies in CSV or Markdown |
| POST | `/api/vendors/:id/questionnaire` | N | N | N | Y | staffOnly plus `write("vendors")`, so admin and editor. Must quote `updated` (409 on change) |
| POST | `/api/risks/:id/accept` | N | N | N | Y | adminOnly. Must quote current `revision` |
| GET | `/api/email/status` | N | N | N | Y | Provider, configuration status, sender domain and missing setting names |
| POST | `/api/email/test` | N | N | N | Y | Test delivery, 5 per IP in ten minutes |
| POST | `/api/access/nudge` | N | N | N | Y | Email assigned pending reviewers, 5 per IP in ten minutes |
| POST | `/api/access/campaign` | N | N | N | Y | adminOnly |
| POST | `/api/setup` | N | N | N | Y | adminOnly. 409 while configuration is incomplete |
| POST | `/api/export` | N | N | N | Y | adminOnly. 3 per minute. Passphrase 24 to 512 characters |
| GET | `/api/preferences/overview-layout` | N | N | N | Y | staffOnly. Per person |
| PUT | `/api/preferences/overview-layout` | N | N | N | Y | staffOnly. Body under 4 KB (413), version 1 widget list |
| GET | `/api/controls/:id/playbook-progress` | N | N | N | Y | staffOnly |
| PUT, PATCH | `/api/controls/:id/playbook-progress` | N | N | N | Y | `write("controls")`: admin and editor. Up to 64 steps |
| POST | `/api/controls/:id/test` | N | N | N | Y | `write("controls")`. `Passed` or `Failed`, note required |
| POST | `/api/bulk/:kind` | N | N | N | Y | `controls`, `actions`, `access`, `evidence-mapping` only; `write(kind)`; up to 200 ids; all-or-nothing |
| POST | `/api/actions/from-gap` | N | N | N | Y | `write("actions")`. Links a control, evidence or risk; returns an open duplicate instead of a second action |
| GET | `/api/history/:kind/:id` | N | N | N | Y | staffOnly plus read. Up to 200 events: when, actor, action |
| GET | `/api/controls/:id/timeline` | N | N | N | Y | staffOnly. `from` and `to` dates, default the last 365 days |

### Extra rules on `POST /api/data/:kind`

These are the field-level checks that sit inside the generic save, and they catch people out:

| Kind | Rule |
| --- | --- |
| any | Every field is a string up to 16,000 characters; choice fields must use listed values; `title` required; linked `Control`, `Audit` and `Evidence` must exist; concurrent edits return 409 |
| `policies` | Only admin may set `Approved`, only from `In review` and with unchanged text. An SSO user cannot approve their own edit. Text changes bump the version and clear approvals |
| `vendors` | Only admin may change `Public subprocessor` or rename a public subprocessor. Questionnaire answers change only through the questionnaire route |
| `risks` | Valid levels, residual pair set together, `Mitigate` needs a Treatment, mitigating controls must exist. A revision mismatch returns `stale-risk` |
| `audits` | Valid period. Changing scope fails once requests exist for the audit |
| `auditor` | The Auditor email must equal the audit's. Sampled rows cannot change audit or sample |
| `trust-requests` | Status must be `Pending` and no id (create only) |
| `access` | A new `Rejected` decision creates a Remediation action due in 7 days. Only admins can change the reviewer, account or system of an existing review |
| `evidence-vault` | Upload as base64 in `file`, or an explicit `form: "attestation"` with a description |

### Web server routes (`selfhost/web.mjs`)

| Path | Who | Notes |
| --- | --- | --- |
| `/api/*`, `/scim/*`, `/sso/*` | Proxied to the API | `X-Forwarded-For` is replaced with the socket address, or the last hop when `TRUST_ALB=true` (AWS web tasks only) |
| `/routes.json`, `/sitemap.xml` | Everyone | The public path list |
| `/assets`, `/fonts`, `/docs` | Everyone | Static files from the build |
| everything else | Everyone | The SPA shell. Access is decided by the API calls the page makes |

Every response from web carries `Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'`, `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`.

## UI Surface & Action Matrix

From `visible()` and the action props in `src/selfhost/main.tsx`. Hiding is a convenience; the API rows above are the enforcement.

| Route | Anonymous | Guest | Auditor | Viewer | Editor | Admin |
| --- | --- | --- | --- | --- | --- | --- |
| `/public`, `/hosting`, `/invite` | Y | Y | Y | Y | Y | Y |
| `/help` and guides | if `PUBLIC_GUIDES` | Y | Y | Y | Y | Y |
| `/sample/*` | if `SAMPLE_WORKSPACE=on` | if on | if on | if on | if on | if on |
| `/trust` | N | Statements | Statements | Y | Y | Settings tab |
| `/auditor` (Auditor Portal) | N | N | Assigned requests | Y | Y | Y |
| `/` Overview, `/my-items`, registers | N | N | N | Read | Read and write (not admin kinds) | Y |
| `/trust-requests` Requests tab | N | N | N | Read-only list | Read-only list | Inbox, rules, decisions, access log |
| `/setup`, `/system` | N | N | N | N | N | Y |

| Action | Viewer | Editor | Admin |
| --- | --- | --- | --- |
| Create and edit controls, evidence, mappings, crosswalk, policies, vendors, risks, actions, access, assets, people | N | Y | Y |
| Create and edit audits, auditor requests, Trust Center statements, integrations | N | N | Y |
| Record a manual control test, tick playbook steps, bulk edit, raise a gap action | N | Y | Y |
| Respond to an auditor request | Linked control owner only | Y | Y |
| Comment on an auditor request | Y | Y | Y |
| Send a configured reminder digest from Overview | N | N | Y |
| Sign an access review or verify removal, excluding self-review | N | Assigned reviewer only | Y |
| Acknowledge a policy | Y | Y | Y |
| Approve a policy, approve an exception, accept a risk, mark a public subprocessor | N | N | Y |
| Draw an audit sample, download an audit pack, issue or revoke invites | N | N | Y |
| Decide Trust Center requests, manage trust rules, read the access log | N | N | Y |
| Start an access review campaign | N | N | Y |
| Run checks now, check identity or storage settings, run Setup, export | N | N | Y |
| Customize the Overview, download the owner digest | Y | Y | Y |

A guest sees a **Download statement** link only on NDA statements they may open. An auditor sees only their portal, their requests and guide search.

## Tenant Isolation & PostgreSQL Row-Level Security

Each instance serves one tenant, whose UUID comes from `TENANT_ID` or the generated `/run/local/tenant` file. Isolation is still enforced in the database, so a shared PostgreSQL server or a bug in a query cannot cross tenants.

**Tables.** Migration `001-tenant-store.sql` creates `tenant_keys`, `records` and `transient`. Migration `002-search-and-session.sql` adds `transient.started`, `records.search_terms` and indexes, and inherits row security from 001.

| Table | Holds |
| --- | --- |
| `tenant_keys` | Wrapped data keys per tenant and version |
| `records` | Every register, event and history row as ciphertext, with blind-index `lookup` and HMAC `search_terms` |
| `transient` | Sessions, SSO flows, invites, login and SCIM counters, sealed, keyed by HMAC, with `expires` |

**Policy.** Each table has `ENABLE` and `FORCE ROW LEVEL SECURITY` and one permissive policy named `tenant_scope` for all commands:

```sql
USING (tenant = NULLIF(current_setting('app.tenant', true), '')::uuid)
WITH CHECK (tenant = NULLIF(current_setting('app.tenant', true), '')::uuid)
```

**Binding.** Every database call goes through `tx()` in `selfhost/db.mjs`, which opens a transaction and runs `SELECT set_config('app.tenant', $1, true)`. The `true` makes the setting transaction-local, so a pooled connection never carries one request's tenant into the next. Without the setting, `NULLIF` yields NULL and every row is invisible. Queries also filter `tenant = $1` explicitly as a second layer.

**Startup checks.** The API and worker refuse to start when:

- the connected role is a superuser, has `BYPASSRLS` or `CREATEROLE`, or is a member of `cisokit_owner` ("Unsafe database role"), or
- any of the tenant tables lacks enabled, forced and active row security with exactly the `tenant_scope` policy carrying both predicates ("Database migration required").

**Roles.** In Compose, `selfhost/postgres.sh` creates `app` (`LOGIN NOSUPERUSER NOBYPASSRLS`) and a non-login `cisokit_owner` that owns the DDL. `app` gets only `SELECT, INSERT, UPDATE, DELETE` on the tenant tables. For your own server or RDS, give the app role the same shape; `DATABASE_URL` must never point at an owner or admin role.

**Encryption binds rows too.** Record ciphertext is sealed with AES-256-GCM using additional data of tenant, kind, id and key version. A row copied into another tenant or kind fails to open.

**Prove it.** The isolated test generates synthetic SQL from `selfhost/rls.integration.mjs` and runs it in a throwaway PostgreSQL container with no network:

```powershell
./selfhost/test-rls.ps1
```

It needs a locally cached `postgres:17-alpine` image (it runs with `--pull=never`) and prints "Tenant isolation and restricted PostgreSQL role checks passed." on success.

## Audit Trail & Access Logging

There are two separate records, and it helps to know which answers which question.

**The events register** (records of kind `events`) is the business audit trail. Each event stores a title, `action`, `kind`, `record` id and `actor`: the person's email, `Operator` for the local operator, `Public` for Trust Center requests, `SCIM` for provisioning and `System` for automated changes. Guest Trust Center events also carry the invite id and agreement version. Only admins read the full register (`GET /api/data/events`). Staff see one record's events through `GET /api/history/:kind/:id`.

| Area | Actions recorded |
| --- | --- |
| Registers | `create`, `update` on every save; `bulk-update` with the changed field names; history rows keep the previous version |
| Controls | `test` (manual test, with reviewer), `checklist` (playbook steps) |
| Policies | `acknowledge` per person and version |
| Exceptions | `Requested` or `Approved` |
| Risks | `accept` |
| Vendors | `open`, `review` on questionnaire rounds |
| Access | `campaign`, `attest`, `verify`, `invalidate` and `create` for automatic remediation actions |
| Remediation | `create` with `source: gap` for gap actions |
| Audits | `sample`, `pack`, `population` (population file or sample selection read, with actor role) |
| Machine credentials | `create`, `rotate`, `revoke`; each push writes `create` (evidence) or `test` (control) with `actorRole: machine` and the credential id |
| Auditor requests | `comment`, `respond`, `return`, `resubmit`, `accept` and `unlock` |
| Invites | `invite`, `revoke` |
| Trust Center | `request`, `approve`, `decline`, `revoke`, rule `create` and `revoke`, guest `acknowledge` (with agreement version, text SHA-256, documents and time), `view`, `download` |
| Instance | `setup`, `export` |
| Directory | `scim-post`, `scim-put`, `scim-patch`, `scim-delete`, SCIM `rate-limit`, `deactivate` (Google Workspace session revocation) |

The admin Trust Center access log is a filtered view of these events (kinds `trust`, `trust-requests`, `trust-rules`, `invites`) with CSV export.

**What is not an event.** Sign-ins, sign-in refusals, searches and Overview layout saves do not write events. Operator and SSO sign-ins appear only as `login` and `denied` lines in the container log. If your audit needs a sign-in history, keep your identity provider's sign-in log as the source of record, and ship the API container logs to your log store.

**Container logs** (`docker compose logs api worker`) are JSON lines with an event name from a fixed allowlist (`ready`, `collection`, `rejected`, `failed`, `write`, `login`, `denied`, `export`, `invite`, `rotation`, `shred`), a UTC time and redacted fields. Tokens, emails, assertions, codes, cookies and file contents are redacted before writing. That is why a log line tells you *that* something was denied, and the events register (or your IdP) tells you *who*.

When you add a route, place it after the 401 gate unless it must be public, use the `policy.mjs` helpers, write its event inside the same transaction, add its row here and rerun the default Docker review (reads and empty writes for every record kind as all five roles).

Logging routes: signed-in users may submit `POST /api/client-errors`; only administrators may use `GET /api/admin/logs` and `GET /api/admin/diagnostics-bundle`.
