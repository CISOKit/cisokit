# CISOKit administrator guide

This is the handbook I wish I had the first week I ran a GRC program on a tool I hosted myself. It covers what the administrator actually does: getting the instance up, admitting people, wiring single sign-on, shaping the workspace, keeping evidence current, running the Trust Center and keeping a recoverable copy of everything.

Everything below was checked against the source in `selfhost/` and `src/selfhost/`. Where the code does something surprising, I call it out. For the full route-by-route permission table, read the companion [access matrix](ACCESS_MATRIX.md).

CISOKit Self-Hosted Edition is source-available software you can run on your own infrastructure, at no charge, under the PolyForm Shield License 1.0.0. You may use, copy, modify and share it for any non-competing purpose, including inside a for-profit business. It is a readiness and evidence workflow tool, not legal advice, an accredited audit or a formal certification.

## How the pieces fit

Five containers run in the local Compose stack (`docker-compose.yml`):

| Service | What it does | Why you care |
| --- | --- | --- |
| `init` | One-shot job that generates the tenant id, the local wrapping key and service passwords into named volumes | Losing the `local` volume makes every record unreadable. Back it up apart from the database |
| `postgres` | PostgreSQL 17 with row-level security on every table | The app connects as a restricted `app` role and refuses to start with a privileged one |
| `store` | Object storage for sealed evidence files | A database dump alone does not include evidence |
| `api` | Express API on port 3000, all authorization lives here | Every permission decision in this guide is made by this process |
| `worker` | Runs automated checks every 60 seconds, plus the optional Google Workspace directory pass about every 15 minutes | If System health shows a stale check time, the worker stopped |
| `web` | Serves the SPA, sets security headers, proxies `/api`, `/scim` and `/sso` to the API | Only bound to `127.0.0.1:${REVIEW_PORT:-8080}` locally |

One rule shapes everything else: **the server decides access, the SPA only hides what a role cannot use.** If a button is missing for an editor, that is a courtesy. The real refusal is a 403 from `selfhost/api.mjs` or `selfhost/interactivity.mjs`.

## Day-One Setup & First Login

### Before you start

Follow [the deployment guide](../DEPLOY_WITH_CLAUDE.md): preflight, configure, bootstrap. On Windows:

```powershell
./scripts/preflight.ps1
./scripts/configure.ps1 -Provider local
./scripts/bootstrap.ps1 -Target local
```

On macOS or Linux use `sh scripts/preflight.sh`, `source scripts/configure.sh` with the provider and protocol, then `sh scripts/bootstrap.sh local`.

`configure.ps1` accepts `-Provider local`, `okta`, `google_workspace` or `entra_id`, and `-Protocol oidc` or `saml`. If `ADMIN_HASH` is not already in the shell, it prompts (masked) for an operator passphrase of at least 24 characters and stores only a salted scrypt verifier in `ADMIN_HASH` for that shell. The verifier format is `s1:<32 hex salt>:<64 hex hash>`; anything else is rejected. Use your password manager to generate the passphrase. Never paste it into a command line, a ticket or a chat.

Two guardrails in the scripts are worth knowing up front. Both `configure.ps1` and `bootstrap.ps1` stop if a `STOP` file or a `.env` file exists in the tree. Settings come from the process environment only, and `.env.example` lists names with empty values on purpose.

Bootstrap builds the image, waits for health, checks that the running `api`, `worker` and `web` containers carry the same source digest label, then probes `/api/health`. When it prints `CISOKit healthy on loopback`, you are ready.

### The first sign-in

Open the exact origin in `PUBLIC_ORIGIN` (default `http://127.0.0.1:8080`). The sign-in page shows an **Operator passphrase** field, and once SSO is configured, a **Continue with** your provider link that starts `/sso/start`.

The operator passphrase signs you in as the local operator, which always resolves to the `admin` role. There is no admin account to create by email. Under the hood, `POST /api/login` checks the passphrase against the stored [operator recovery](EMAIL_SETUP.md#operator-recovery) verifier when present, otherwise `ADMIN_HASH`, then issues an `sid` cookie.

Gotcha: the API refuses any non-GET request whose `Origin` header does not equal `PUBLIC_ORIGIN` exactly. If you open the app on `localhost` while `PUBLIC_ORIGIN` says `127.0.0.1`, the sign-in POST gets a 403 and it looks like a wrong passphrase. Use the configured origin, character for character.

### Walk through Setup

Setup (`/setup`, admin only) covers company details, sign-in, directory sync, storage and keys, optional cloud checks, the starter program and staff access. The [Get started guide](guides/getting-started.md) walks each screen. A few things the server enforces that the screens only hint at:

- The company title is required and capped at 200 characters.
- The provider you pick must equal the server's `SSO_PROVIDER` (or `local` when unset). The SPA cannot switch providers; only server configuration can.
- If `checkConfig` reports any missing setting, Setup returns 409 and nothing is saved. The Setup page lists the missing names, never values.
- **Approvals per policy** is `1` or `2`. This is your separation-of-duties dial for policy approval (more in [Managing Controls](#managing-controls--evidence-retention--review-cadences)).
- The **starter program** adds Essentials controls with starter crosswalk links and draft policies with your company name filled in. Record ids are derived from a stable hash, so running Setup twice never duplicates starter content.
- The optional **practice audit** creates a synthetic evidence item (an attestation by default, or a small CSV), a mapping and an audit called "Starter audit (practice only)". It lives in a separate practice population, so generated records can never satisfy a real audit.

Finishing Setup runs every automated check once. From then on the worker repeats them every minute.

### A ten-minute sanity pass

Before you invite anyone, prove the basics:

1. Open a private window and load `/public`. You should see the public Trust Center and status, and the workspace should still require sign-in.
2. Save a synthetic record, reload its address, then `docker compose restart api` and check it survived.
3. Open System health and confirm the key provider (`Local file` or `AWS KMS`), key version and a recent check time.
4. Make your first encrypted export (see [Archives, Exports & Backups](#archives-exports--backups)). The `export-recent` check fails until you do, and it keeps failing after 30 days without one.

## Roles & People Management

### The five roles, exactly as the code defines them

The role list lives in `selfhost/sso-presets.mjs`: `admin`, `editor`, `viewer`, `auditor`, `guest`. Policy helpers in `selfhost/policy.mjs` group them:

- **Staff**: `admin`, `editor`, `viewer`. People inside your company, signing in through your identity provider (or the local operator).
- **Outside parties**: `auditor`, `guest`. They never sign in through SSO for their scoped access. They redeem a single invite link you create.

| Role | Shown in the app as | Plain-language summary |
| --- | --- | --- |
| `admin` | Administrator | Everything: setup, exports, invites, audit draws and packs, Trust Center publication and decisions, policy approval, exceptions, risk acceptance |
| `editor` | Editor | Create and edit every register except audits, auditor requests, Trust Center statements, Trust Center requests and integrations. Can respond to auditor requests and record control tests |
| `viewer` | Viewer | Read every register, search, acknowledge policies. No writes |
| `auditor` | Auditor | Only requests assigned to their address and audit, the sampled files and their own responses |
| `guest` | Trust Center reader | Public statements, plus the specific NDA statements an approved invite names, after accepting the confidentiality agreement |

A note on "member" and "owner": CISOKit has no `member` or `owner` role. If you are coming from a tool that has them, map "member" to `editor` or `viewer`. "Owner" in CISOKit is a **field** on controls, evidence, policies, vendors, risks, actions, assets and integrations. It drives the owner digest and the My open items queue, but grants no permission at all. An owner who is a viewer still cannot edit their own control.

### How a role is resolved on every request

This is the part people get wrong, so here is the exact order from `roleFor` in `selfhost/auth.mjs`, which runs on **every** API request for an SSO session, not just at sign-in:

1. If a SCIM-provisioned Users record exists for the email and is inactive, access is denied.
2. If there is no Users record and `SSO_JIT` is not `true`, access is denied. Without first sign-in provisioning, only directory-pushed people get in.
3. The highest mapped role wins. For provisioned people, the mapping uses their active directory groups pushed over SCIM, and the groups in the sign-in token are ignored. For JIT people, it uses the token's groups. Precedence follows the role list order: admin, then editor, viewer, auditor, guest.
4. With no mapped group, `SSO_DEFAULT_ROLE` applies: `none` denies, `viewer` gives viewer, anything else (including unset) gives `guest`.

`SSO_GROUP_ROLES` is a JSON object from provider group name to role, for example `{"grc-admins":"admin","grc-editors":"editor","security-readers":"viewer"}`. Names must match exactly. If the JSON is invalid or maps to an unknown role, the config check reports `SSO_GROUP_ROLES` as missing.

Why per-request? Because it means removing someone from a group, or deactivating them in the directory, takes effect on their next click. You do not need to hunt down sessions.

The local operator and invite holders are resolved differently. A session flagged `local` is always `admin`. An invite session re-reads the invite on every request and loses access the moment the invite is revoked, expires, or (for rule-bound guest invites) its trust rule is revoked.

### Admitting staff

Use a low-privilege test account and keep your operator session open in a separate browser profile. Confirm the default role and group mappings on Setup, run **Check identity settings** and **Test sign-in** (below), check that mapped, unmapped and wrong-domain accounts land where you expect, then deactivate the test account and retry both its open session and a fresh sign-in. The full list is in [Verify before admitting staff](SSO_SETUP.md#verify-before-admitting-staff).

### The People register and access reviews

People (`/people`) holds your roster. With SCIM, every pushed user lands here with `source: Directory`, their department as Team, and Status `Active` or `Left`. Editors and admins can also add people by hand.

Access reviews (`/access`) are where you prove people still need what they have. An admin can start a campaign from the Access page: the server creates one Pending entry per active person who has no open entry for the named system. When a reviewer sets a Decision to `Rejected`, the server automatically creates a Remediation action titled "Remove access for ..." owned by the reviewer and due in 7 days, and logs an "Access remediation" event. Bulk edits on access entries do the same.

### Auditors

Auditors get in only through an invite tied to one audit:

1. Create the audit in Audit Manager (`/audits`) with the auditor's email in **Auditor email**.
2. Create the invite. The API takes the email from the audit itself, so you cannot typo it into a different address. Lifetime is 1 to 90 days, default 30. A request that tries to pass a `role` is rejected outright.
3. The link `PUBLIC_ORIGIN/invite#<token>` is shown **once**. Only an HMAC of the token is stored. Send it through a channel you trust.

The auditor lands on `/auditor` and sees only requests whose Auditor email matches their invite and whose Audit matches the invited audit. Revoke the invite from Audit Manager when the engagement ends, then confirm their open session can no longer read anything.

Gotcha: the invite token is not single-use. Anyone holding the link can redeem it until it expires or is revoked, so treat it like a password and keep lifetimes short.

## Identity & SSO Configuration

### Pick provider and protocol

CISOKit ships presets for Okta, Google Workspace and Microsoft Entra ID, each over OIDC or SAML. Provider-specific steps live in [SSO setup](SSO_SETUP.md). Okta users can start at the [Okta pointer page](OKTA_SETUP.md), which links into the Okta section of that guide.

The settings each combination needs (from `requiredConfig` in `selfhost/sso-presets.mjs`):

| Always | `ADMIN_HASH` |
| --- | --- |
| Any SSO provider | `PUBLIC_ORIGIN` (HTTPS, origin only), `SSO_DOMAIN`, `SSO_PROVIDER`, `SSO_PROTOCOL` |
| SAML | `SAML_ISSUER`, `SAML_CERT`, `SAML_ENTRY_POINT` (HTTPS) |
| OIDC | `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, plus `OKTA_ISSUER` for Okta or `ENTRA_TENANT_ID` for Entra ID |
| SCIM provisioning (when `SSO_JIT` is not `true`) | `SCIM_TOKEN_HASH` (64 lowercase hex), `SCIM_SOURCE_CIDRS` |
| Optional admission | `SSO_GROUP_ROLES`, `SSO_GROUPS_CLAIM`, `SSO_DEFAULT_ROLE` (`none`, `guest`, `viewer`), `SSO_JIT` (`true` or `false`) |

Supply values through your protected process environment, then rerun `configure.ps1` with the same provider and protocol so the saved selection matches. Check with:

```powershell
node selfhost/config-check.mjs
```

It prints only the names that are missing or malformed and writes `.local-review/config-check.json`. It validates format and presence, not connectivity.

### What the server checks during sign-in

Useful when you are reading a refusal:

- Every SSO flow lives for five minutes, tracked by a `flow` cookie (`SameSite=None`, so a SAML POST back from the provider still carries it). The callback is always `PUBLIC_ORIGIN/sso/callback`, and SSO refuses to run unless `PUBLIC_ORIGIN` is HTTPS.
- OIDC uses PKCE (S256), state and nonce. The email must be verified and in `SSO_DOMAIN`. Google also needs `hd` to equal `SSO_DOMAIN`; Entra ID needs `tid` to equal `ENTRA_TENANT_ID`.
- SAML requires a signed response and a signed assertion, a matching `InResponseTo`, a five-minute assertion age, and audience and issuer `PUBLIC_ORIGIN/sso`.
- More than 200 groups, or an Entra ID groups overage, is refused with "Too many groups in the token".
- After success a guest goes to `/trust`, an auditor to `/auditor` and staff to `/`.

### Check and test without risking your session

On Setup, **Check identity settings** calls `POST /api/identity/check`. For OIDC it reports discovery status, the issuer and the count of signing keys. For SAML it reports the certificate expiry date and whether it is currently valid. Put that expiry date in your calendar.

**Test sign-in** opens `/sso/start?test=1` in a new tab. Only an admin (or the local operator) can start it. The provider round trip completes, then the result page shows the provider and protocol, the email, the groups received and the resolved role, and ends with "No session was created." Your operator session is untouched. A failed test redirects to `/help/identity?test=failed`.

### SCIM provisioning

The SCIM 2.0 base is `PUBLIC_ORIGIN/scim/v2` (shown on Setup to admins). It accepts `Users` and `Groups` plus the discovery documents `ServiceProviderConfig`, `Schemas` and `ResourceTypes`. Three gates run before any record changes:

1. The source address must fall inside `SCIM_SOURCE_CIDRS`, or the reply is 403.
2. Each source gets 60 requests per minute and the whole tenant 600, or the reply is 429. The first over-limit request writes a "SCIM rate limit" event.
3. `Authorization: Bearer <token>` must hash (SHA-256) to `SCIM_TOKEN_HASH`, or the reply is 401. A token in the query string gets a 400.

Deactivating a user over SCIM (`active=false` or DELETE) marks the person Left and purges their open SSO sessions in the same transaction. Google Workspace has no native SCIM, so you either rely on first sign-in provisioning (`configure.ps1` sets `SSO_JIT=true` for Google if you have not chosen) or operate your own bridge. See [Deactivation](SSO_SETUP.md#deactivation) for what each provider can and cannot revoke.

### Session lifetimes

All sessions share the same rules, from `remember` and `recall` in `selfhost/db.mjs`:

| Rule | Value |
| --- | --- |
| Cookie | `sid`, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` when `PUBLIC_ORIGIN` is HTTPS |
| Idle timeout | 30 minutes, refreshed on each authenticated request |
| Absolute cap | 12 hours from session start, regardless of activity |
| Storage | Server-side in the `transient` table, keyed by an HMAC of the token, sealed with the data key |
| Sign out | `POST /api/logout` deletes the server row and clears the cookie |

A data key rotation ends every session, so plan rotations for a quiet hour.

### Break-glass: the local operator

The operator passphrase provides emergency access alongside SSO unless you set `LOCAL_PASSWORD_LOGIN=off`. `ADMIN_HASH` is required for every provider, and SSO can never produce a local operator session. That is deliberate: if your identity provider is down, misconfigured or compromised, you still have one way in that does not depend on it.

Lockout protection on `POST /api/login`: 8 attempts per minute per client at the HTTP layer, and a database-backed counter that allows 5 failed attempts per source and 20 across the instance in a 15-minute window. A successful sign-in clears that source's counter. If you see "Too many attempts. Wait 15 minutes and try again.", that is the counter, and waiting really is the fix.

After an email reset the database verifier takes precedence. Follow [operator recovery](EMAIL_SETUP.md#operator-recovery) to clear the override before relying on a replacement environment verifier.

To replace a lost or exposed operator passphrase without a database override:

```powershell
Remove-Item Env:ADMIN_HASH
./scripts/configure.ps1 -Provider okta -Protocol oidc   # same provider and protocol as Setup shows
./scripts/bootstrap.ps1 -Target local
```

Use your real provider and protocol. Then sign in once with the new passphrase from the configured origin and update the record in your password manager. The old passphrase stops working when the API restarts with the new verifier. Treat this as a change that needs approval, as the [incident checklist](RUNBOOK.md#incident-checklist) says.

Keep the operator passphrase somewhere two people can reach under your break-glass procedure, and test it quarterly. A break-glass account nobody has used in a year is a guess, not a control.

## Customizing the Workspace & Overview Dashboard

The Overview is the landing page for staff. Each person can choose which widgets they see with **Customize** (also reachable from the command palette, which lands on `/overview#customize`).

![Overview Customize panel with widget toggles and reset](screenshots/dashboard-customizer.png)

The widget catalog, from `src/components/overview/widgets.tsx`:

| Widget | What it answers |
| --- | --- |
| Key measures | Headline counts for controls, evidence, actions and risks |
| Framework readiness | SOC 2, NIST CSF, ISO 27001 and PCI DSS side by side, with the crosswalk preview |
| Fix these first | The most urgent controls, evidence and actions, each linked to its record |
| Needs attention | Queues waiting for a review, an approval or a response |
| Since your last visit | What changed in this browser since you last opened the Overview |
| Workspace setup | Setup steps that remain, shown to administrators only |
| Evidence freshness | Evidence files that are fresh, due soon or stale |
| Requirement coverage | Requirements that are covered, partial or a gap |
| Automated checks | The latest automated check run and what it found |
| Next steps | Common tasks to move the program forward |

How the layout is saved: staff layouts go to `PUT /api/preferences/overview-layout` and are stored per person in the tenant store, so they follow you to another browser. A copy is also kept in the browser. If the account save fails, the panel says so and keeps the browser copy. The server accepts only `{version: 1, widgets: [{id, visible}]}` under 4 KB with at most 64 widgets, so a broken client cannot stuff arbitrary data into preferences. **Reset defaults** restores every widget in the default order.

Widgets adapt to the role. A list the role cannot read is left out, so its measures hide instead of showing a misleading zero.

Other ways to shape daily work:

- **My open items** (`/my-items`) gathers each person's failed tests, stale evidence, open actions, auditor requests and pending access decisions in one queue. With no saved view or URL filter, it matches your email and an unambiguous name linked to it in People. Choose **All team items** for the full queue. This is also the fallback when no assignment matches.
- **Search** (Ctrl+K or Command+K) covers staff records and guides. Auditors search only their assigned requests. Guests see guides only. Queries are capped at 100 characters and 60 searches per minute.
- **Bulk edit** on Controls, Remediation, Access reviews and Evidence Mapping changes `Owner`, `Cadence days`, `Status`, `Decision` or `Due date` on up to 200 records at once. All records are locked first, so one missing id changes nothing.
- `PUBLIC_GUIDES=false` hides signed-out guide links and guide search. `SAMPLE_WORKSPACE=off` on both web and api removes the synthetic sample tour.

## Managing Controls & Evidence Retention & Review Cadences

### Controls and cadence

Every control has a **Cadence days** value: a whole number from 1 to 9999 as far as the form validation goes. Here is the gotcha: the freshness math in `selfhost/coverage.mjs` only honors 1 to 3660 days. Anything outside that range, or blank, silently falls back to 365 days. If you want "every five years", enter 1825, not 9000.

Control tests come from two places:

- **Automated checks** run by the worker every minute against bound controls, recording results in control test history and raising drift once per change.
- **Manual tests** recorded from the control playbook (`POST /api/controls/:id/test`). The result must be `Passed` or `Failed`, a note is required (up to 2,000 characters), and you can link an evidence item. The control's Test result and Last tested update in the same transaction and the previous version goes to history.

Each control also has a shared playbook checklist (up to 64 steps) whose ticks are stored in the tenant store, so the whole team sees the same progress.

### Evidence freshness, the retention model you actually get

CISOKit does not auto-delete evidence. "Retention" here means two things: every version stays, and every file has a freshness clock.

- **Versions**: uploading a new file or changing a written attestation creates a new sealed object, and the previous record goes to history. Evidence Vault shows the version list. An auditor pack pins the exact version digest that was sampled.
- **Freshness clock**: a file's clock starts at its upload time. Its interval is the shortest cadence among the controls it is linked to, directly or through Evidence Mapping, or 365 days if none. It is **Fresh** until 75 percent of the interval, **Due soon** until the interval ends, then **Stale**. A record with no file or attestation is **Missing**.

Worked example: a quarterly access review control with Cadence days 90. Upload on January 1 and the file goes Due soon around day 68 (mid-March) and Stale after day 90. Link that same file to an annual control too, and the 90-day clock still wins, because the shortest cadence applies.

Written attestations are a real evidence form, but only when the author explicitly picks it. A description alone is never sealed, because descriptions can contain private notes. Uploads take precedence over attestations.

Uploads travel as base64 inside a JSON request capped at 6 MB, so the practical file size is roughly 4.5 MB. Larger artifacts belong in a system of record, with a short attestation or export linked here.

### Exceptions

When a control cannot pass and you have accepted that for a while, record an exception (admin only, `POST /api/data/exceptions`). It needs an existing control, a reason (up to 2,000 characters), a future expiry date and a State of `Requested` or `Approved`. Approved exceptions record you as the approver. Coverage treats them as partial, not as passing. Put the expiry date on your calendar, because nothing renews it for you.

### Policies and separation of duties

Policies move from Draft to In review to Approved. The server enforces the rules, not the UI:

- Only an admin can set Approved, only from In review (or re-save an Approved policy), and only when the text and title are unchanged from the reviewed version.
- An identity provider user cannot approve a version they wrote. The local operator is the single break-glass account and may approve alone when Approvals per policy is 1.
- With Approvals per policy set to 2, two different people must approve, and the author's own approval does not count.
- Any change to the text or title bumps the version and clears earlier approvals.

Staff (including viewers) acknowledge the current approved version with `POST /api/acknowledge`. Acknowledgements are recorded once per person and version. Outside parties cannot acknowledge.

### Vendors and risks

- Vendor review dates default from tier when no Review date is set: Critical 180 days, High and Medium 365, Low 730, counted from the last completed review. Only an admin can mark a vendor as a public subprocessor or rename one that is public, because that name appears on the public status page.
- Risks carry a revision id. If two people edit the same risk, the second save gets a "This risk changed while you were editing it" conflict instead of silently overwriting. Risk acceptance (`POST /api/risks/:id/accept`) is admin only and must quote the current revision.

## Public Trust Center & Guest Agreements & Access Logs & Owner Digest

### What is public, and what is not

The Trust Center has three tabs for admins: **Settings** (statements), **Requests** and **Public preview**. Each statement has an Audience:

- **Public** statements appear on `/public` and in `GET /api/public` for anyone. If a public statement is linked to a control, the public view can show that control's latest test result.
- **NDA approved** statements are visible only to a guest whose approved invite names that statement, after they accept the confidentiality agreement. **Readers** decides who is eligible: a **Named reader** (the statement's Approved email) or **Every approved reader**.

The public status endpoint (`GET /api/public/status`) shows component health only: Application, Control monitoring, Evidence storage and Evidence monitoring, plus published counts and the names of vendors marked as public subprocessors. Storage and monitoring read Unknown when the last snapshot is older than five minutes. It never exposes check details.

### The request and approval flow

1. A visitor submits the form on `/public`. The server accepts an email, company name and optional reason (5 requests per minute per client) and stores a Pending request.
2. **Trust rules** (Requests tab) can triage requests by `email`, `domain` or `company`, in `manual` or `auto` mode. Auto marks a matching request **Preapproved**. It does not grant anything by itself; an admin still approves. A company name is self-asserted, so the server refuses an auto rule of type company.
3. An admin approves (`POST /api/trust-requests/:id/approve`) and must name every document the guest may open (there is no default scope) and pick a lifetime of 30 or 90 days. The approval creates a guest invite and returns the link once. Deliver it to the verified mailbox through a separate channel; the requester never sees it from the form.
4. Decline uses `decline` (`deny` is accepted as an alias). If two admins click at once, the second gets "Another administrator already reviewed this request."
5. Revoking access, either on the request or on the invite, marks the invite revoked and the request Revoked. Revoking a rule also revokes every invite issued under it and withdraws its pending requests.

Optional CRM enrichment (`TRUST_CRM_PROVIDER` of `salesforce` or `webhook`) adds an advisory label such as Customer or Qualified prospect. Only the requester's email domain leaves the instance, and a CRM label is never proof of mailbox ownership. See the [Trust Center guide](guides/trust-center.md).

### The guest confidentiality agreement

Before a guest can read NDA statements, the SPA shows the agreement from `selfhost/guest-agreement.mjs` (currently **version 2**). The agreement is between the reader and your organization; CISOKit, the software provider, is not a party. When the guest accepts, the server records the version, a SHA-256 of the exact text shown (with your company name filled in), the document scope, the time and the invite, then issues a fresh session marked with that version.

If you ever change the wording, the version must be bumped in code, which forces every guest to accept again. Earlier acceptances stay tied to the exact text they saw. That is what makes the record useful if someone later disputes what they agreed to.

### The access log

The Requests tab includes a Trust Center access log built from events of kind `trust`, `trust-requests`, `trust-rules` and `invites`. It shows who did what, to which record and when, with these labels:

| Event action | Log label |
| --- | --- |
| `view` | Viewed statement |
| `download` | Downloaded statement |
| `acknowledge` | Accepted NDA |
| `approve` | Approved request |
| `decline` | Denied request |
| `revoke` | Revoked access |

Count chips filter by action, the When column sorts, and the shown rows export as CSV. Note that a "view" is recorded each time a guest's list loads an NDA statement, so a guest who reloads three times shows three views. Read the counts as activity, not as unique readers.

### The weekly owner digest

On **My open items**, the Weekly Owner Digest groups open work by Owner: controls to test, evidence to refresh, remediation actions, auditor requests and access decisions. Pick one owner or all, then **Download CSV** or open a printable summary.

![Trust Center access log and the Weekly Owner Digest](screenshots/trust-center-owner-digest.png)

CISOKit does not send email. The digest is an export you share yourself, so there is no mail relay to configure. A Monday ritual that works: download the CSV, drop each owner's section into your team channel or ticket queue, and review the "Unassigned" bucket yourself, because unowned work is where audits go sideways.

## Archives, Exports & Backups

### The encrypted export (CSK1)

Admins create an encrypted migration file from System health or Hosting and support (`POST /api/export`, 3 per minute). You download `cisokit.cskx`. The details live in [the CSK1 format](ARCHIVE_FORMAT.md); the short version:

- The file holds company settings, every register, history, exceptions, trust rules, observations, acknowledgements, control tests, audit samples, events and evidence files.
- Invites, sessions, directory tokens and keys are left out on purpose. Invite links only work on the instance that issued them.
- It is sealed with AES-256-GCM under a key derived from your passphrase with scrypt (N=65536). A per-file manifest of SHA-256 digests is checked on restore, and the restore prints `Attachment manifest verified`.
- The size limit is 32 MB. Larger instances rely on database and object backups.

### Passphrase hygiene

The export passphrase is the only thing between that file and your entire GRC program. Treat it accordingly:

- Generate it in your password manager: at least 24 characters (the server rejects shorter ones), and never the operator passphrase.
- Store the file and the passphrase in different places with different access. A shared drive folder with the passphrase in a README next to it is the classic mistake.
- Never type it into a shell argument, a ticket or a chat. The restore script reads it at a masked prompt.
- Rotate it per export if you can, and record which passphrase goes with which export in your vault, not in the file name.
- Test that a wrong passphrase fails during every drill. If it ever succeeds, stop and investigate.

### Backups and the restore drill

The export is portable, but it is not your only backup. Protect the `pg` volume (or RDS), the `objects` volume (or S3) and the `local` volume holding the wrapping key, each separately. A database copy without its wrapping key cannot be read, and a database dump omits evidence objects. The full matrix and targets are in [backup and disaster recovery](BACKUP_AND_DR.md).

Rehearse the [restore drill](BACKUP_AND_DR.md#restore-drill) monthly and after schema changes, always into an isolated project:

```powershell
$env:REVIEW_PORT=18190; docker compose -p cisokit-drill up -d --wait
./scripts/restore-local.ps1 -Archive .local-review/review.cskx
docker compose -p cisokit-drill down -v
```

The restore refuses a destination that already has records, re-seals everything with the destination's own data key and rebuilds search and contact indexes. It never imports the source key. Compare counts per register, open two evidence files and check that the public Trust Center shows the same statements.

Key rotation, rewrap and crypto-shredding are offline operator actions through `selfhost/key-maintenance.mjs`, described in the [runbook](RUNBOOK.md#key-maintenance). They are not available in the web app, by design.

## Day-Two Troubleshooting

Start with these four commands. They are safe, print no secrets and answer most questions.

```powershell
docker compose ps                                   # every service healthy, init completed
docker compose logs --tail 100 api worker           # JSON lines: event name, time, redacted fields
Invoke-RestMethod http://127.0.0.1:8080/api/health  # {"ok":true} means web, api and database answer
node selfhost/config-check.mjs                      # names of missing or invalid settings only
```

On macOS or Linux, swap the third line for `curl -s http://127.0.0.1:8080/api/health`. Use your `REVIEW_PORT` if you changed it.

Log lines carry only allowlisted event names: `ready`, `collection`, `rejected`, `failed`, `write`, `login`, `denied`, `export`, `invite`, `rotation` and `shred`. Anything else prints as `unknown`. Fields that look like tokens, emails, assertions or file contents are redacted before they are written. So when a log line says `denied`, it will not tell you who. Pair the UTC time with the event register in the app.

Two more probes I use constantly:

```bash
# The origin check: a POST without the configured Origin must be refused with 403.
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://127.0.0.1:8080/api/logout

# What an anonymous visitor sees: role null, provider and protocol, never secrets.
curl -s http://127.0.0.1:8080/api/config
```

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| Sign-in POST returns 403 with the right passphrase | Browser origin differs from `PUBLIC_ORIGIN` | Open the exact configured origin |
| "Too many attempts. Wait 15 minutes" | Login counter: 5 per source or 20 per instance in 15 minutes | Wait, then sign in once from the configured origin |
| Everyone lands as a Trust Center reader | Group names in `SSO_GROUP_ROLES` do not match, or SCIM groups were not pushed | Run Test sign-in and compare "Groups received" with the mapping on Setup |
| A provisioned person keeps the wrong role | SCIM groups override token groups | Fix membership in the directory and let SCIM push it |
| SSO refused, or "Too many groups in the token" | Domain, tenant, callback, clock or group count | See [SSO troubleshooting](SSO_SETUP.md#troubleshooting) |
| Setup returns 409 | A required setting is missing or malformed | `node selfhost/config-check.mjs`, fix the named setting, restart api |
| SCIM 401, 403 or 429 | Token digest, source network, or the one-minute limit | 401 token, 403 `SCIM_SOURCE_CIDRS`, 429 wait a minute |
| System health check time is old | Worker stopped | `docker compose restart worker`, then watch for two new check times |
| An auditor sees nothing | Invite is for a different audit, or the request's Auditor email differs | Compare the request's Audit and Auditor email with the invite |
| A guest sees no NDA statements | Agreement not accepted, statement not named in the approval, or invite expired | Check the access log for "Accepted NDA" and the approval's document list |
| Audit draw fails with "unverified-evidence" | A sampled attachment no longer matches its pinned digest | Open the linked evidence item, check the attachment, then redraw |
| Audit pack returns 413 | Pack exceeds 32 MB | Narrow the audit's sample or move large files to a system of record |
| Save fails with "The record changed. Reload before trying again." | Someone else saved first | Reload and reapply your change; nothing was lost |
| API will not start: "Database migration required" or "Unsafe database role" | Row security missing, or the app role can bypass it | See [the access matrix](ACCESS_MATRIX.md#tenant-isolation--postgresql-row-level-security) before touching the database |

If your shell restarted, nothing is wrong with the instance. Reload your protected settings and follow [Recover after a shell restart](SSO_SETUP.md#recover-after-a-shell-restart). Never recreate keys or volumes to fix an availability problem; the [runbook](RUNBOOK.md) has the rollback table.

## Where to go next

- [Access matrix](ACCESS_MATRIX.md): every route, role and isolation rule in one place.
- [Hardening checklist](HARDENING.md): network, headers, secrets and sign-in traffic sizing.
- [Threat model](THREAT_MODEL.md) and [architecture](ARCHITECTURE.md): why the boundaries sit where they do.
- [Runbook](RUNBOOK.md): rollback, incident checklist and key maintenance.

## Logs and Troubleshooting

Administrators can review recent activity and errors and download a diagnostics bundle from Logs and Troubleshooting. The encrypted admin log retains approximately 5000 entries, plus up to 100 anonymous aggregates. Actor email addresses may remain in the admin log until retention removes them, including after a person is removed. The bundle omits actor addresses and redacts secrets for sharing. Process crashes are recorded to stdout, but an asynchronous database write may not finish before exit. Existing Compose installations may need their database owner to apply migration 003 for the recent log index.
