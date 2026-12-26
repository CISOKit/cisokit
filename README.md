# CISOKit Self-Hosted Edition
Source-available under PolyForm Shield 1.0.0: free to self-host for your own internal security program, with restrictions against offering a competing product or service.

If someone just asked you to "get us audit ready," this is for you. CISOKit brings **22 built-in compliance frameworks plus Essentials** into one workspace you run yourself, on your own database, storage and keys.

[Why we built it](#why-we-built-it) | [What you get](#what-you-actually-get) | [Docker Compose](#five-minute-docker-quickstart) | [AWS with Terraform](#aws-with-terraform) | [Compare hosting options](#self-hosted-or-cisokit-cloud)

**Start here**

- **Watch:** the [2:32 walkthrough video](https://cisokit.com/#why-we-did-it) on cisokit.com
- **Try Cloud:** the interactive [7-step CISOKit Cloud walkthrough](https://cisokit.com/demo), no account needed
- **How-to and setup:** [Deploy with Claude](DEPLOY_WITH_CLAUDE.md) (three steps), [Self-hosting](docs/SELF_HOSTING.md), [Get started](docs/guides/getting-started.md), the [documentation hub](docs/README.md), and the online [how-to guides](https://cisokit.com/how-to)
- **Compare:** [Self-Hosted vs CISOKit Cloud](https://cisokit.com/features), or the [summary below](#self-hosted-or-cisokit-cloud)
- **More info:** [cisokit.com](https://cisokit.com)

## Why we built it

The bar for managing compliance should not be the $30,000 to $100,000 a year that some companies pay for GRC tools. We built CISOKit so a capable security team can run a real compliance program without paying that price just to get started.

We built this for the security lead who has just been handed "get us audit ready" and a deadline: the first security hire, or a fractional CISO carrying several clients. You probably know the controls already. What you lack is one place to keep evidence straight, a way to show an auditor exactly what they asked for and nothing more, and a way to stop rebuilding the same spreadsheet every quarter.

The self-hosted edition exists because some teams would rather not put access lists, vendor contracts and incident notes in someone else's database. That is a healthy instinct. Here your data stays in your Postgres, your object store and your key service, and the app sends nothing to CISOKit unless you configure it to ([details](#what-the-software-sends-to-cisokit)).

It is also honest about its limits. Risk scoring is illustrative, and framework references help you map work rather than certify it. The [GRC inventory](docs/GRC_INVENTORY.md) lists what ships today and what is still being ported.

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

### Trust Center, access logs and the owner digest

The Trust Center publishes the statements you choose with a public request form. An exact email or administrator-approved domain rule marks a request Preapproved, while a company name rule only flags it for review, and the form never returns a link. An administrator approves with a 30 or 90 day term and a statement list. The guest accepts a click-through confidentiality agreement before reading, every view and download lands in the access log, and revoking the invite or rule ends access on the next request. An optional CRM lookup sends only the requester's email domain.

Internally, **My open items** gathers open actions, failed tests, stale evidence, auditor requests and due reviews into one queue, and the **Weekly Owner Digest** groups it per owner as CSV, summary or print. CISOKit does not email it, so there is no mail relay to configure or leak through.

![My open items with the Weekly Owner Digest grouped by owner](docs/screenshots/trust-center-owner-digest.png)

### Keyboard-first command palette and contextual help

Press **Ctrl+K** (**Cmd+K** on macOS), or **/** outside a form field, to search pages, records and guides. Quick actions customize the dashboard, open My open items, export the executive summary or jump to Controls, Crosswalk, Risks and the Auditor portal. Press **?** for help on the current page, drawn from the bundled guides. Record search covers staff-visible titles, section names and owners, never file contents or record bodies, and search text stays out of URLs. See [Search records and guides](docs/SEARCH_AND_DOCS.md).

![Command palette with quick actions and keyboard hints](docs/screenshots/command-palette.png)

## Getting it running

You can be clicking around the sample in a few minutes, and have your own workspace up shortly after. Start with the tour, then decide whether you want it on a laptop, a VPS or AWS.

Prefer to follow along on screen first? Watch the [2:32 walkthrough](https://cisokit.com/#why-we-did-it). The online [how-to guides](https://cisokit.com/how-to) cover the same three setup steps, and [Deploy with Claude](DEPLOY_WITH_CLAUDE.md) walks through them here in the repo.

### Five-minute Docker quickstart

**Local or VPS, under 2 minutes with cached images.** Allow extra time for the first download and build. From the repository root with Docker Compose v2 running:

```sh
docker compose up
```

Open the [sample workspace](http://127.0.0.1:8080/sample) for a read-only tour with synthetic data. No sign-in needed. On a VPS, forward port 8080 with `ssh -N -L 8080:127.0.0.1:8080 user@your-vps` from your laptop. Compose listens on loopback.

Liked what you saw? To save your own work, stop the tour with Ctrl+C, [configure operator sign-in](#set-up-your-own-docker-workspace), then open [Setup](http://127.0.0.1:8080/setup). Two things trip up almost everyone on that first real run: a `.env` file and a git remote. Both are covered in the gotchas just below.

If you would rather have Claude drive, paste this prompt:

**Deploy with Claude (Docker)**

```text
Read CLAUDE.md and DEPLOY_WITH_CLAUDE.md. From the repository root,
run docker compose up for the sample and check /api/health and /sample
on 127.0.0.1:8080. For my own workspace, ask which sign-in method I want
and walk me through preflight, configure and local bootstrap in one shell.
I'll handle secrets privately. Never read or print them. Keep volumes intact.
```

### Set up your own Docker workspace

This is condensed from [the three setup steps](DEPLOY_WITH_CLAUDE.md). Each step prints one expected line, shown as a comment, so you always know whether it worked.

**You need:** Docker Engine 24 or later with Compose v2, Node 24 with npm, git and Terraform 1.9 or later, plus about 4 GB of free memory. Terraform is needed even locally because preflight validates the AWS module offline. Full requirements are in [Self-hosting](docs/SELF_HOSTING.md#requirements).

**Three gotchas to know before you start:**

1. **Do not create a `.env` file.** `.env.example` is a list of setting names, not a template to copy. Preflight, configure and bootstrap all refuse to run if a `.env` file exists in the tree. Settings come from your shell environment, loaded from your secret manager.
2. **The checkout must have no git remote.** Preflight stops with `Review requires an isolated repository` if `git remote` prints anything. If you cloned the repository, run `git remote remove origin` in that local copy. A release archive without `.git` skips this check.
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

## Locking it down and running repeatable audits

Getting it running is the easy part. Before you put real access lists and contracts in it, you will want to know how it is built, how to harden it and how audits actually flow through it. Here is the short version.

### Architecture and security at a glance

A small stack you can read in an afternoon. The full picture is in [Architecture](docs/ARCHITECTURE.md) and [Threat model](docs/THREAT_MODEL.md).

| Service | What it does |
| --- | --- |
| `web` | Serves the SPA with CSP and security headers, proxies `/api`, `/sso` and `/scim`. The only service with a published port, bound to `127.0.0.1` |
| `api` | Authorization, roles, sessions, OIDC and SAML, SCIM, setup, sampling, packs, invites, Trust Center, encrypted export |
| `worker` | Runs the read-only automated checks every minute, keeps control test history and opens drift actions |
| `postgres` | PostgreSQL 17 with three tables: `tenant_keys`, `records` and `transient` |
| `store` | SeaweedFS locally, or S3 with KMS default encryption on AWS. Objects are sealed by the app before they arrive |
| `init` | Local only. Generates the tenant id, local wrapping key and service passwords into named volumes, with no network |

**Tenant isolation.** Every table has row level security enabled and forced, matching rows to `current_setting('app.tenant')`. Each database call runs in a transaction that sets `app.tenant` first, the app role has no BYPASSRLS, and lint fails if a migration adds a table without these policies ([ADR 0003](docs/adr/0003-tenant.md)).

**Envelope encryption.** Records are sealed with AES-256-GCM under a per-tenant data key, with authenticated data binding tenant, kind, record id and key version, so a ciphertext copied elsewhere fails to open. Data keys are wrapped by AWS KMS or a 32 byte local key in its own volume. Contact fields get an HMAC blind index for lookups without decrypting ([ADR 0002](docs/adr/0002-envelope.md)). Sessions live in Postgres keyed by an HMAC of the token.

**CSK1 encrypted archives.** Exports are `.cskx` files: a version tag, a salt and authenticated ciphertext under a scrypt key from a per-export passphrase. Sessions, invites, directory accounts and wrapping keys stay behind ([Archive format](docs/ARCHIVE_FORMAT.md)).

**No phone-home telemetry.** No usage analytics or error reporting that contacts CISOKit.

**A minimal runtime image.** The final stage is `FROM scratch`: Node, the musl loader, the C++ runtime, CA certificates, production dependencies and the app, with no shell or package manager, running as `USER 1000:1000`. Compose adds a read-only root filesystem, `cap_drop: [ALL]`, `no-new-privileges`, process limits and internal-only `database` and `evidence` networks. Base images are pinned by digest.

Before you invite anyone, work through the [hardening checklist](docs/HARDENING.md). It is the difference between a demo and a system you can defend.

### Enterprise lifecycle tools

For day-two operations, use the lifecycle tools from the repository root. Supply credentials through the protected operator environment and review each command's help before use.

- `./cisokit-setup` prepares instance configuration.
- `./cisokit-doctor` checks configuration and instance readiness.
- `./cisokit-upgrade --to v1.2.3 --dry-run` prints the upgrade plan. Execution is disabled in this release.
- `./cisokit-restore-drill` decrypts and integrity-checks a backup. For a full restore use `scripts/restore-local.ps1`.

The operator controls upgrades and production deployment. Check the scripts for supported options and exit status.

On Windows, use `Unblock-File .\cisokit-doctor.ps1` if the download is blocked, then run `powershell -ExecutionPolicy Bypass -File .\cisokit-doctor.ps1`.

### Production TLS

For production, combine `docker-compose.yml` with `docker-compose.prod.yml` and set `PUBLIC_DOMAIN` to the public hostname. Caddy obtains a public certificate automatically. If you run an internal enterprise certificate authority instead, set `CADDY_TLS_DIRECTIVE` to `tls internal` and trust that authority on client devices. Either way, provide DNS and network access before starting the proxy.

### SIEM streaming

Your SOC will want the audit trail. Set `SIEM_AUDIT_STDOUT=on` to stream structured JSON audit events to container stdout. An optional HTTPS webhook uses `SIEM_WEBHOOK_URL` and `SIEM_WEBHOOK_SECRET`; protect the secret in the operator environment. In System, administrators can use Instance Security & Lockdown to review readiness and remediation steps.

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

**Moving between them.** You can move a Self-Hosted workspace to CISOKit Cloud in three steps: export a migration bundle from System health or with the export command, preview it in your Cloud workspace, then confirm the import. See [Move from Self-Hosted to CISOKit Cloud](docs/MIGRATE_TO_CLOUD.md) for the full walkthrough. The software never transfers an archive for you. Opening a hosting link sends only `from` (the page it came from) and `v` (the release), and only when `MANAGED_HOSTING_URL` is set. [Hosting and migration](docs/MANAGED_HOSTING.md) has the questions to ask before any handoff.

## License and support

CISOKit is source-available and free to self-host under the [PolyForm Shield License 1.0.0](LICENSE). You may use, copy, modify and share it for any purpose that does not compete with CISOKit, including running it inside a for-profit business. What you may not do is use it to provide a product or service that competes with CISOKit. This summary is not the license. If it differs from [LICENSE](LICENSE), LICENSE controls. See [LICENSE_FAQ.md](LICENSE_FAQ.md) for examples, and ask us at licensing@cisokit.com if your use is not covered.

Required notices and third-party attributions are in [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). Keep them with any copy you distribute. Third-party components stay under their own licenses.

CISOKit helps you prepare for audits and organize evidence. It does not provide legal advice or an accredited audit.

Outside code contributions are paused for now. See [CONTRIBUTING.md](CONTRIBUTING.md).

If you find a security issue, please report it through the [security policy](SECURITY.md) rather than in public.

### Documentation map

Every guide is plain Markdown. Most also open under Help inside CISOKit. The [documentation hub](docs/README.md) organizes them by role.

| Guide | What it covers |
| --- | --- |
| [Deploy with Claude](DEPLOY_WITH_CLAUDE.md) | Go from a clean checkout to a verified instance in three steps |
| [Self-hosting](docs/SELF_HOSTING.md) | Install, finish first run and look up every setting |
| [Administrator guide](docs/ADMIN_GUIDE.md) | Run the workspace day to day |
| [Working in CISOKit](docs/WORKSPACE.md) | Learn the daily flows |
| [Data model](docs/DATA_MODEL.md) | Record kinds, fields and storage |
| [Access matrix](docs/ACCESS_MATRIX.md) | What each of the five roles can read and change |
| [Integrations](docs/INTEGRATIONS.md) | Cloud, directory, code hosting and CRM sources |
| [Sign-in and directory setup](docs/SSO_SETUP.md) | Okta, Google Workspace or Microsoft Entra ID over OIDC or SAML, plus SCIM |
| [Architecture](docs/ARCHITECTURE.md) | Services, request flow and keys |
| [Threat model](docs/THREAT_MODEL.md) | Trust boundaries, STRIDE threats, search privacy |
| [Hardening checklist](docs/HARDENING.md) | Lock it down before admitting staff |
| [Operator runbook](docs/RUNBOOK.md) | Deploy, roll back, fix problems, key maintenance |
| [Move from Self-Hosted to CISOKit Cloud](docs/MIGRATE_TO_CLOUD.md) | Export, review and import your workspace |
| [Backup and disaster recovery](docs/BACKUP_AND_DR.md) | Protect data and keys, rehearse a restore |
| [Upgrade and maintenance](docs/UPGRADE.md) | Test, apply and roll back a release |
| [AWS deployment kit](docs/TERRAFORM.md) | What the Terraform module creates and the operator sequence |
| [Archive format](docs/ARCHIVE_FORMAT.md) | What a CSK1 export contains and how it is verified |
| [Search records and guides](docs/SEARCH_AND_DOCS.md) | Find anything with Ctrl+K |
| [Hosting and migration](docs/MANAGED_HOSTING.md) | Compare editions and prepare a migration file |
| [Practitioner guides](docs/guides/) | Twelve task guides, from first Setup to the Trust Center |
| [Decision records](docs/adr/README.md) | Why the core designs were chosen |
| [Security policy](SECURITY.md) | Report a vulnerability |
