# CISOKit Self-Hosted
Source-available under PolyForm Shield 1.0.0: free to self-host for your own internal security program, with restrictions against offering a competing product or service.

If someone just asked you to "get us audit ready," this is for you. CISOKit brings **22 built-in compliance frameworks plus Essentials** into one workspace you run yourself, on your own database, storage and keys.

[Why we built it](#why-we-built-it) | [What you get](#what-you-actually-get) | [Docker Compose](#five-minute-docker-quickstart) | [AWS with Terraform](#aws-with-terraform) | [Compare hosting options](#self-hosted-or-cisokit-cloud)

**Start here**

- [Explore the read-only sample](#five-minute-docker-quickstart) with Docker Compose, or [create a local workspace](#generate-instance-settings) to save your own records.

- **Watch:** the [2:32 walkthrough video](https://cisokit.com/#why-we-did-it) on cisokit.com
- **Try Cloud:** the interactive [7-step CISOKit Cloud walkthrough](https://cisokit.com/demo), no account needed
- **How-to and setup:** [Deploy with Claude](DEPLOY_WITH_CLAUDE.md) (three steps), [Self-hosting](docs/SELF_HOSTING.md), [Get started](docs/guides/getting-started.md), the [documentation hub](docs/README.md), and the online [how-to guides](https://cisokit.com/how-to)
- **Compare:** [Self-Hosted vs CISOKit Cloud](https://cisokit.com/features), or the [summary below](#self-hosted-or-cisokit-cloud)
- **More info:** [cisokit.com](https://cisokit.com)

## Why we built it

Some companies pay $30,000 to $100,000 a year for GRC tools. That shouldn't be the price of getting a compliance program off the ground.

We built CISOKit for the security lead who just got handed "get us audit ready" and a deadline. Whether you're the first security hire or a fractional CISO juggling several clients, you can collect an access review once, link it to two frameworks and share just what your auditor needs.

With Self-Hosted, your data stays in your Postgres database and object store. You control the key service, whether you use a local wrapping key or AWS KMS. See [what the software sends to CISOKit](#what-the-software-sends-to-cisokit) before connecting outside services.

Risk scoring is illustrative, and framework references help you map work rather than certify it. The [GRC inventory](docs/GRC_INVENTORY.md) lists what ships today and what is still being ported.

![CISOKit Overview with Fix these first, Needs attention, Since your last visit and Workspace setup](docs/screenshots/overview-dashboard.png)

## What you actually get

**Third-party / vendor risk management (TPRM) is built in.** Vendor risk is a core part of a compliance program, so the free Self-Hosted edition ships it at **Vendor risk** (`/vendors`): a vendor inventory, risk tiers, review dates, CSV questionnaire rounds, evidence links, reviewer comments and approval decisions. External supplier portal logins and automated vendor reminders are part of CISOKit Cloud.

Start in the **Framework Picker**: search for SOC 2 and ISO 27001, load them, then open the **unified crosswalk** or filter it down to one framework. Live **Satisfies N frameworks** badges show where a single control does double duty, so you do the work once instead of once per framework.

When you sit down to do the work, the guidance is right there. For an access review, the built-in **evidence playbook** tells you which approvals to keep. **Auditor prompts** help you rehearse the questions you will actually get, like "How did you confirm that departed staff lost access?"

[![Search and select frameworks in the Framework Picker](docs/screenshots/framework-picker.png)](docs/screenshots/framework-picker.png) | [![Unified crosswalk with overlap badges](docs/screenshots/crosswalk-unified.png)](docs/screenshots/crosswalk-unified.png)
:---: | :---:
Framework Picker | Unified crosswalk

Here is a quick walk through the rest of the workspace. Every screenshot below comes from a synthetic workspace. Names like "Synthetic E2E Risk" are test fixtures, not customer data.

### Overview dashboard and layout customizer

The Overview is the page you open every morning: readiness for each framework you load in the Framework Picker side by side (SOC 2, NIST CSF, ISO 27001 and PCI DSS until you pick your own), key measures, "Fix these first" ordered by urgency, a "Needs attention" queue, evidence freshness, requirement coverage and the latest automated check run. Every line links to the record you need to fix.

Select **Customize** to show, hide and reorder widgets by drag handle or arrow buttons. The layout is saved to your account and follows you to any browser ("Since your last visit" is tracked per browser). When it is time for the leadership update, Download summary exports the Overview as Markdown.

![Customize Overview drawer with toggles and drag handles for each widget](docs/screenshots/dashboard-customizer.png)

### Control compliance playbook drawer

Open any control to see its status, owner, cadence, last and next test and mapped frameworks, with Upload evidence, Record test and Create task at the top. Below that, **What is missing** lists each gap in plain words (evidence out of date, never tested, no related policy) with a button to fix it. **How to comply** explains what the control is, why it matters, a realistic effort estimate and concrete steps, each with a "Keep" note naming the evidence to save. It is what a senior colleague would tell you, written down.

![Control drawer with What is missing and How to comply sections](docs/screenshots/control-playbook-drawer.png)

### Crosswalks and the Evidence Vault

CISOKit works on "map once, satisfy many": link a control to a baseline requirement and it counts toward every framework that maps it. A requirement is **Covered** when a linked control passed its last test and has fresh evidence, **Partial** when a linked control is not ready, and a **Gap** when nothing is linked. A new workspace shows Not started rather than failing, so day one does not look like a disaster.

Select a requirement to see its framework references and the controls and evidence behind it. This is the view you will walk an auditor through. Files live in the Evidence Vault, sealed with your tenant key and versioned on each upload, and Evidence Mapping links them to controls.

![Crosswalk requirement drawer showing mapped SOC 2 and ISO 27001 references](docs/screenshots/crosswalk-auditor-drawer.png)

### Risk heatmap and drill-down

Risks are scored as likelihood times impact on five levels (1 to 25), with inherent and residual matrices side by side. Select a populated cell to review its risks, or open one to see both scores, how far treatment moved it, the response (Mitigate, Accept, Transfer or Avoid), mitigating controls, linked remediation actions and history.

Two server rules keep the register honest. A new or changed Mitigate treatment creates a linked remediation action, so the plan never lives only in a text field. An Accept response needs an owner, treatment, review date and administrator approval bound to that record revision. The scoring is labeled illustrative on purpose: production calibration and quantified loss scoring are not in this package.

![Risk drawer with inherent 16 High, residual 6 Medium and a linked POAM action](docs/screenshots/risk-heatmap-drilldown.png)

### Third-party / vendor risk management (TPRM)

Open **Vendor risk** to keep a vendor inventory with an owner, contact email, risk tier (Low, Medium, High or Critical) and review date for each supplier. A past review date marks the vendor **Review overdue**, and the default review interval follows the tier: 180 days for Critical, 365 for High or Medium and 730 for Low.

Select **Start questionnaire**, download the questionnaire as a CSV and share it with the supplier through a channel you approve. Import the returned Question and Answer CSV, check the imported and unmatched counts, and link evidence from the Evidence Vault to each answer. Record a reviewer comment on any answer that needs follow up, accept each answer once you have reviewed it, and record the vendor's approval decision. **Start another round** keeps earlier rounds, so you can compare this year's answers with last year's at renewal.

External supplier portal logins, where a supplier signs in to answer directly, and automated vendor reminders are part of CISOKit Cloud. See [Vendors and risks](docs/guides/vendors-and-risks.md) for the full walkthrough.

### Answer customer security questionnaires

In **Vendor risk**, administrators and editors can open **Security Questionnaires** without creating a supplier. Choose one of four standardized packs with 54 original questions in total, or import a customer CSV. Templated drafting matches controls and evidence locally. Review the sources and approve each reply. CSV and Markdown exports include only approved replies. Editing a reply clears its approval. Optional local model polishing is off by default. See [Answer a customer questionnaire](docs/guides/vendors-and-risks.md#answer-a-customer-questionnaire).

### Trust Center, access logs and the owner digest

The Trust Center publishes the statements you choose with a public request form. An exact email or administrator-approved domain rule marks a request Preapproved, while a company name rule only flags it for review, and the form never returns a link. An administrator approves with a 30 or 90 day term and a statement list. The guest accepts a click-through confidentiality agreement before reading, every view and download lands in the access log, and revoking the invite or rule ends access on the next request. An optional CRM lookup sends only the requester's email domain.

Internally, **My open items** gathers open actions, failed tests, stale evidence, auditor requests and due reviews into one queue, and the **Weekly Owner Digest** groups it per owner as CSV, summary or print. The digest is a manual export. Administrators can separately [configure outbound email](docs/EMAIL_SETUP.md) for overdue reminders, invitations and local operator recovery.

![My open items with the Weekly Owner Digest grouped by owner](docs/screenshots/trust-center-owner-digest.png)

### Keyboard-first command palette and contextual help

Press **Ctrl+K** (**Cmd+K** on macOS), or **/** outside a form field, to search pages, records and guides. Quick actions customize the dashboard, open My open items, export the executive summary or jump to Controls, Crosswalk, Risks and the Auditor portal. Press **?** for help on the current page, drawn from the bundled guides. Record search covers staff-visible titles, section names and owners, never file contents or record bodies, and search text stays out of URLs. See [Search records and guides](docs/SEARCH_AND_DOCS.md).

![Command palette with quick actions and keyboard hints](docs/screenshots/command-palette.png)

## Quick start

Use Docker Compose v2 for a local tour. For your own instance, you can [generate settings](#generate-instance-settings) or follow the [Docker setup with preflight checks](#set-up-your-own-docker-workspace). For AWS, start with [Terraform](#aws-with-terraform).

### Five-minute Docker quickstart

**Local or VPS, under 2 minutes with cached images.** Allow extra time for the first download and build. From the repository root with Docker Compose v2 running:

```sh
docker compose up
```

Open the [sample workspace](http://127.0.0.1:8080/sample) for a read-only tour with synthetic data. No sign-in needed. On a VPS, forward port 8080 with `ssh -N -L 8080:127.0.0.1:8080 user@your-vps` from your laptop. Compose listens on loopback.

Return to **Sample workspace** to restart the tour. **Leave sample** takes you to the live sign-in page or your signed-in workspace. The tour creates no live records and needs no reset. A plain Compose start does not generate an operator passphrase.

Stop with Ctrl+C before continuing. If you have used this checkout before, Compose reuses its volumes. To start fresh without losing data, choose an unused project name and use it on every command, for example `docker compose -p cisokit-new --env-file "$HOME/cisokit-local.env" up` after generating settings below. Keep the previous project and all its volumes together for recovery. Never delete individual volumes to reset setup.

### Generate instance settings

For a local workspace with operator sign-in, run this from the repository root with Node 24 and Docker Compose v2. Choose a new file in a private directory outside the checkout.

```sh
./cisokit-setup --target docker-local --non-interactive --out "$HOME/cisokit-local.env"
```

On Windows, use PowerShell for the same step.

```powershell
./cisokit-setup.ps1 --target docker-local --non-interactive --out "$HOME/cisokit-local.env"
```

Move the generated password from `$HOME/cisokit-local.env.admin-password` into your password manager, then delete the password file. Protect the settings file too. It contains the backup passphrase. Use the following command on every start. Shell settings take precedence, so start in a shell without old overrides.

```sh
docker compose --env-file "$HOME/cisokit-local.env" up
```

Open [Setup](http://127.0.0.1:8080/setup) and sign in with the generated password. If you chose a different port, use the exact address printed by setup. The generated settings turn off the sample. Keep Essentials for starter controls and policies, or clear it and skip loading frameworks for an empty workspace. Follow [Get started](docs/guides/getting-started.md) through **Check and finish**.

Local setup is complete. Keep using `--out` when generating settings. Without it, setup defaults to `.env` in the checkout, which the separate review workflow below rejects.

### Set up your own Docker workspace

If you would rather have Claude drive, paste this prompt:

**Deploy with Claude (Docker)**

```text
Read CLAUDE.md and DEPLOY_WITH_CLAUDE.md. From the repository root,
run docker compose up for the sample and check /api/health and /sample
on 127.0.0.1:8080. For my own workspace, ask which sign-in method I want
and walk me through preflight, configure and local bootstrap in one shell.
I'll handle secrets privately. Never read or print them. Keep volumes intact.
```

For a deployment with preflight and bootstrap checks, follow [the three setup steps](DEPLOY_WITH_CLAUDE.md). The comments below show what to expect at each step.

**You need:** Docker Engine 24 or later with Compose v2, Node 24 with npm, git and Terraform 1.9 or later, plus about 4 GB of free memory. This review workflow requires Terraform even locally. Initialization can download providers before validation. Full requirements are in [Self-hosting](docs/SELF_HOSTING.md#requirements).

**Three gotchas to know before you start:**

1. **Do not create a `.env` file.** `.env.example` is a list of setting names, not a template to copy. Preflight, configure and bootstrap all refuse to run if a `.env` file exists at the repository root. Settings come from your shell environment, loaded from your secret manager.
2. **The checkout must have no git remote.** Preflight stops with `Review requires an isolated repository` if `git remote` prints anything. Use a release archive without `.git` or an isolated deployment copy.
3. **On macOS or Linux, clone on that machine.** A tree copied from Windows can carry CRLF line endings and the `.sh` scripts fail with `$'\r': command not found`. The fix is in [the three steps](DEPLOY_WITH_CLAUDE.md#macos-and-linux).

#### Windows (PowerShell)

Run from the repository root:

```powershell
./scripts/preflight.ps1                    # Preflight passed. No AWS resources changed.
./scripts/configure.ps1 -Provider local    # Configuration ready for local in this shell.
./scripts/bootstrap.ps1                    # CISOKit healthy on loopback. No AWS resources changed.
```

At the configure step, paste a password manager generated passphrase of at least 24 characters into the hidden prompt. The script keeps only a salted scrypt verifier in `ADMIN_HASH` for that shell.

#### macOS and Linux (Bash or Zsh)

`configure.sh` does not prompt for a passphrase, so load `ADMIN_HASH` first. The best source is a verifier you already keep in your secret manager. If you need to make one, this uses the same `encode` function from `selfhost/operator.mjs` that `configure.ps1` calls, and keeps the passphrase off the command line and out of shell history:

```sh
printf 'Operator passphrase: '; stty -echo; IFS= read -r pass; stty echo; echo
ADMIN_HASH="$(printf %s "$pass" | node --input-type=module -e "import {encode} from './selfhost/operator.mjs'; import fs from 'node:fs'; process.stdout.write(await encode(fs.readFileSync(0,'utf8')))")"
unset pass; export ADMIN_HASH
```

Store that `s1:...` verifier in your secret manager so you can reload it later, then run:

```sh
sh scripts/preflight.sh               # Preflight passed. No AWS resources changed.
source scripts/configure.sh local     # Configuration ready in this shell.
sh scripts/bootstrap.sh local         # CISOKit healthy on loopback. No AWS resources changed.
```

#### What just happened, and what to do next

Bootstrap built the API image labeled with a digest of your source, started the Compose stack, confirmed `api`, `worker` and `web` all carry that same label (otherwise it stops with `Source mismatch`) and probed `/api/health`.

Now open http://127.0.0.1:8080, sign in with your passphrase and walk the eight Setup steps: company, sign-in, directory, storage and keys, optional cloud checks, starter program, admit staff, finish. The starter program adds 18 Essentials controls (plus a check control for each AWS, GitHub or Okta inventory integration you configured) and 10 draft policies, and finishing Setup runs every automated check once (the worker repeats them every minute). [Get started](docs/guides/getting-started.md) explains each step. Compose also enables a synthetic sample workspace at `/sample` for exploring before you enter anything real.

**Rollback:** `docker compose down` stops the stack and keeps every named volume. Guard the `local` volume: it holds the tenant id and local wrapping key, and losing it makes every record unreadable.

**Restarted your shell?** Only setting names are remembered, never values. Reload `ADMIN_HASH` and provider settings, then rerun configure ([details](docs/SSO_SETUP.md#recover-after-a-shell-restart)).

#### Ready for real sign-in?

Once the local operator works, move your team onto your identity provider. Swap `local` for `okta`, `google_workspace` or `entra_id`, and pick `oidc` or `saml`:

```powershell
./scripts/configure.ps1 -Provider entra_id -Protocol saml
```

```sh
source scripts/configure.sh okta oidc
```

Load the provider settings into your shell first ([.env.example](.env.example) lists the names). SSO needs an HTTPS `PUBLIC_ORIGIN` with no trailing slash, which `configure.ps1` enforces, so plain loopback HTTP is for local sign-in only. [Sign-in and directory setup](docs/SSO_SETUP.md) covers each provider.

One honest warning: Google Workspace has no native SCIM push to custom apps, and CISOKit does not ship a bridge. Read [Provider parity](docs/SSO_SETUP.md#provider-parity) before you choose, and verify deactivation with a test account before you admit staff.

### AWS with Terraform

When you are ready for something sturdier than a single host, the [AWS module](deploy/aws/) runs CISOKit on ECS Fargate with RDS PostgreSQL and S3. You can check it locally with Terraform 1.9 or newer, without AWS credentials:

```sh
terraform fmt -check -recursive deploy/aws
terraform -chdir=deploy/aws init -backend=false
terraform -chdir=deploy/aws validate
terraform -chdir=deploy/aws test
```

From there, follow the [AWS deployment guide](docs/TERRAFORM.md#operator-sequence) to provision with zero running tasks, prepare the database and image, and run the migration before starting both tasks.

To have Claude run the offline checks and draft the operator checklist, use this prompt:

**Deploy with Claude (AWS + Terraform)**

```text
Read CLAUDE.md and docs/TERRAFORM.md. From the repository root, run
terraform fmt -check -recursive deploy/aws
terraform -chdir=deploy/aws init -backend=false
terraform -chdir=deploy/aws validate
terraform -chdir=deploy/aws test
Report results and prepare an operator checklist for enable_service=false,
the runtime secret, image digest, migration and then enable_service=true.
Use only mocked plans. No AWS calls, secrets, pushes, DNS changes or apply.
```

## Architecture and security model

| Service | What it does |
| --- | --- |
| `web` | Serves the React app with CSP and security headers and proxies `/api`, `/sso` and `/scim`. In the base Compose stack, only `web` publishes a port, bound to `127.0.0.1`. |
| `api` | Handles setup, sessions, roles, OIDC, SAML, SCIM, invites, sampling, audit packs, Trust Center requests and exports. |
| `worker` | Runs read-only provider checks, records test history and opens drift actions. It waits a minute between runs. |
| `postgres` | PostgreSQL 17 stores `tenant_keys`, `records` and `transient`. |
| `store` | Holds sealed evidence in SeaweedFS locally or Amazon S3 with KMS encryption on AWS. |
| `init` | Runs offline in Compose and writes the tenant ID, local wrapping key and service credentials once to named volumes. |

**Tenant isolation.** All three tables force row level security. Each database transaction sets `app.tenant` locally, and the app role cannot bypass those policies. [ADR 0003](docs/adr/0003-tenant.md) explains the checks.

**Envelope encryption.** AES-256-GCM binds each record body to its tenant, kind, ID and key version. AWS KMS or a local 32-byte key wraps the tenant data key. HMAC indexes support contact and session lookups. See [ADR 0002](docs/adr/0002-envelope.md).

**CSK1 encrypted archives.** A [recovery archive](docs/ARCHIVE_FORMAT.md) contains a version tag, salt and authenticated ciphertext. A per-export passphrase supplies the key through scrypt. Sessions, invites, directory accounts and wrapping keys stay behind.

**No phone-home telemetry.** The app sends no usage analytics or error reports to CISOKit.

**Minimal runtime image.** The final stage starts `FROM scratch` and runs Node as `1000:1000` without a shell or package manager. Compose makes the app root filesystem read-only, drops all capabilities and blocks privilege escalation.

Read [Architecture](docs/ARCHITECTURE.md) and the [Data model](docs/DATA_MODEL.md) to trace a request into storage. Review the [Threat model](docs/THREAT_MODEL.md) and [Access matrix](docs/ACCESS_MATRIX.md) to see who can reach that data.

## Operating your program

Start with the [administrator guide](docs/ADMIN_GUIDE.md) to assign roles and set up checks. Before inviting staff, work through [hardening](docs/HARDENING.md) and rehearse a [full restore](docs/BACKUP_AND_DR.md#restore-drill). Keep the [runbook](docs/RUNBOOK.md) and [upgrade guide](docs/UPGRADE.md) handy for maintenance.

### Enterprise lifecycle tools

Run these commands from the repository root. If you generated settings above, add `--env "$HOME/cisokit-local.env"` to each command. Otherwise the tools look for `.env` by default.

- `./cisokit-doctor` checks configuration and instance readiness.
- `./cisokit-upgrade --to v1.2.3 --dry-run` prints the upgrade plan. Execution is disabled in this release.
- `./cisokit-restore-drill` decrypts and integrity-checks a backup. For a full restore use `scripts/restore-local.ps1`.

The operator controls upgrades and production deployment. Check the scripts for supported options and exit status.

On Windows, use `Unblock-File .\cisokit-doctor.ps1` if the download is blocked, then run `powershell -ExecutionPolicy Bypass -File .\cisokit-doctor.ps1`.

### Production TLS

For production, combine `docker-compose.yml` with `docker-compose.prod.yml` and set `PUBLIC_DOMAIN` to the public hostname. Caddy obtains a public certificate automatically. If you run an internal enterprise certificate authority instead, set `CADDY_TLS_DIRECTIVE` to `tls internal` and trust that authority on client devices. Either way, provide DNS and network access before starting the proxy.

### SIEM streaming

With the production Compose override, set `SIEM_AUDIT_STDOUT=on` to stream structured JSON audit events to container stdout. An optional HTTPS webhook uses `SIEM_WEBHOOK_URL` and `SIEM_WEBHOOK_SECRET`. The generator supplies `SIEM_HMAC_KEY` as a fallback signing secret in webhook mode. Keep either secret private. In System, administrators can use Instance Security & Lockdown to review readiness and remediation steps.

### Audits and the auditor view

This is where the earlier work pays off. In an audit, the Auditor Portal shows each auditor only their engagement's requests and files. Sample draws are reproducible from a recorded seed and population, so you can show exactly how a sample was picked, and a mapping receipt is never presented as uploaded evidence. See [Audits and auditors](docs/guides/audits-and-auditors.md).

### What the software sends to CISOKit

Nothing by default. CISOKit Self-Hosted Edition runs on infrastructure you control. It does not include usage analytics or error reporting that contact CISOKit. Your data stays in the database, storage and key service you configure. The software contacts outside services only when you set them up, for example your identity provider for sign-in, your cloud account for key management, storage and evidence checks, or a CRM or webhook for Trust Center requests (the requester's email domain is sent to the URL you configure). Those services handle data under your agreements with them. Opening a hosting link does not upload your workspace or archive. See [network behavior](docs/SELF_HOSTING.md#network-behavior) for the release check.

### Local checks

If you want to review the build yourself before trusting it, use Node 24. Run `npm ci --ignore-scripts`, `npm run typecheck`, `npm test`, `npm run lint` and `npm run build`. The lint step runs the source, copy and infrastructure checks. Run `npm run review:docker` with the prerequisites in [CLAUDE.md](CLAUDE.md). The browser test creates disposable Compose projects with synthetic data and stores local review evidence under `.local-review`. Keep this evidence private. The self-host package uses illustrative risk calibration.

## Self-hosted or CISOKit Cloud

Not everyone wants to run their own GRC platform, and that is fine. Choose **Free Self-Hosted** to run CISOKit yourself or **Cloud Member** for managed hosting at [cisokit.com](https://cisokit.com). Cloud Member is $79 per user per month, and external auditor access is free.

For the full side-by-side, see the [Self-Hosted vs CISOKit Cloud feature comparison](https://cisokit.com/features) on [cisokit.com](https://cisokit.com).

Both editions share the same core readiness and evidence workflows. The shared modules are listed in `selfhost/shared.mjs`, and the [Cloud parity plan](docs/CLOUD_PARITY_UPGRADE_PLAN.md) describes how Cloud adopts them. The differences are about who operates the service, scoring calibration, integrations and support.

| Area | Free Self-Hosted | Cloud Member |
| --- | --- | --- |
| Who runs it | You, on your laptop, servers or AWS account | Operated as a hosted service |
| Readiness and evidence workflows | Shared core: controls, crosswalk coverage, evidence, policies, risks, third-party / vendor risk management (TPRM), audits and sampling, Trust Center | The same shared modules, adopted in staged rollouts |
| Risk scoring | Illustrative likelihood times impact on five levels | Production calibration and quantified loss scoring (Cloud only) |
| Backups and restore | You schedule copies and rehearse recovery | Confirm retention, recovery points and restore ownership |
| Upgrades | You review the lockfile, test and schedule maintenance | Confirm maintenance windows and rollback handling |
| Keys | You protect local volumes or manage KMS permissions | Confirm key custody and access boundaries |
| Monitoring | You watch the health endpoint and latest successful check | Confirm alert routing and incident notification |
| Support | You own diagnosis and response | Paid support. Confirm scope and response hours |
| Data location | You choose infrastructure and backup regions | Confirm storage region and transfer terms |
| Billing | None. No charge under the PolyForm Shield License 1.0.0 | Handled by the hosted service |
| Price | No charge | $79 per user per month |
| External auditor access | No charge | Free |

### Moving from Self-Hosted to Cloud

[Export a migration ZIP](docs/MIGRATE_TO_CLOUD.md), preview it in Cloud and confirm the import. You transfer the file yourself. It contains confidential records and **unencrypted evidence**, so protect it in transit and delete it when you're done. Keep a separate [encrypted recovery archive](docs/ARCHIVE_FORMAT.md) for restores.

## License and support

CISOKit is source-available and free to self-host under the [PolyForm Shield License 1.0.0](LICENSE). You may use, copy, modify and share it for any purpose that does not compete with CISOKit, including running it inside a for-profit business. What you may not do is use it to provide a product or service that competes with CISOKit. This summary is not the license. If it differs from [LICENSE](LICENSE), LICENSE controls. See [LICENSE_FAQ.md](LICENSE_FAQ.md) for examples, and ask us at licensing@cisokit.com if your use is not covered.

Required notices and third-party attributions are in [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). Keep them with any copy you distribute. Third-party components stay under their own licenses.

CISOKit helps you prepare for audits and organize evidence. It does not provide legal advice or an accredited audit.

Outside code contributions are paused for now. See [CONTRIBUTING.md](CONTRIBUTING.md).

If you find a security issue, please report it through the [security policy](SECURITY.md) rather than in public.

### Documentation map

The [documentation hub](docs/README.md) follows five steps from why we built CISOKit through quick start, architecture and security, operating your program, and moving between Self-Hosted and Cloud. You can also jump straight to the guides for your role.
