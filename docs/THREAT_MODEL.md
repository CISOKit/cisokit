# Threat model

Scope: the self-hosted release in this repository, run with Docker Compose or the AWS module. Review it after any new role, collector, integration, export path or change to a trust boundary.

This page is written for the person who has to defend the deployment in a security review, which might be you, your auditor or a customer's security team. It names what is worth stealing, who might try, where the boundaries are, which line of code stops each attack, and, just as important, what this release does not stop. Where a control is the operator's job rather than the software's, it says so. The [architecture](ARCHITECTURE.md) page explains the moving parts and the [access matrix](ACCESS_MATRIX.md) lists every route by role.

## Assets

Evidence files, register records (people, access, vendors, risks, audits), Trust Center statements, directory data from SCIM, wrapped data keys and the wrapping key, the operator passphrase verifier, SCIM token digest, IdP client secret or certificate, sessions and invite links, encrypted exports and backups.

Ranked by what hurts most if lost:

| Asset | Why it matters | Where it lives |
| --- | --- | --- |
| Wrapping key (local `key` file or KMS key) | With database access, it decrypts everything. Without it, nothing can be recovered | `local` volume, or AWS KMS |
| Register records and evidence files | The confidential content of your security program: people, access, vendors, risks, audit evidence | `records.ciphertext`, sealed objects |
| Sessions and invite tokens | Live access as a staff member, auditor or NDA reader | `transient`, stored as HMAC lookups with sealed bodies |
| Operator passphrase | Break-glass admin with no second factor | Only its scrypt verifier, in `ADMIN_HASH` |
| SCIM bearer token | Can create and change directory entries from an allowed network | Only its SHA-256 digest, in `SCIM_TOKEN_HASH` |
| Encrypted exports | A complete portable copy | `.cskx` files wherever you stored them |

## Trust boundaries

1. Browser to web (public or VPN network, TLS at the load balancer).
2. Web to api (private network, same task or Compose network).
3. Identity provider to api (`/sso/callback`, `/scim/v2`).
4. api and worker to Postgres, object store and KMS.
5. Operator workstation to the instance (passphrase, key maintenance, restore).
6. Outside parties (auditors, NDA readers) through invite links, and anonymous prospects through the public Trust Center request form.
7. api to optional outbound services: the CRM lookup, code hosting checks and the Okta inventory reader. Each is off until configured, is read-only and sends no register record contents. The CRM lookup sends only the requester's email domain.

```mermaid
flowchart LR
  subgraph internet["Untrusted: internet or company network"]
    anon["Anonymous visitor or prospect"]
    staffb["Staff browser"]
    outsider["Auditor or NDA reader with invite"]
    idp["Identity provider"]
  end
  subgraph edge["Boundary 1: TLS gateway or ALB + WAF"]
    tls["TLS termination, HSTS, WAF rate rules"]
  end
  subgraph app["Boundary 2: application network"]
    web["web: CSP, proxy, X-Forwarded-For rewrite"]
    api["api: sessions, roles, Origin check, crypto"]
    worker["worker: read-only collectors"]
  end
  subgraph data["Boundary 4: internal data networks"]
    pg[("PostgreSQL, forced RLS")]
    obj[("Object store, sealed objects")]
    kms["Local key file or KMS"]
  end
  subgraph ops["Boundary 5: operator workstation"]
    operator["Operator: passphrase, key maintenance, restore"]
  end
  ext["Boundary 7: CRM, GitHub, Okta, Google, AWS APIs"]
  anon --> tls
  staffb --> tls
  outsider --> tls
  idp -->|"Boundary 3: SCIM push, SAML post via browser"| tls
  tls --> web --> api
  api --> pg
  api --> obj
  api --> kms
  worker --> pg
  worker --> obj
  worker --> kms
  api --> ext
  worker --> ext
  operator -->|"docker compose run, stdin only"| pg
```

In Compose, boundary 4 is enforced by Docker networks: `database` and `evidence` are `internal: true`, and only web publishes a port, on `127.0.0.1`. On AWS it is enforced by private subnets and security groups, with egress on 443 limited to `https_destinations` ([hardening](HARDENING.md#network-and-tls)).

## Attacker profiles

| Profile | Starting position | What they want | Primary defenses |
| --- | --- | --- | --- |
| Internet attacker | Can reach the public origin, no account | Data, a foothold, or just disruption | Network restriction, WAF, Origin check, rate limits, sign-in required for everything but public routes |
| Curious or malicious staff member | Valid SSO session as editor or viewer | Records outside their role, admin actions | Server-side role check on every request, `can()` in `policy.mjs`, events and history |
| Outside party | Valid invite as auditor or guest | Other engagements' requests, unapproved statements | Invite scope resolved per request, NDA gate, auditor rows filtered by assignment |
| Holder of a leaked credential | A forwarded invite link, a stolen cookie, a SCIM token | Use it before anyone notices | Expiry, revocation checked every request, HMAC-only storage, network gate for SCIM |
| Database-only attacker | A dump, a snapshot, or read access to Postgres | Plaintext records | Per-record AES-256-GCM, keys outside the database, AAD binding |
| Compromised dependency or image | Code running inside a container | Keys in memory, outbound exfiltration | Pinned images and lockfile, `scratch` runtime, non-root, read-only filesystem, internal networks, restricted egress on AWS |
| Host administrator | Root on the Docker host | Everything | Out of scope to defend against. This person is your operator. Prefer KMS so the wrapping key is not a file they can copy |

## STRIDE by element

| Element | Threat | Controls | Residual risk and test |
| --- | --- | --- | --- |
| Sign-in (SSO) | Spoofing with a forged or replayed assertion or code | OIDC discovery with pinned issuer, audience and signature verification, state, nonce, PKCE S256; SAML signed response and assertion, InResponseTo bound to the flow, five minute age; email domain, Google hosted domain and Entra tenant checks | IdP misconfiguration (unsigned assertion, wrong audience) is caught by tests with mocks only. Verify against your tenant |
| Sign-in (operator) | Brute force | Salted scrypt verifier, 5 attempts per source and 20 per instance in 15 minutes counted before verification, WAF rate rule | Shared operator credential has no second factor in this release. Keep it for break glass |
| Sessions | Hijack or fixation | Random 32 byte token, HttpOnly, SameSite Lax, Secure on HTTPS, stored only as HMAC, 30 minute idle expiry and 12 hour absolute limit, rotation logs everyone out | A stolen cookie can be reused until expiry or revocation |
| SCIM | Spoofed provisioning or token guessing | Requests from outside `SCIM_SOURCE_CIDRS` get 403 before the token is checked. At most 60 requests per source and 600 per tenant per minute, shared across replicas and including failed bearer checks; the first excess request records a `SCIM rate limit` event and the rest get 429. Bearer token compared by SHA-256 digest in constant time. Roles come from directory groups, never from request bodies | Token compromise from an allowed network lets an attacker create directory entries; they still need SSO to sign in. Google Workspace has no native SCIM client, so its deactivation depends on the operator-managed bridge |
| API | Tampering with another tenant's rows | Tenant set per transaction, forced RLS on every table, AAD binds tenant, kind, id and version. The app role is created `NOSUPERUSER NOBYPASSRLS` and tables belong to a separate non-login owner, so the app role cannot alter policies | The Docker review asserts that the app role is not a superuser, lacks BYPASSRLS and owns no table, then runs SELECT, INSERT, UPDATE and DELETE probes as that role against a second tenant and expects zero affected rows. A database superuser can still alter policies; keep that credential with the operator |
| Trust Center requests | Spoofed requester or over-broad access | Public form never returns a link. Email and administrator-approved domain rules can preapprove; company name rules are manual only because a company name is self-asserted. Approval picks a 30 or 90 day term and the allowed statements. Revoking a rule stops its linked invites. A guest must record the NDA acknowledgement before any restricted view or download, and each view and download writes an event | An approved link forwarded by the recipient works until it expires or is revoked. The administrator verifies the mailbox through a separate channel |
| CRM lookup | Disclosure to or spoofing by the CRM | Off unless `TRUST_CRM_URL` is set. Only the request's email domain leaves the instance, over HTTPS, without redirects, with a 3 second timeout. Salesforce requires a `*.my.salesforce.com` origin. Any error returns Unavailable. The result is an advisory label and never approves a request by itself | A compromised CRM can mislabel a requester. The decision stays with the administrator |
| API | Elevation of privilege | Role resolved server-side on each request; editors cannot change audits, auditor requests, Trust Center or integrations; viewers cannot write; outside parties only see their own requests and approved statements | Mapping a broad IdP group to admin grants full access. Review mappings |
| Risk acceptance | Repudiation or approval of a different version | Only an administrator can accept. Acceptance needs an owner, treatment and review date, names the record revision the approver saw, and fails with 409 if the record changed. It stores the prior version in history and writes an event. A past review date shows Expired | Scores use illustrative calibration. Treat them as a ranking aid, not a loss estimate |
| Records | Information disclosure at rest | AES-256-GCM per record, objects sealed before upload, KMS or local KEK, blind indexes for lookups | A compromised api process can unwrap the DEK. Field lengths and record counts are visible |
| Evidence objects | Swap or rollback | AAD includes object id and key version; bucket versioning and private access checked every minute | An attacker with bucket write access can delete objects; backups and versioning recover them |
| Logs | Disclosure through logs | Fixed event names; fields pass a redacting logger with a deny list and credential pattern checks; error responses never echo input | Third party library logs are not redacted; keep debug logging off |
| Exports | Disclosure of the migration file | scrypt derived key from a separate passphrase, AES-256-GCM, admin only, rate limited | Weak passphrase or shared storage of file and passphrase |
| Invites | Link leak | 32 byte token shown once, stored as HMAC, expiry, revocation checked on every request | A forwarded link works until revoked or expired |
| Worker | Repudiation of control results | Results stored with time and check id; regressions open remediation items; record edits append events and history | Events are not tamper proof against the database owner |
| Public endpoints | Denial of service | Body limits, per route rate limits, WAF rate rule, health checks with automatic rollback | Large tenants make list queries slower; benchmark before growth |
| Terraform | Misconfiguration | No public database, private bucket, KMS everywhere, `/0` refused for ingress and egress, prevent destroy on data | Operator approval of every plan is the final control |

## Attack scenarios

Concrete attempts, and exactly what stops each one. File and function names are in this repository so you can check them yourself.

### 1. An attacker gets a copy of the database

They have a `pg_dump`, an RDS snapshot or the `pg` volume. What they see: tenant UUIDs, record kinds, record ids, key version numbers, timestamps, HMAC lookup values, HMAC search prefixes and base64 ciphertext. What they do not get is any record body, because `repository().put()` in `selfhost/db.mjs` seals the JSON with `seal()` before the `INSERT`, and the data keys in `tenant_keys.wrapped` are themselves sealed under the wrapping key, which is not in the database. With KMS, unwrapping needs `kms:Decrypt` with the exact encryption context `{tenant, version, purpose: "cisokit-data"}`, and the call is logged by AWS.

What still leaks is spelled out in [Search privacy](#search-privacy): counts, sizes, repetition. If they also have the `local` volume, everything is readable, which is why the backup guide says to store the two apart.

### 2. A bug drops the tenant filter from a query

Defense in depth here is two layers. First, every `tx()` call runs `set_config('app.tenant', $1, true)` and every table has a forced `tenant_scope` policy with both `USING` and `WITH CHECK`, so a query without `WHERE tenant=...` still returns only the current tenant's rows, and an insert for another tenant fails with SQLSTATE 42501. Second, even if a row from another tenant reached the API, `open()` would fail, because the AAD includes the tenant id.

`initialize()` refuses to start unless all three tables have row security enabled and forced, the `tenant_scope` policy has both predicates, no other permissive policy exists, and `requireRestrictedRole()` confirms the role is not a superuser, has no `BYPASSRLS` or `CREATEROLE`, and is not a member of `cisokit_owner`. A misconfigured `DATABASE_URL` fails closed.

### 3. Cross-site request forgery against a signed-in admin

A malicious page tries to POST to `/api/invite` with the admin's cookie. Two things stop it. The session cookie `sid` is `SameSite=Lax`, so browsers do not attach it to cross-site POSTs. And independently, the middleware in `createApi()` rejects any non-GET request whose `Origin` header is not exactly `PUBLIC_ORIGIN`, with 403, before any handler runs. GET routes do not change workspace records. A few write audit events (a guest download, for example) or start a sign-in flow, which gives a forged cross-site request nothing useful.

### 4. Cross-site scripting through record content or guides

React escapes record values by default. Bundled guides are rendered as text with links only to known guides (`selfhost/guides.test.mjs` asserts that `<script>`, `<img>` and `javascript:` links do not survive). web sets `Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'`, so injected inline script would not run even if escaping failed, and the app cannot be framed for clickjacking. The residual is `style-src 'unsafe-inline'`, which allows CSS injection but not script.

### 5. Spoofing the client address to dodge rate limits

An attacker sends `X-Forwarded-For: 1.2.3.4` with every attempt. web overwrites that header before proxying: it uses the TCP peer address, or with `TRUST_ALB=true` only the last entry, which the AWS load balancer appended. The API trusts exactly one proxy hop, so `req.ip` is whatever web decided. Rotating fake headers gets the attacker nothing.

The honest flip side, covered in [self-hosting](SELF_HOSTING.md#reverse-proxy-and-tls): in Compose, everyone shares one apparent address, so per-source limits act as instance-wide limits.

### 6. Guessing the operator passphrase

`POST /api/login` allows 8 requests per minute per address. Before the passphrase is even checked, `reserveLogin()` takes advisory lock `728162` and counts unexpired attempts in `transient`: 5 per source and 20 per instance in 15 minutes, then 429. Verification is scrypt with N=65536 and a 16 byte salt, compared with `timingSafeEqual`, and passphrases must be 24 to 512 characters. On AWS the WAF adds a separate per-address sign-in limit.

The residual risk is the other side of that lockout: anyone who can reach `/api/login` can burn the 20 instance-wide attempts and lock the operator out for 15 minutes. Named SSO accounts are not affected. Keep the operator for break glass and restrict who can reach the sign-in page.

### 7. Replaying an SSO callback or injecting a login

`/sso/start` creates a random flow id, stores the flow (state, nonce, PKCE verifier, provider, protocol, a five minute deadline) sealed in `transient`, and sets it in the short-lived `flow` cookie. `/sso/callback` reads the flow with `recall("flow", ..., true)`, which deletes the row in the same statement, so a callback can be used once. It also rejects a flow whose provider or protocol no longer matches the configuration. For OIDC, `openid-client` checks state, nonce and the PKCE S256 verifier. For SAML, `node-saml` runs with `validateInResponseTo: "always"`, a five minute request id lifetime and a five minute maximum assertion age, and requires the `RelayState` to equal the flow state. A captured callback, or one started in another browser, fails.

### 8. Brute-forcing or stealing the SCIM token

The SCIM handler rejects tokens in the query string with 400 (`access_token`, `token`, `bearer`, `authorization`), so they cannot end up in access logs by accident. `scimGate()` checks the source address against `SCIM_SOURCE_CIDRS` first and answers 403 without looking at the token. Then `reserveScim()` counts the request, including failed bearer checks, against 60 per source and 600 per tenant per minute, stored in Postgres so replicas share the count. Only then is `SHA-256(token)` compared to `SCIM_TOKEN_HASH` in constant time. Nothing in a SCIM request body can assign a role. Roles come only from group membership mapped through `SSO_GROUP_ROLES`.

### 9. A forwarded invite link

Invite links put the token in the URL fragment, `PUBLIC_ORIGIN/invite#<token>`. Browsers do not send fragments to servers, so the token does not appear in proxy logs or `Referer` headers. The SPA posts it to `/api/invite/accept` (10 per minute), which only accepts 64 hex characters. The server stores only `HMAC(token)`. Every later request re-resolves the invite with `inviteRole()`: missing, revoked, expired, or tied to a deactivated Trust Center rule all mean no access. Auditor invites last 1 to 90 days, Trust Center terms are 30 or 90 days. Guests must record the current NDA version before any restricted statement appears.

What this cannot stop: the recipient forwarding the link on purpose. Every view and download writes an event, so you can see it happened.

### 10. Swapping ciphertexts or rolling back evidence

Someone with database write access copies the ciphertext of one vendor record over another, or moves a record to another tenant. `open()` fails, because the AAD `[tenant, kind, id, version]` no longer matches. Objects use `[tenant, "objects", id, version]`, so swapping two object bodies in the bucket fails the same way. Every new upload gets a new random object id, so "replace this file with an older one" means restoring an older bucket version of the same id. Auditor downloads compare the bytes with the SHA-256 pinned on the request (`evidenceDigest`) and answer 409 on a mismatch. Staff downloads in Evidence Vault do not repeat that comparison, so bucket write access remains something to restrict and monitor.

### 11. Secrets leaking through logs

`log()` writes only events from a fixed list. Field names matching the deny list (password, token, key, cookie, session, email, tenant, body, header, query and many more) are replaced with `[redacted]`, and values that look like credentials, email addresses, JWTs, PEM blocks, SAML markup, URLs with credentials or long base64 strings are redacted too. Error responses never echo input. The `/api` error mapper returns fixed codes and messages. The residual is anything outside `log()`: library output, proxy logs, and whatever your log shipper adds.

### 12. A compromised dependency or container

The runtime image is `FROM scratch`: Node, the musl loader, two C++ runtime libraries, CA certificates and the app. No shell or package manager for a payload to use. Containers run as UID 1000 with a read-only root filesystem, every capability dropped, `no-new-privileges`, a process limit and a `noexec` tmpfs. Base images are pinned by digest and npm installs use `--ignore-scripts` from the lockfile. That narrows what a malicious package can do. It does not stop code running inside the api process from reading the key ring in memory or calling out on the `default` network. On AWS, egress is limited to the HTTPS destinations you allow.

### 13. The customer revokes key access from a running install

A former hosting party or an insider keeps a running API after the customer removes the KMS grant or disables the key. Before this change the processes kept their unwrapped data keys until restart. Now `uplift/customer-keys/verify.mjs` re-reads the tenant key row in use every 5 minutes in both the API and the worker, unwraps it with the configured wrapper and compares it with the cached key using `timingSafeEqual`. AccessDenied, Disabled, invalid state, NotFound, a missing or changed local key, or two failed checks in a row lock the process: `lockKeys()` in `keyring.mjs` zeroes every cached key buffer, every repository call and object read or write throws `KeyLocked` (HTTP 423), and the encryption guard refuses all AI with code `key-locked`. There is no plaintext or cached fallback, and the lock never clears without a restart that can unwrap again. An S3 AccessDenied or KMS error on evidence download locks file reads only (`evidence-key-locked`).

The window is up to 5 minutes plus one more interval when KMS calls time out instead of failing. Not covered: an attacker with live `kms:Decrypt` rights, or memory forensics on the host before the check runs. Rotation mistakes are covered by verify before retire and resumable progress. See [BYOK.md](BYOK.md).

## Residual risks

Risks this release accepts, in plain words. Put the ones that matter to you in your own risk register.

| Risk | Why it remains | What you can do |
| --- | --- | --- |
| Operator credential has no second factor | Break-glass design in this release | Restrict network access to the sign-in page, use named SSO accounts with IdP MFA for daily work |
| Operator lockout by an unauthenticated caller | The 20 per instance limit protects the passphrase at the cost of availability | Restrict who can reach the origin. Wait 15 minutes |
| A compromised api process sees everything | It must hold the data key to work | Patch promptly, keep egress narrow, prefer KMS so key use is logged |
| Key revocation takes effect within about 5 minutes, not instantly | Verification is periodic, and one transient failure is tolerated | Revoke the grant, then stop the services if you need an immediate cut off |
| Database metadata is visible | Lookups and search need deterministic HMACs | Treat database backups as confidential anyway |
| Events are not tamper-proof | The database owner can edit any row | Ship logs off the host. Keep the Postgres superuser credential with the operator only |
| Stolen session cookie works until expiry | Bearer cookie design | 30 minute idle and 12 hour absolute limits. Deactivate in the IdP, which is checked every request |
| No malware scanning of uploads | Not in this release | Scan at the source, or restrict who can upload |
| Shared rate limits in Compose | web does not trust forwarded headers without `TRUST_ALB` | Restrict at the proxy, or use the AWS module for larger teams |
| Third-party library logs are not redacted | Outside the app's logger | Keep debug logging off |

## Operator responsibilities

The software does its part. These are yours, and no code in this repository can do them for you:

1. **Keep the wrapping key and the data apart, and both recoverable.** Back up the `local` volume separately from `pg` and `objects`, or confirm KMS recovery access.
2. **Own the edge.** TLS, HSTS, network restrictions, minimal access logs without query strings or bodies, and, in Compose, source filtering for `/scim/`.
3. **Keep the database role restricted.** Never point `DATABASE_URL` at a superuser or a role with BYPASSRLS. Keep the owner and superuser credentials away from the app.
4. **Hold secrets in a secret manager.** `ADMIN_HASH`, `OIDC_CLIENT_SECRET`, `SCIM_TOKEN_HASH` and the integration tokens belong in protected configuration, never in a `.env` file, a Terraform variable or a chat.
5. **Review identity mappings.** Who is in the group mapped to `admin`, what `SSO_DEFAULT_ROLE` grants, and whether deactivation actually reaches CISOKit. Test with a pilot account after every change.
6. **Revoke outside access when the work ends.** Auditor invites, Trust Center rules and guest invites.
7. **Rotate on schedule and after exposure.** Data key yearly, SCIM token and IdP secret on your cadence, operator passphrase after any staff change. The [maintenance calendar](RUNBOOK.md#maintenance-calendar) lays it out.
8. **Patch.** Rebuild on new base image digests and dependency fixes through a reviewed change.
9. **Approve every Terraform plan.** The module refuses `/0` and public databases, but the plan review is the final control.
10. **Rehearse recovery.** A restore you have not run is a hope, not a control.

## Search privacy

A database reader can see how often indexed prefixes repeat, which records share them and approximate title lengths. The terms are HMACs under a tenant-specific search key derived separately from the contact index key. A staff member can infer owner names through matching. Keep request bodies out of proxy and application logs. The API rechecks access for each query and excludes auditors and guests.

The two keys are HKDF-SHA-256 derivations of the current data key with different labels (`directory-index` for contact lookups and session hashes, `record-search-v1` for search prefixes), so knowing one tells you nothing about the other. Search uses `POST /api/search` precisely so the query text stays out of URLs and access logs. Queries are capped at 100 characters and 60 per minute, at most 50 candidates are decrypted, and only titles and destinations come back.

## Out of scope for this release

Untrusted multi-tenant hosting in one instance, IdP initiated SAML, single logout, malware scanning of uploaded evidence and regulated data without a separate review.

Also outside this model: a malicious host administrator, physical attacks on the host, the security of your identity provider, CRM and cloud account, and denial of service beyond what the rate limits and WAF absorb.

## Sample workspace

The sample API serves an in-memory map created from public fixtures. It has no database adapter, object storage handles, account fields or identity role. Even a signed-in visitor receives only synthetic projections. Unknown resources return 404 and non-GET requests return 405 while enabled. The API rate limit bounds reads. Audit sampling uses a separate administrator endpoint. Disable the sample with SAMPLE_WORKSPACE=off before exposing a private installation.
