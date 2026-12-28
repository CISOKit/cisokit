# Self-hosting CISOKit

[Set up outbound email](EMAIL_SETUP.md) for optional notifications and local operator recovery. Email is off by default.

This is the deployment and configuration handbook for CISOKit Self-Hosted: what you need, how to stand it up on a workstation or a VPS, how to put TLS in front of it, every setting it reads, and how big a box to give it. For a quick look, run `docker compose up` from the repository root and open the [sample workspace](http://127.0.0.1:8080/sample). To save changes, stop the tour with Ctrl+C and follow [the three setup steps](../DEPLOY_WITH_CLAUDE.md#set-up-your-own-workspace). If you are about to put real staff on it, read this whole page once. Most of the gotchas below cost someone an afternoon.

For a guided overview, watch the [2:32 walkthrough video](https://cisokit.com/#why-we-did-it) or follow the online [how-to guides](https://cisokit.com/how-to). See [cisokit.com](https://cisokit.com) for more info.

CISOKit Self-Hosted Edition is source-available and free to self-host under the PolyForm Shield License 1.0.0. You may use, copy, modify and share it for any non-competing purpose, including inside a for-profit business. The [LICENSE](../LICENSE) file is the authority.

How it is shaped, in one paragraph: Docker Compose runs a one-off `init` job, PostgreSQL 17, a SeaweedFS object store, and three Node services (`web`, `api`, `worker`) from one `scratch` image. Only `web` publishes a port, on `127.0.0.1`. The [architecture](ARCHITECTURE.md) page has the diagrams.

## Requirements

- Windows 11, macOS or Linux with Docker Engine 24 or later and Compose v2 (Docker Desktop with Linux containers on Windows and macOS). Windows uses the PowerShell scripts; macOS and Linux use the `.sh` equivalents listed in [the deployment guide](../DEPLOY_WITH_CLAUDE.md#macos-and-linux).
- Node 24 and npm for checks and the E2E. Terraform 1.9 or later for the AWS module.
- 4 GB of free memory for the stack. Registry access for the first build.
- On macOS and Linux, clone the repository on that machine. A tree copied from a Windows checkout can carry Windows line endings that break the `.sh` scripts. [The deployment guide](../DEPLOY_WITH_CLAUDE.md#macos-and-linux) shows how to check and repair this.

Two requirements surprise people on a server:

- **Preflight wants Terraform and Git even for a Compose-only install.** `scripts/preflight.sh` and `preflight.ps1` check for `node`, `npm`, `git`, `docker` and `terraform`, then check formatting and validate the AWS module. Initialization may download providers. Install Terraform rather than skipping preflight. It changes nothing in any account.
- **Preflight refuses a checkout with a Git remote.** The review workflow expects an isolated tree. Use a release archive without `.git` or a separate deployment copy without remotes.

See [Sizing](#sizing) for memory, CPU and disk guidance beyond the minimum.

## Check the local stack

After bootstrap, run `docker compose ps` in the configured shell. If the sign-in page is unavailable, check the web and API health first. If you opened a new shell, reload the protected settings and follow [the restart instructions](SSO_SETUP.md#recover-after-a-shell-restart). Keep the named volumes intact while troubleshooting.

Before your first upgrade, rehearse the [restore drill](BACKUP_AND_DR.md#restore-drill) in isolation. Compare record counts and open a sample attachment. A database dump alone omits evidence objects and local key material.

A healthy stack looks like this: `init` exited 0, and `postgres`, `store`, `api`, `worker` and `web` all show `healthy`. Then:

```powershell
curl.exe -s http://127.0.0.1:8080/api/health     # {"ok":true}
docker compose logs --since 10m api worker       # JSON lines, look for "ready" and "collection"
```

The [runbook](RUNBOOK.md#health-checks) explains each health signal and what to do when one fails.

## Install

Follow [the deployment guide](../DEPLOY_WITH_CLAUDE.md): preflight, configure, bootstrap. The first start generates a tenant id, a local wrapping key and service passwords into named volumes (`local`, `database`, `storage`). Keep those volumes. Losing `local` makes every record unreadable.

There is no admin account to create by email. The operator signs in with the passphrase chosen in `configure.ps1`. Staff sign in with your identity provider once it is set up.

Choose the provider with its directory sync in mind. Okta and Microsoft Entra ID push people over SCIM natively. Google Workspace does not, and CISOKit does not ship a bridge, so you either rely on first sign-in provisioning or operate your own SCIM bridge. See [Provider parity](SSO_SETUP.md#provider-parity) before Setup step 3 (directory).

What lives in each Compose volume (the project name is `cisokit-review`, so Docker shows them as `cisokit-review_local` and so on):

| Volume | Contents | Who mounts it |
| --- | --- | --- |
| `local` | `tenant` (UUID), `key` (32 byte wrapping key as hex), `db` (app role password), `storage` (object store secret) | init (writes once), api and worker read-only |
| `database` | `root` and `db` passwords for Postgres | init, postgres read-only |
| `storage` | `config.json` with the object store identity | init, store read-only |
| `objects` | Sealed evidence objects | store (init also mounts it but writes nothing there) |
| `pg` | PostgreSQL data directory | postgres |

`init` writes each file only if it does not exist yet (`flag: "wx"`), so rerunning bootstrap never replaces a key. That is also why deleting a volume to "reset" one setting is dangerous: init will happily create a new key next to a database encrypted under the old one.

### Docker Compose on a VPS

The same Compose file runs on a Linux VPS. The difference is that people reach it over the internet or a VPN, so you add a TLS proxy on the host and set `PUBLIC_ORIGIN` to the HTTPS address.

1. Provision a Linux host with Docker Engine 24 or later, the Compose plugin, Node 24, Git and Terraform 1.9 or later. Open only 443 (and 80 if your certificate tool needs it) to the networks that should reach CISOKit.
2. Clone on the host itself, not from a Windows copy, then from the repository root:

   ```sh
   sh scripts/preflight.sh
   ```

3. Load your protected settings into the shell from your secret manager, including `PUBLIC_ORIGIN=https://grc.example.com` (no trailing slash, no port). If you do not have an `ADMIN_HASH` yet, make one without the passphrase touching your history:

   ```sh
   printf 'Operator passphrase (24+ characters): '; IFS= read -rs p; echo
   ADMIN_HASH=$(printf '%s' "$p" | node --input-type=module -e "import {encode} from './selfhost/operator.mjs'; import fs from 'node:fs'; process.stdout.write(await encode(fs.readFileSync(0,'utf8')))")
   export ADMIN_HASH; unset p
   ```

   Store the resulting verifier in your secret manager. It is a salted scrypt hash, not the passphrase.

4. Choose the provider and start:

   ```sh
   source scripts/configure.sh okta oidc      # or local, google_workspace, entra_id; saml instead of oidc
   sh scripts/bootstrap.sh local
   ```

5. Put the TLS proxy in front ([next section](#reverse-proxy-and-tls)) and open `https://grc.example.com` from a private browser window.
6. Settings live only in the shell environment. After a reboot or a new SSH session, reload them and rerun bootstrap. The Node services use `restart: on-failure`, and postgres and store have no restart policy, so do not count on the stack coming back by itself after a host reboot. Plan a start procedure that loads the secrets and runs bootstrap (a systemd unit that reads from your secret manager is the usual answer).

### Reverse proxy and TLS

Compose binds web to `127.0.0.1:${REVIEW_PORT:-8080}`, so your proxy runs on the same host and forwards to that address. What CISOKit needs from the proxy:

| Requirement | Why |
| --- | --- |
| TLS, and `PUBLIC_ORIGIN` set to the exact `https://` origin users type | Cookies get the `Secure` flag only when `PUBLIC_ORIGIN` starts with `https:`. SSO needs it: the five minute sign-in `flow` cookie is `SameSite=None`, which browsers only accept over HTTPS |
| Pass the browser's `Origin` header through unchanged | Every non-GET request must carry `Origin` exactly equal to `PUBLIC_ORIGIN`, or the API answers 403 |
| Allow request bodies of at least 6 MB | The API accepts 6 MB JSON bodies. Evidence files arrive base64 encoded inside that JSON, so the practical file size is about 4.5 MB. nginx defaults to 1 MB and will answer 413 first |
| Do not strip `Set-Cookie` or rewrite paths | Sessions use the `sid` cookie on path `/`. `/api`, `/sso` and `/scim` must reach web unchanged |
| Keep query strings, cookies and bodies out of access logs | The OIDC callback carries the authorization code and state in its query string. Log the path, not the full URI |
| Add `Strict-Transport-Security` at the proxy | web sets CSP, `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`, but not HSTS. Turn HSTS on after you have tested certificate renewal |

A minimal nginx example (adjust paths to your certificate tool):

```nginx
log_format cisokit '$time_iso8601 $remote_addr $request_method $uri $status $body_bytes_sent';

server {
    listen 80;
    server_name grc.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name grc.example.com;

    ssl_certificate     /etc/letsencrypt/live/grc.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/grc.example.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    add_header Strict-Transport-Security "max-age=31536000" always;
    access_log /var/log/nginx/cisokit.access.log cisokit;
    client_max_body_size 8m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_read_timeout 120s;
    }
}
```

Check it from outside: `curl -sI https://grc.example.com/` should show the CSP, `Referrer-Policy` and your HSTS header, and `curl -s https://grc.example.com/api/health` should return `{"ok":true}`.

**The big gotcha: client addresses.** web ignores any incoming `X-Forwarded-For` and uses the TCP peer address, unless `TRUST_ALB=true`. Compose does not pass `TRUST_ALB` to web (it is meant for the AWS task behind an append-mode load balancer only). So in Compose, every request reaches web from the same local address, typically the gateway of the Compose default network, whether or not you use a proxy. Three consequences:

- **IP rate limits are shared by everyone.** The general limit of 300 API requests per minute, the 60 per minute search limit and the operator lockout (5 failed passphrases per source in 15 minutes) all count your whole team as one client. For a small team that is fine. If people see 429 responses during busy periods, this is why. The AWS module keeps client addresses through the load balancer and does not have this problem.
- **`SCIM_SOURCE_CIDRS` cannot tell your IdP from anyone else.** The SCIM gate sees the same local address for every caller. Enforce the IdP's egress networks at the proxy instead (for nginx, an `allow` list followed by `deny all;` in a `location /scim/` block), and set `SCIM_SOURCE_CIDRS` to the single address the API actually sees, which you can confirm with a test push. Find the gateway with `docker network inspect cisokit-review_default --format '{{(index .IPAM.Config 0).Gateway}}'`.
- **Your proxy log is the only record of real client addresses.** Keep it, with the minimal format above.

## First run

Setup covers company details, sign-in, directory sync, storage and keys, optional cloud checks, the starter program and staff access. The [Get started guide](guides/getting-started.md) explains each one. The starter program adds Essentials controls (plus a check control for each AWS, GitHub or Okta inventory integration you configured) and draft policies. Finishing Setup runs every automated check once. After that the worker repeats them every minute.

## Configuration reference

For the local generator, run `./cisokit-setup --target docker-local --non-interactive --out "$HOME/cisokit-local.env"` (use `./cisokit-setup.ps1` on Windows). Store the password from the adjacent .admin-password file in a password manager, then delete that password file. Start with `docker compose --env-file "$HOME/cisokit-local.env" up` and open the printed Setup address. This path disables the sample.

For the preflight, configure and bootstrap workflow, all settings come from the process environment. `.env.example` lists the names with empty values; do not create a `.env` file in this tree.

Why no `.env`: Compose would read it automatically, which puts secrets in a file next to the source and makes the source digest check meaningless. Preflight, configure and bootstrap all refuse to run if `.env` exists. Load values from your secret manager into the shell instead, and rerun `node selfhost/config-check.mjs` after any change. It prints missing or invalid names only.

| Name | Default | Purpose |
| --- | --- | --- |
| `ADMIN_HASH` | none | Salted scrypt verifier for the operator passphrase, made by `configure.ps1` |
| `PUBLIC_ORIGIN` | `http://127.0.0.1:8080` | Exact origin users open. Must be HTTPS for SSO |
| `REVIEW_PORT` | `8080` | Loopback port for web in Compose |
| `MANAGED_HOSTING_URL` | unset | HTTPS start page for CISOKit Cloud. Without it hosting links stay on `/hosting` |
| `GOOGLE_DIRECTORY_TOKEN` | unset | Optional worker-only Workspace directory check. See [Deactivation](SSO_SETUP.md#deactivation). |
| `SSO_*`, `OKTA_ISSUER`, `ENTRA_TENANT_ID`, `OIDC_*`, `SAML_*`, `SCIM_SOURCE_CIDRS`, `SCIM_TOKEN_HASH` | unset | Sign-in and directory sync, see [SSO setup](SSO_SETUP.md) |
| `DATABASE_URL` | Compose database | Postgres URL for AWS or another server. Use an app role without BYPASSRLS |
| `TENANT_ID` | generated | Fixed tenant UUID when not using the local volume |
| `KMS_KEY_ID` | unset | KMS key ARN. When set, data keys are wrapped by KMS instead of the local key |
| `EVIDENCE_BUCKET` | local store | S3 bucket for evidence. Enables the bucket encryption, versioning and public access checks |
| `AWS_REGION` | unset | Region for KMS and S3 |
| `TRUST_CRM_PROVIDER`, `TRUST_CRM_URL`, `TRUST_CRM_TOKEN`, `TRUST_QUALIFIED_STAGE` | unset | Optional Trust Center CRM label. `salesforce` or `webhook`. Only the requester's email domain is sent. See [Trust Center](guides/trust-center.md) |
| `GITHUB_ORG`, `GITHUB_REPOS`, `GITHUB_TOKEN` | unset | Optional read-only code hosting checks |
| `OKTA_CHECKS_TOKEN`, `IDP_MAX_ADMINS` | unset, 5 | Optional read-only Okta inventory checks, separate from sign-in. See [Okta directory checks](SSO_SETUP.md#optional-okta-directory-checks) |
| `AWS_CHECK_ACCOUNTS`, `AWS_CHECK_REGIONS`, `AWS_CHECK_EXTERNAL_ID` | unset | Optional multi-account AWS checks through assumed read-only roles. See [AWS multi-account scope](INTEGRATIONS.md#aws-multi-account-scope) |
| `COLLECTION_POPULATION_DAYS` | 400 | Days to keep sealed collection population files, 30 to 3650. See [population files](INTEGRATIONS.md#collection-receipts-and-sealed-population-files) |
| `PUBLIC_GUIDES` | on | `false` hides signed-out guide links and guide search |
| `SAMPLE_WORKSPACE` | on in Compose, off in the image and on AWS | `off` on both web and API removes the synthetic sample tour |
| `TRUST_ALB` | `true` on AWS web tasks only | Trusts the last client address appended by the load balancer. Never set it on a web task reachable another way |
| `API_HOST` | `api` | Host name web uses to reach the API |

### Every setting in detail

The table above is the summary. This one is what each setting does in code, which Compose service receives it, and the gotcha that usually bites. "Compose passes to" comes straight from the `environment` lists in `docker-compose.yml`. A setting Compose does not pass has no effect in Compose, even if it is set in your shell.

| Name | Compose passes to | Format and gotchas |
| --- | --- | --- |
| `ADMIN_HASH` | api | Must match `s1:<32 hex salt>:<64 hex>`. The passphrase it verifies must be 24 to 512 characters. Bootstrap and config-check refuse anything else |
| `PUBLIC_ORIGIN` | api, web | Compared byte for byte with the browser `Origin` header on every write. A trailing slash or a different port means every save returns 403. For SSO, `configure` requires `https://` with a host name only (no port, no path) and config-check requires a bare origin. The SSO callback is `PUBLIC_ORIGIN/sso/callback` and the SCIM base is `PUBLIC_ORIGIN/scim/v2` |
| `REVIEW_PORT` | Compose only | Port on `127.0.0.1` for web. If you change it, change `PUBLIC_ORIGIN` to match for local use |
| `REVIEW_IMAGE_TAG` | Compose only | Image tag, default `local`, so the image is `cisokit-review:local` |
| `SAMPLE_WORKSPACE` | api, web | Compose substitutes `on` when unset. The API enables the sample only for the exact value `on`. Set `SAMPLE_WORKSPACE=off` in the shell before bootstrap to remove it from both services |
| `PUBLIC_GUIDES` | api, web | Anything other than the exact string `false` leaves signed-out guides on. `.env.example` shows `true` |
| `MANAGED_HOSTING_URL` | api | Must be `https:` with no credentials, query or fragment, or it is ignored and links stay on `/hosting`. Links add only `from` and `v` |
| `SSO_PROVIDER` | api, worker | `okta`, `google_workspace` or `entra_id`. Empty means local operator sign-in only |
| `SSO_PROTOCOL` | api | `oidc` or `saml`. Must match the selection saved by configure, or bootstrap stops |
| `SSO_DOMAIN` | api, worker | Lowercase domain such as `example.com`. Sign-in rejects other email domains. Google also needs a verified email and matching hosted domain |
| `SSO_DEFAULT_ROLE` | api | `guest` when unset, or `viewer` or `none`. Applies to people with no mapped group. `none` denies them |
| `SSO_GROUPS_CLAIM` | api | Claim or SAML attribute carrying groups, for example `groups`. For Okta OIDC, setting it adds the `groups` scope. More than 200 groups, or an Entra overage marker, is refused with a 403 |
| `SSO_GROUP_ROLES` | api | JSON object of exact group name to role: `admin`, `editor`, `viewer`, `auditor` or `guest`. Invalid JSON or an unknown role fails config-check |
| `SSO_JIT` | api | `true` or `false`. `true` lets someone without a directory entry sign in. configure turns it on for Google Workspace if you did not set it |
| `OKTA_ISSUER` | api, worker | HTTPS issuer URL, required for Okta OIDC |
| `ENTRA_TENANT_ID` | api | Tenant GUID, required for Entra OIDC. Tokens from other tenants are rejected |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | api | From your IdP app registration. The secret is server-only |
| `SAML_ISSUER`, `SAML_ENTRY_POINT`, `SAML_CERT` | api | Entry point must be HTTPS. `SAML_CERT` may be a one-line PEM with literal `\n` sequences, which are turned into newlines |
| `SCIM_TOKEN_HASH` | api | Exactly 64 lowercase hex characters, the SHA-256 of the bearer token. SCIM answers 401 for every request unless the provider is Okta, Entra ID or a Google Workspace bridge |
| `SCIM_SOURCE_CIDRS` | api | Comma-separated IPv4 or IPv6 CIDRs. A `/0` or malformed entry is refused. Read the [client address gotcha](#reverse-proxy-and-tls) before relying on it in Compose |
| `TRUST_CRM_PROVIDER` | api | `salesforce` or `webhook`. Anything else yields the label `Unavailable` |
| `TRUST_CRM_URL` | api | HTTPS, no credentials, query or fragment. Salesforce must be a `*.my.salesforce.com` origin with path `/`. Unset means no lookup at all |
| `TRUST_CRM_TOKEN` | api | Sent as `Authorization: Bearer`. Missing token means `Unavailable` |
| `TRUST_QUALIFIED_STAGE` | api | Salesforce only: an open opportunity in this exact stage name is labelled `Qualified prospect` |
| `GITHUB_ORG`, `GITHUB_REPOS`, `GITHUB_TOKEN` | api, worker | `GITHUB_REPOS` is a comma list of up to 20 repository names inside the org (names only, no `owner/` prefix). Use a read-only token |
| `OKTA_CHECKS_TOKEN`, `IDP_MAX_ADMINS` | api, worker | Okta API token sent as `SSWS`, read-only. Active only with `SSO_PROVIDER=okta`. `IDP_MAX_ADMINS` defaults to 5 |
| `COLLECTION_POPULATION_DAYS` | api, worker | Retention for sealed population files. Out of range values fall back to 400 |
| `GOOGLE_DIRECTORY_TOKEN` | worker | Active only with `SSO_PROVIDER=google_workspace`. If the variable is present but blank, config-check reports it |
| `DATABASE_URL`, `TENANT_ID`, `KMS_KEY_ID`, `EVIDENCE_BUCKET`, `AWS_REGION` | not passed | These are for the AWS module or your own orchestration. In Compose the API always uses the bundled Postgres, the `local` volume and SeaweedFS. With `DATABASE_URL`, use a role that is not a superuser, has no BYPASSRLS, and is not a member of the table owner role, or the API refuses to start. Single-account AWS checks require both `AWS_REGION` and `KMS_KEY_ID`. A declared multi-account scope uses `AWS_REGION` and the role settings above |
| `TRUST_ALB` | not passed | AWS web task only. Exact value `true` |
| `API_HOST` | not passed | web defaults to `api`, which is right for Compose. The AWS task sets `127.0.0.1` because the containers share a task |

## Sizing

CISOKit is small. Most of the work is decrypting JSON records. What grows is evidence files and the number of records per register.

| Shape | Suggested host | Notes |
| --- | --- | --- |
| Pilot or evaluation, one workstation | 2 CPU, 4 GB free memory, 20 GB free disk | The stated minimum. Fine for the sample workspace and a first program |
| Small team on a VPS, up to a few dozen staff | 2 to 4 vCPU, 8 GB memory, SSD sized to your evidence plus room for local backup copies | Watch the shared rate limit in Compose (see [Reverse proxy and TLS](#reverse-proxy-and-tls)). Keep the `pg` and `objects` volumes on the same reliable disk and back them up separately from `local` |
| Larger program, many concurrent users | The AWS module | Two Fargate tasks of 1 vCPU and 2 GB, RDS PostgreSQL 17 on `db.t4g.small` with 30 GB, S3 for evidence, client addresses preserved for rate limits |

Things that set the ceiling, so you can reason about your own numbers:

- **Records per register.** A list request decrypts every record of that kind. That suits hundreds to low thousands per kind. Benchmark before you import tens of thousands of rows into one register.
- **Passphrase checks are deliberately expensive.** scrypt with N=65536 uses about 64 MB of memory for each operator sign-in and each export or restore. The sign-in route allows 8 attempts per minute, so this stays bounded, but do not run the stack in a container with less than the stated memory.
- **Exports cap at 32 MB** and audit packs at 32 MB of files. Beyond that, rely on database and volume backups ([backup guide](BACKUP_AND_DR.md)).
- **Container limits.** Each app container has a 256 process limit and a 64 MB `/tmp` tmpfs. The store has 512 processes and a 128 MB tmpfs, and is started with `-volume.max=5`.
- **Disk.** Postgres refuses writes on a full disk. Alert on free space for the Docker data root.

## Operating

- Overview: readiness charts, the last automated check and next steps.
- System health: key provider and version, automated check results with Run checks now, last export and release.
- Help: where each guide lives.
- Logs: `docker compose logs api worker`. Each line is JSON with an event name and redacted fields.

Hosting links never send workspace data. With `MANAGED_HOSTING_URL` set, a link carries only `from` (the page it came from) and `v` (the release).

Day to day, the [runbook](RUNBOOK.md) covers health checks, the log event list, incident playbooks, key maintenance and the maintenance calendar.

## Network behavior

What the self-hosted software sends to CISOKit: nothing by default. CISOKit Self-Hosted Edition runs on infrastructure you control. It does not include usage analytics or error reporting that contact CISOKit. Your data stays in the database, storage and key service you configure. The software contacts outside services only when you set them up, for example your identity provider for sign-in, your cloud account for key management, storage and evidence checks, or a CRM or webhook for Trust Center requests (the requester's email domain is sent to the URL you configure). Those services handle data under your agreements with them. Opening a hosting link does not upload your workspace or archive.

Release gate: before each release keeps this statement, rerun the source checks for analytics, error reporting and outside calls, and capture outbound traffic from a default install with no integrations configured. Record the result with the release. A source search alone cannot rule out requests built at runtime.

For your firewall rules, here is every outbound destination the code can contact, and what turns it on:

| Destination | From | Turned on by | What is sent |
| --- | --- | --- | --- |
| Your Okta issuer, `https://accounts.google.com`, or `https://login.microsoftonline.com/<tenant>/v2.0` | api | `SSO_PROVIDER` with `SSO_PROTOCOL=oidc` | OIDC discovery, then the code exchange with PKCE. SAML sign-in goes through the browser and needs no outbound call from the API |
| AWS KMS, S3 and the read-only account APIs | api, worker | `KMS_KEY_ID`, `EVIDENCE_BUCKET`, `AWS_REGION` (AWS module) | Key wrap and unwrap, sealed objects, read-only metadata calls. Results store counts only |
| `https://api.github.com` | api, worker | `GITHUB_ORG` or `GITHUB_REPOS` with `GITHUB_TOKEN` | Read-only GET requests, no redirects, 6 second timeout |
| Your Okta org API | api, worker | `SSO_PROVIDER=okta` and `OKTA_CHECKS_TOKEN` | Read-only inventory requests |
| `https://admin.googleapis.com` | worker | `SSO_PROVIDER=google_workspace` and `GOOGLE_DIRECTORY_TOKEN` | Directory user list for your domain, every 15 minutes |
| BYO AI | api | Configure [BYO AI](#byo-enterprise-ai) and request advice or polish | Redacted questions and workspace metadata, or recognized topics and statuses for polish |
| Your optional model endpoint | api | Set `QUESTIONNAIRE_LLM_URL` and select **Polish draft with configured model** | Recognized question and control topics, control statuses and optional `QUESTIONNAIRE_LLM_MODEL`. Disabled by default. No redirects. Timeout after 20 seconds |
| Your Salesforce instance or webhook | api | `TRUST_CRM_URL` | The requester's email domain only, 3 second timeout, no redirects |
| Docker and npm registries | your build host | Building the image | Image and package downloads. Nothing from your workspace |

Inbound, only web listens (`127.0.0.1:8080` in Compose). Postgres and the object store sit on Compose networks marked `internal: true`, and init runs with no network at all.

## Backups and upgrades

See [backup and disaster recovery](BACKUP_AND_DR.md) and [upgrades](UPGRADE.md). For AWS see [Terraform](TERRAFORM.md), and harden first with [the checklist](HARDENING.md).

The one rule that matters most: back up the `local` volume (or confirm KMS recovery access on AWS) separately from the database and the objects, and restrict who can reach both. A database backup without its wrapping key cannot be read, and a wrapping key stored next to the database protects nothing.

## Check the first start

Open a private browser window and load /public directly. Check the status and confirm the workspace still requires sign-in. Open /help/getting-started if public guides are enabled. The guides are bundled static text. PUBLIC_GUIDES=false hides signed-out navigation and guide search. Never put private operator notes in the guide bundle.

After setup, save a synthetic record, reload its address and check that it survives a service restart. Follow the [restore drill](BACKUP_AND_DR.md) before relying on a backup. A database dump alone omits evidence objects and the wrapping key needed to recover them.

## A first workspace exercise

After setup, choose a starter control and assign an owner. Add a synthetic text file in Evidence Vault and link it in Evidence Mapping. Open Control details and check the file status. Search for the control title, then search for backup to open a recovery guide. Use this exercise before entering business records.

## Explore the sample

Base Compose enables /sample by default. Open **Sample workspace** again to restart the read-only tour. **Leave sample** returns to your own workspace or sign-in. No example records are copied. Restarting Compose keeps live data. For a clean instance, stop the stack and use a new, unused Compose project name with `-p` on every command. Preserve the old volumes together.

Start at Overview, open Controls and expand a test history. Open Access removal to see a failed check for a departed user. In Crosswalk, compare Access approval with Incident response. The first has several supporting controls. The second has a gap. The sample runs checks against synthetic records and recorded provider responses. No connector runs against your accounts during the tour. Set SAMPLE_WORKSPACE=off for both web and API to remove the tour. The standalone image and AWS tasks default to off.

## Verify the first session

After setup, check Workspace readiness on Overview. Assign a control owner, approve a starter policy and link a test file. Search for audit pack and open the sampling guide. Create an encrypted export in System health and test recovery separately. A recent export cannot establish that scheduled backups are running.

## First sign-in checks

Test one account in each mapped group. Verify the resulting permissions, remove one assignment and check the next request after deactivation. On AWS, repeated denials across an office can indicate a shared IP limit. Everyone behind one office NAT or VPN counts as one client address. Keep the default `waf_signin_limit` of 120 for up to 30 people signing in within five minutes from one address, and use 300 for 75 people or 600 for 150. See [Sign-in traffic](HARDENING.md#sign-in-traffic) for the formula and how to check the WAF metric before changing it.

Before you admit the rest of the company, also try the built-in sign-in test as an administrator. It runs the full SSO flow, shows the provider, email, groups received and the role CISOKit would grant, and creates no session. Then follow [Verify before admitting staff](SSO_SETUP.md#verify-before-admitting-staff).

## Review reminders and reports

Staff can open **Due & Overdue Reminders** on Overview or read `GET /api/reminders`. The queue uses UTC dates, including today and the next 14 days. Controls with a cadence are due today until their first test. Later reminders use the latest test plus the cadence. A check marked Not run does not reset the schedule. Policies use their review date or 365 days after the latest approval, falling back to the record update. Vendors use their review date or existing tier schedule. Risk review dates also govern acceptance expiry. Completed actions drop out of the queue.

Reminder delivery is off by default. To opt in, set `REMINDER_WEBHOOK_URL` in the API environment to a public HTTPS endpoint without embedded credentials and recreate the API container. For each delivery, an administrator clicks **Send reminder digest** on Overview or sends an authenticated `POST /api/reminders/send` with an empty JSON object and the workspace Origin header. The API rejects private destinations and does not follow redirects. The digest contains overdue and upcoming counts and only the kind, title, date and state of each item. Keep sensitive data out of titles. Clear the variable and recreate the API container to disable delivery.

Use **Download summary** for Markdown or **Print summary** for PDF via the browser. **Printable report** opens the staff-only HTML report at `/api/executive-summary`.

On Access reviews, use the reviewer's sign-in email. Each system, campaign and reviewer has a separate attestation. Decide every account before signing. Rejected accounts count as revoked, and approved accounts with an exception note count as exceptions. Verify each actual removal separately and record how you checked it. Changes to membership, reviewer, system, decisions or exceptions require a new signature. Renaming the record preserves the signature.

On Auditor Portal, staff and assigned auditors can comment. Editors, administrators and the linked control owner can submit a response. An assigned auditor or administrator can return it with a reason. After resubmission the same acceptance and evidence lock rules apply.

## BYO Enterprise AI

**Advisory only: human review required**

AI is off by default. Leave `AI_PROVIDER`, `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` and `QUESTIONNAIRE_LLM_URL` empty for zero AI egress. Drafting and matching run locally. Only an explicit request from an admin or editor can start inference. Choose `openai` or `anthropic` with a model and key, or `openai-compatible` with a model and explicit base URL. Compatible servers may omit the key.

Set these values in `.env` and recreate the API container. The defaults for official providers are `https://api.openai.com/v1` and `https://api.anthropic.com`. Each requires its own HTTPS origin. For `AI_BASE_URL`, only compatible mode accepts private and loopback servers. The separate legacy questionnaire endpoint still supports local servers. Use trusted DNS and restrict outbound access to your chosen destinations. In Compose, localhost points inside the API container. Use a reachable service name for a separate model server. Prefer HTTPS. A base URL with credentials, a query or a fragment disables BYO AI. An invalid dedicated questionnaire endpoint disables polish without switching providers. Requests reject redirects and time out after 20 seconds.

The provider receives selected text and counts. Evidence files stay local. Redaction filters recognizable credentials and email addresses but can miss sensitive text. Keep secrets out of questions, titles, test procedures and descriptions. Questionnaire polish sends only recognized topic words and control statuses. Advice cites every workspace fact with its record label, such as [Policy: title], [Control: title], [Evidence: title] or [Risk/Exception: title], and never treats facts outside the workspace as given. Extrapolations, recommendations and indirect reasoning start with [Inference], so readers can separate verified records from model judgment. When no policy, control, evidence or compensating control supports an objective, the reply states Gap: no supporting record found. The redacted context is grouped into four layers: Layer 1 Policy, Layer 2 Control and Procedure, Layer 3 Evidence, and Layer 4 Compensating or Mitigating Controls, which covers related controls, risk treatments and approved exceptions. Questionnaire polish receives the same layers as recognized topic words and statuses, and still accepts wording changes only.

A configured `QUESTIONNAIRE_LLM_URL` takes precedence for polish and uses its existing optional `QUESTIONNAIRE_LLM_MODEL`.

Workspace events record `ai.review_evidence`, `ai.advisor` and `ai.questionnaire_polish` with actor, target, provider, model and outcome. Prompts and answers stay out of the audit trail.
