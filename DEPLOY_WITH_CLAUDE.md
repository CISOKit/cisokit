# Deploy CISOKit with Claude

By the end of this guide you will have a CISOKit workspace running on loopback, signed in with your own operator passphrase, health checked and ready for the eight Setup steps. If AWS is your target, you will also have an offline-validated Terraform module and a checklist your operator can follow.

On timing: with cached images the sample tour is up in under 2 minutes, and the first download and build take longer. The three setup steps are one sitting at the keyboard, a bit longer if you are wiring up single sign-on for the first time and still gathering provider settings.

New to CISOKit? The [2:32 walkthrough video](https://cisokit.com/#why-we-did-it) shows the product first, the online [how-to guides](https://cisokit.com/how-to) cover these same steps, and [cisokit.com](https://cisokit.com) has more info.

Choose Docker Compose for a workstation or VPS, or [prepare AWS for your operator](#prepare-aws-for-your-operator). You can check the Terraform module independently of Docker.

## Try Docker Compose

Start with the sample. It is the quickest way to see what you are about to deploy. From the repository root with Docker Compose v2 running:

```sh
docker compose up
```

Open the [sample workspace](http://127.0.0.1:8080/sample) for a read-only tour with synthetic data. No sign-in needed. On a VPS, forward port 8080 with `ssh -N -L 8080:127.0.0.1:8080 user@your-vps` from your laptop. Compose listens on loopback.

If you want Claude to walk you through it, paste this prompt:

**Deploy with Claude (Docker)**

```text
Read CLAUDE.md and DEPLOY_WITH_CLAUDE.md. From the repository root,
run docker compose up for the sample and check /api/health and /sample
on 127.0.0.1:8080. For my own workspace, ask which sign-in method I want
and walk me through preflight, configure and local bootstrap in one shell.
I'll handle secrets privately. Never read or print them. Keep volumes intact.
```

## Set up your own workspace

Once you have seen the sample, stop the tour with Ctrl+C. Use the same PowerShell session for all three steps below. For Bash or Zsh, follow [macOS and Linux](#macos-and-linux). Keep credentials in your protected shell and handle hidden prompts yourself.

Before step 2, pick your sign-in: local operator only, Okta, Google Workspace or Microsoft Entra ID, using OIDC or SAML. Load the provider settings into the shell from your secret manager. The names are in [.env.example](.env.example) and each provider has a section in [SSO setup](docs/SSO_SETUP.md). Keep optional directory inventory separate from sign-in. The [Okta inventory guide](docs/SSO_SETUP.md#optional-okta-directory-checks) covers permissions and request volume.

Each step below prints one expected line. If you see it, move on. If you do not, the notes under that step cover what to check and how to roll back.

## 1. Check the workstation

```powershell
./scripts/preflight.ps1
```

Expected: `Preflight passed. No AWS resources changed.`

It confirms Docker, Node, npm, Terraform and git are installed, the repository has no remote and no `.env` file, Docker is running, the Compose file is valid, and the Terraform module is formatted and validates offline.

On repeat runs, preflight checks the previously selected provider and protocol. Exit code 3 means the configuration check failed. Reload protected settings in this shell or repeat step 2 to change providers. The report contains missing setting names only, alongside the selected provider, protocol and time.

Rollback: no infrastructure changes. Local files are limited to the provider cache and review reports.

With the workstation confirmed, the next step tells CISOKit how people will sign in.

## 2. Choose sign-in and set the operator passphrase

```powershell
./scripts/configure.ps1 -Provider okta -Protocol oidc
```

Use `-Provider local`, `okta`, `google_workspace` or `entra_id`, and `-Protocol oidc` or `saml`. At the hidden prompt, paste a password manager generated passphrase of at least 24 characters. The script stores only a salted scrypt verifier in `ADMIN_HASH` for this shell.

Expected: `Configuration ready for okta in this shell.` with your provider in place of okta.

Rollback: close the shell. The local review folder retains the provider, protocol and names of configured admission settings. Run step 2 again to replace that selection. No credentials are saved there.

Your shell now holds the sign-in choice and the passphrase verifier. Stay in this same shell for the last step, which builds and starts everything.

## 3. Start and verify

```powershell
./scripts/bootstrap.ps1
```

Expected: `CISOKit healthy on loopback. No AWS resources changed.`

Bootstrap checks the saved provider and protocol against the shell, builds the API image, starts the Compose stack and probes `/api/health`. If it stops, reload protected settings and repeat step 2.

Open http://127.0.0.1:8080, sign in with the passphrase and follow the eight Setup steps: company, sign-in, directory, storage and keys, optional cloud checks, starter program (Essentials controls and policies), admit staff, finish. The [Get started guide](docs/guides/getting-started.md) explains each step. Verify both Overview charts and the time of the first worker check. In Setup, compare the provider and protocol preview with the protected settings from step 2.

Rollback: `docker compose down` stops the stack and keeps all named volumes.

That is the workspace up and running. Before anyone else signs in, take a few minutes on the checks below.

## Before admitting staff

- Confirm the default role and group mappings with a test account.
- Okta or Microsoft Entra ID with SCIM: set `SCIM_SOURCE_CIDRS` to the approved provider networks, confirm the token hash is configured and deactivate a test user.
- Google Workspace: this is not turnkey provisioning. Google Workspace has no native SCIM push to custom apps, and CISOKit does not ship a bridge. Decide first between first sign-in provisioning and a SCIM bridge that your team operates (see [Provider parity](docs/SSO_SETUP.md#provider-parity)). Restrict app assignment before enabling first sign-in provisioning. First sign-in provisioning alone cannot revoke an open session. Use your bridge for prompt revocation, or verify the scheduled directory check separately.

See the [sign-in guide](docs/SSO_SETUP.md) for each provider.

## Prepare AWS for your operator

If AWS is your target, this section gets the Terraform module checked offline and hands your operator a clear sequence. Nothing here touches a real account. You can paste this prompt:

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

For a scripted check, run the following in PowerShell or use `sh scripts/bootstrap.sh aws` on macOS or Linux. Both scripts initialize with the backend disabled and lock file read-only, validate and run the mock tests.

```powershell
./scripts/bootstrap.ps1 -Target aws
```

Expected: `AWS module validated. No AWS resources changed.` It then runs the eight mocked plan tests in `deploy/aws/review.tftest.hcl` and prints the plan, migrate and apply commands for your operator. The tests cover an existing network before migration, a new network after migration, origin validation in a public zone, a missing certificate and zone, the disabled AWS sample workspace, missing SCIM networks for Okta and for Microsoft Entra ID, and the Google Workspace bridge. They use no credentials and no account.

A word of caution from experience: mocked plans are a good first gate, not the last one. The module has 70 resource blocks. Mock tests check zero optional network resources for an existing network and 19 for a new network. Mocked plans cannot catch account-specific problems such as certificate status, service quotas or a missing zone. No plan or apply against a real account has been run as part of this release's review, so the first plan in a new account is the operator's first real test of the module. Work through the [first plan checklist](docs/TERRAFORM.md#before-your-first-plan) before it.

Once the checks pass, the hand-off to your operator looks like this. The operator starts with `enable_service=false`, provisions the database roles and schema, fills `runtime_secret` in Secrets Manager and publishes to `repository_url`. Set `image` to the reviewed digest reference and apply the updated disabled plan. Run a reviewed revision of the `migrate_task` family in `cluster` using `private_subnets` and `app_security_group`. Only after exit zero should the operator enable the service. Check both targets before routing traffic to `load_balancer_dns` and verify alerts through `alert_topic`. [Terraform](docs/TERRAFORM.md) lists every input and check.

Rollback on AWS: confirm schema compatibility, then set `image` back to the previous digest and apply that plan. Never destroy the database, bucket or keys to roll back.

## macOS and Linux

The same three steps work in Bash or Zsh. Run from the repository root. Get the tree with `git clone` on the Mac or Linux machine itself. A copy or zip of a Windows working tree can carry Windows line endings, and the shell scripts then fail with `$'\r': command not found`. To check, run `grep -c "$(printf '\r')" scripts/*.sh`; every count should be 0. To repair a copied tree, run `perl -pi -e 's/\r$//' scripts/*.sh` and check again. Load ADMIN_HASH and any provider settings from your protected environment. Use a salted verifier generated by selfhost/operator.mjs. Never paste a passphrase into a command.

| Step | Command | Expected |
| --- | --- | --- |
| 1 | `sh scripts/preflight.sh` | `Preflight passed. No AWS resources changed.` |
| 2 | `source scripts/configure.sh google_workspace oidc` | `Configuration ready in this shell.` |
| 3 | `sh scripts/bootstrap.sh local` | `CISOKit healthy on loopback. No AWS resources changed.` |

In step 2, substitute local, okta or entra_id, and saml for SAML. Set SSO_JIT explicitly for Google Workspace. The same rollbacks apply.

`sh scripts/bootstrap.sh aws` runs the same eight mocked plans as PowerShell. Look for `Success! 8 passed, 0 failed.` followed by `Validation only.` and a pointer to the Terraform guide.

## Enterprise lifecycle

When you move past a single workstation, these tools help with day-two work. The operator can use `./cisokit-setup`, `./cisokit-doctor`, `./cisokit-upgrade --to v1.2.3 --dry-run`, and `./cisokit-restore-drill` for setup, checks, upgrade planning, and archive verification. Upgrade execution is disabled. For a full restore use `scripts/restore-local.ps1`. Review the scripts and available options before running them. Production startup and upgrades remain operator actions.

For production, use `docker-compose.prod.yml` with the base Compose file. Set `PUBLIC_DOMAIN` for Caddy automatic HTTPS, or set `CADDY_TLS_DIRECTIVE` to `tls internal` for an internal certificate authority. Set `SIEM_AUDIT_STDOUT=on` for JSON audit streaming. An optional HTTPS webhook uses `SIEM_WEBHOOK_URL` and `SIEM_WEBHOOK_SECRET` from protected configuration. Administrators can review the Instance Security & Lockdown panel in System.
