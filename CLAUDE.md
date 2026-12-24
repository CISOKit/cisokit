# CISOKit self-host repository guide

Work only in this tree. Read the three .oss planning files and DESIGN_NOTES.md. Tim reviews before any external action. Never deploy, publish, push, send messages, change DNS, rotate keys, read real data or print configuration values. Keep credentials out of files, arguments, traces, screenshots and chat. Stop on a STOP file.

## Deploy

Follow [the three steps](DEPLOY_WITH_CLAUDE.md). Ask the operator to select local, Okta, Google Workspace or Microsoft Entra ID and OIDC or SAML. Only the operator supplies credentials through a protected process environment. See [identity setup](docs/SSO_SETUP.md) and [AWS](docs/TERRAFORM.md). Run `./scripts/bootstrap.ps1 -Target aws` to validate the module and print the operator commands. Never run terraform plan against an account, terraform apply, aws, or the key maintenance tool yourself.

The setup provider selector previews the protocol-specific command. A shell restart requires reloading protected configuration. The AWS module includes eight credential-free plan tests in `deploy/aws/review.tftest.hcl`. Use only the mocked provider for local tests.

## Map

| Path | Purpose |
| --- | --- |
| `selfhost/model.mjs` | Record kinds, fields, choices and the SPA route list (the E2E crawl source) |
| `selfhost/catalog.mjs` | Illustrative requirement library, Essentials controls, ten starter policies, supplier questionnaire |
| `selfhost/api.mjs` | Authorization, roles, invites, setup, sampling, packs, exports, Trust Center requests |
| `selfhost/auth.mjs` | OIDC and SAML adapter with Okta, Google Workspace and Entra ID presets, SCIM 2.0, role resolution |
| `selfhost/db.mjs` | Tenant bound transactions, sessions in Postgres, sign-in lockout, encrypted repository |
| `selfhost/crypto.mjs` | AES-256-GCM with AAD, KMS or local wrapping, blind index HMAC, redacting logger |
| `selfhost/keyring.mjs`, `key-maintenance.mjs` | DEK rotation, KEK rewrap and crypto-shredding (offline operator tool) |
| `selfhost/storage.mjs` | Sealed evidence objects, canary round trip, object listing for rotation and shredding |
| `selfhost/collectors.mjs`, `monitor.mjs`, `worker.mjs` | Continuous evidence checks, control test history and drift actions |
| `selfhost/coverage.mjs`, `sampling.mjs` | Map once satisfy many coverage, reproducible audit sampling |
| `selfhost/search.mjs`, `src/selfhost/Guides.tsx` | Staff search, scoped auditor requests and bundled guides. See [Workspace](docs/WORKSPACE.md) and [Cloud parity](docs/CLOUD_PARITY_UPGRADE_PLAN.md). |
| `src/selfhost/` | React SPA built from shared CISOKit primitives, risk heatmap and evidence helpers |
| `deploy/aws/` | Terraform: optional VPC, ECS Fargate, RDS, S3, KMS, WAF, backups, alarms, migration task |
| `scripts/` | Preflight, configure, bootstrap, restore drill, source checks, release tree, Docker E2E |

## Commands

For local review run `npm ci --ignore-scripts`, `npm run typecheck`, `npm test`, `npm run build` and `npm run lint` (source, copy and IaC checks). Run `npm run review:docker` after local Terraform initialization and caching the pinned Semgrep image from CI. It checks all eight mock plans, packages source, runs unit and browser tests and verifies the running image label against the package digest. Review .local-review/review-run.json and evidence-index.json together. The E2E creates and tears down two unique test projects with synthetic data and writes `.local-review/dogfood.json`. `node scripts/selfhost-release.mjs` writes an allowlisted copy under `.local-review` for packaging review. Review `.local-review` locally. Do not change checks or limits to pass a build.

## Rules

Use synthetic data only. CISOKit brand only. Avoid em and en dashes in UI copy. Standard framework names are allowed in product copy. Exclude proprietary frameworks. Keep production scoring weights out of this package; the risk matrix is illustrative. Server code decides access; the SPA only hides what a role cannot use. Confirm the default role, provider-managed groups, a sign-in test and deactivation before admitting staff.

## Access verification

Run the default Docker test to check reads and empty writes for every record kind as admin, editor, viewer, auditor and guest. Inspect apiRoleChecks in the local dogfood report. The test uses directory fixtures for editor and viewer, real invite redemption for outside roles and a synthetic local operator. SCIM setup validates the digest format and required source networks. Docker checks synthetic provisioning and session revocation for Okta, Entra ID and an operator-managed Google Workspace bridge. Verify provisioning and deactivation separately before admitting staff.

## Local release review

Run node scripts/selfhost-check.mjs --copy-report to classify shipped copy. The authenticated browser test reads routes from selfhost/model.mjs and records health, image ID, screenshots and charts under .local-review. It restores into an isolated second project and intercepts the reserved hosting destination in the browser. Use the default invocation only. Key maintenance is reserved for the operator. For Google Workspace, restrict app assignment before enabling first sign-in provisioning.

Use node selfhost/config-check.mjs after local configuration. It reports missing names only. Never ask for a value in chat. Local bootstrap checks the provider and protocol saved by configure.ps1. The AWS validation path needs no operator credentials.

After changing Okta, Google Workspace or Microsoft Entra ID settings, rerun configure.ps1 or source scripts/configure.sh with the same provider and protocol shown in Setup. Local preflight and bootstrap check the saved provider, protocol and names of admission settings. Recheck default access and group mappings with a test account after any change.

Use the root lockfile for both the build and API. Docker repeats the install offline with development packages omitted. Run the authenticated review to verify policy acknowledgements, risk treatment, directory drift and evidence expiry. Check the sign-in matrix for the directory override and deactivation cases.

On macOS or Linux use sh scripts/preflight.sh, source scripts/configure.sh with the provider and protocol, then sh scripts/bootstrap.sh local. Load ADMIN_HASH from protected configuration before selecting the provider. Use sh scripts/bootstrap.sh aws for validation only. Never run operator maintenance during review.

For audit requests, distinguish sealed mapping receipts from uploaded evidence. Keep the two draw modes separate in the API, pack and portal. Check approval expiry in Risk register and review the Docker report for the synthetic risk and action isolation probe. Run the default review only.
