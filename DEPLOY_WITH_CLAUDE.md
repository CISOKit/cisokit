# Deploy CISOKit in three steps

Point Claude at this repository and ask it to follow this page. Each step is one command with one expected result and a rollback. Claude runs the commands on your workstation from the repository root in PowerShell or Bash. It never applies Terraform, changes DNS, pushes images or reads secret values. Your AWS operator runs plan and apply in your own account with the commands from [Prepare AWS](#prepare-aws-for-your-operator).

Before step 2, pick your sign-in: local operator only, Okta, Google Workspace or Microsoft Entra ID, using OIDC or SAML. Load the provider settings into the shell from your secret manager. The names are in [.env.example](.env.example) and each provider has a section in [SSO setup](docs/SSO_SETUP.md). Keep optional directory inventory separate from sign-in. The [Okta inventory guide](docs/SSO_SETUP.md#optional-okta-directory-checks) covers permissions and request volume.

## 1. Check the workstation

```powershell
./scripts/preflight.ps1
```

Expected: `Preflight passed. No AWS resources changed.`

It confirms Docker, Node, npm, Terraform and git are installed, the repository has no remote and no `.env` file, Docker is running, the Compose file is valid, and the Terraform module is formatted and validates offline.

On repeat runs, preflight checks the previously selected provider and protocol. Exit code 3 means the configuration check failed. Reload protected settings in this shell or repeat step 2 to change providers. The report contains missing setting names only, alongside the selected provider, protocol and time.

Rollback: no infrastructure changes. Local files are limited to the provider cache and review reports.

## 2. Choose sign-in and set the operator passphrase

```powershell
./scripts/configure.ps1 -Provider okta -Protocol oidc
```

Use `-Provider local`, `okta`, `google_workspace` or `entra_id`, and `-Protocol oidc` or `saml`. At the hidden prompt, paste a password manager generated passphrase of at least 24 characters. The script stores only a salted scrypt verifier in `ADMIN_HASH` for this shell.

Expected: `Configuration ready for okta in this shell.` with your provider in place of okta.

Rollback: close the shell. The local review folder retains the provider, protocol and names of configured admission settings. Run step 2 again to replace that selection. No credentials are saved there.

## 3. Start and verify

```powershell
./scripts/bootstrap.ps1
```

Expected: `CISOKit healthy on loopback. No AWS resources changed.`

Bootstrap checks the saved provider and protocol against the shell, builds the API image, starts the Compose stack and probes `/api/health`. If it stops, reload protected settings and repeat step 2.

Open http://127.0.0.1:8080, sign in with the passphrase and follow the eight Setup steps: company, sign-in, directory, storage and keys, optional cloud checks, starter program (Essentials controls and policies), admit staff, finish. The [Get started guide](docs/guides/getting-started.md) explains each step. Verify both Overview charts and the time of the first worker check. In Setup, compare the provider and protocol preview with the protected settings from step 2.

Rollback: `docker compose down` stops the stack and keeps all named volumes.

## Before admitting staff

- Confirm the default role and group mappings with a test account.
- Okta or Microsoft Entra ID with SCIM: set `SCIM_SOURCE_CIDRS` to the approved provider networks, confirm the token hash is configured and deactivate a test user.
- Google Workspace: this is not turnkey provisioning. Google Workspace has no native SCIM push to custom apps, and CISOKit does not ship a bridge. Decide first between first sign-in provisioning and a SCIM bridge that your team operates (see [Provider parity](docs/SSO_SETUP.md#provider-parity)). Restrict app assignment before enabling first sign-in provisioning. First sign-in provisioning alone cannot revoke an open session. Use your bridge for prompt revocation, or verify the scheduled directory check separately.

See the [sign-in guide](docs/SSO_SETUP.md) for each provider.

## Prepare AWS for your operator

This is a separate validation run after step 3, not a deployment.

```powershell
./scripts/bootstrap.ps1 -Target aws
```

Expected: `AWS module validated. No AWS resources changed.` It then runs the eight mocked plan tests in `deploy/aws/review.tftest.hcl` and prints the plan, migrate and apply commands for your operator. The tests cover an existing network before migration, a new network after migration, origin validation in a public zone, a missing certificate and zone, the sample workspace switch, missing SCIM networks for Okta and for Microsoft Entra ID, and the Google Workspace bridge. They use no credentials and no account.

The module has 68 resource blocks. Mock tests check zero optional network resources for an existing network and 19 for a new network. Mocked plans cannot catch account-specific problems such as certificate status, service quotas or a missing zone. No plan or apply against a real account has been run as part of this release's review, so the first plan in a new account is the operator's first real test of the module. Work through the [first plan checklist](docs/TERRAFORM.md#before-your-first-plan) before it.

The operator provisions with the service off, fills the runtime secret, supplies the reviewed image by digest, runs the migration task and enables the service after migration succeeds. [Terraform](docs/TERRAFORM.md) lists every input and check.

Rollback on AWS: set `image` back to the previous digest and apply that plan. Never destroy the database, bucket or keys to roll back.

## macOS and Linux

Run from the repository root in Bash or Zsh. Get the tree with `git clone` on the Mac or Linux machine itself. A copy or zip of a Windows working tree can carry Windows line endings, and the shell scripts then fail with `$'\r': command not found`. To check, run `grep -c "$(printf '\r')" scripts/*.sh`; every count should be 0. To repair a copied tree, run `perl -pi -e 's/\r$//' scripts/*.sh` and check again. Load ADMIN_HASH and any provider settings from your protected environment. Use a salted verifier generated by selfhost/operator.mjs. Never paste a passphrase into a command.

| Step | Command | Expected |
| --- | --- | --- |
| 1 | `sh scripts/preflight.sh` | `Preflight passed. No AWS resources changed.` |
| 2 | `source scripts/configure.sh google_workspace oidc` | `Configuration ready in this shell.` |
| 3 | `sh scripts/bootstrap.sh local` | `CISOKit healthy on loopback. No AWS resources changed.` |

In step 2, substitute local, okta or entra_id, and saml for SAML. Set SSO_JIT explicitly for Google Workspace. The same rollbacks apply.

`sh scripts/bootstrap.sh aws` runs `terraform validate` only and prints `Validation only.` followed by a pointer to the Terraform guide. Run it after preflight, which initializes the module. To run the eight mocked plans on macOS or Linux, use `terraform -chdir=deploy/aws test`.
