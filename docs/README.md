# CISOKit documentation

Welcome. Every guide here is plain Markdown that you can read on disk, in your Git viewer or inside the app. Most of them also open under Help in CISOKit, and Search (Ctrl+K, or Cmd+K on macOS) finds their sections alongside your records.

You do not need to read all of this. Find the role below that sounds most like you, start with the first link and follow the trail. If you only have ten minutes, read [the three setup steps](../DEPLOY_WITH_CLAUDE.md) and [Get started](guides/getting-started.md), and you will have a working instance.

Outside this repository: watch the [2:32 walkthrough video](https://cisokit.com/#why-we-did-it), follow the online [how-to guides](https://cisokit.com/how-to), compare [Self-Hosted vs CISOKit Cloud](https://cisokit.com/features), and visit [cisokit.com](https://cisokit.com) for more info.

CISOKit is a readiness and evidence workflow tool, not legal advice, an accredited audit, or a formal certification.

## First-time evaluator

You want to know whether CISOKit fits before you commit any real data. Good instinct. Run it on your laptop with synthetic records and the built-in sample workspace at `/sample`.

1. [Deploy with Claude](../DEPLOY_WITH_CLAUDE.md): preflight, configure, bootstrap. Each step prints one expected line and has a rollback.
2. [Get started](guides/getting-started.md): what each of the eight Setup steps asks for and why.
3. [Working in CISOKit](WORKSPACE.md): the daily flows for controls, evidence, policies, audits, vendors, access, risks and the Trust Center.
4. [Search records and guides](SEARCH_AND_DOCS.md): learn Ctrl+K early. It is the fastest way around the app.
5. [Workspace glossary](guides/glossary.md): the terms you will see everywhere, such as Covered, Partial, Gap and mapping receipt.
6. [Hosting and migration](MANAGED_HOSTING.md): how self-hosting compares with CISOKit Cloud, so you can decide who should operate it.
7. [GRC inventory](GRC_INVENTORY.md): what ships today and what is still being ported. Read this before you promise anything to your leadership.

Two things trip up almost everyone on the first run: do not create a `.env` file (the scripts refuse to run with one), and remove any git remote from your local checkout before preflight. The [main README](../README.md#five-minute-docker-quickstart) explains both.

## Security engineer or administrator

You own the instance. You decide who gets in, what they can do and how the evidence program runs.

| Guide | Use it to |
| --- | --- |
| [Administrator guide](ADMIN_GUIDE.md) | Run the workspace day to day: people, roles, setup, checks and exports |
| [Access matrix](ACCESS_MATRIX.md) | See exactly what admin, editor, viewer, auditor and guest can read and change |
| [Sign-in and directory setup](SSO_SETUP.md) | Connect Okta, Google Workspace or Microsoft Entra ID with OIDC or SAML, set up SCIM and verify deactivation. This is the single identity guide |
| [Okta](OKTA_SETUP.md) | Jump to the Okta sections of the identity guide (kept for old links) |
| [Access and people](guides/access-and-people.md) | Run an access review against the people list |
| [Controls and evidence](guides/controls-and-evidence.md) | Assign owners, link evidence once and read coverage in the crosswalk |
| [Automated checks](guides/integrations-and-ingest.md) | Check a connection, add optional code hosting checks and read coverage |
| [Automated check catalog](guides/automated-checks.md) | See what each starter check reads and what Not run means |
| [Integrations](INTEGRATIONS.md) | Plan cloud, directory, code hosting and CRM connections and the permissions each one needs |
| [Hardening checklist](HARDENING.md) | Lock down network, headers, secrets, keys, identity and the supply chain before inviting staff |

A word of experience: before you admit staff, confirm the default role, the group mappings, a sign-in test with a test account and a deactivation test. Server code decides access, and the interface only hides what a role cannot use, so a mapping mistake is a real access mistake. Google Workspace deserves extra care because it has no native SCIM push to custom apps. Read [Provider parity](SSO_SETUP.md#provider-parity) first.

## Compliance lead or auditor

You care about the program itself: are the controls owned, is the evidence current, and can you hand an auditor exactly what they asked for.

| Guide | Use it to |
| --- | --- |
| [Controls and evidence](guides/controls-and-evidence.md) | Map once, satisfy many: one control counts for every requirement it links to |
| [Written evidence](guides/written-evidence.md) | Decide what a reviewer can see before sealing a written statement |
| [Policy versions and approvals](guides/policies.md) | Review and approve a policy version, and track acknowledgements |
| [Vendors and risks](guides/vendors-and-risks.md) | Review suppliers, score risks, read the inherent and residual matrix and track treatment |
| [Audits and auditors](guides/audits-and-auditors.md) | Scope an audit, invite an auditor and export a pack |
| [Run your first audit sample](guides/first-audit-sample.md) | Resolve a blocked draw and verify a pack |
| [Trust Center](guides/trust-center.md) | Publish statements, set allowlist rules and approve, decline or revoke NDA access |
| [Workspace glossary](guides/glossary.md) | Look up the terms used across CISOKit |

If you are the auditor: your invite gives you only the requests and files for your engagement. A mapping receipt shows that a file was linked to a control. It is not the uploaded evidence itself, and CISOKit labels the two separately in the portal and in every pack. Sample draws record their seed and population, so you can check that a draw is reproducible.

## Infrastructure or SRE

You keep it running, backed up and patched. These are the guides you will come back to at 2 a.m., so read them once while things are calm.

| Guide | Use it to |
| --- | --- |
| [Self-hosting CISOKit](SELF_HOSTING.md) | Install, finish first run and look up every environment setting |
| [Operator runbook](RUNBOOK.md) | Deploy, roll back, fix common problems and run key maintenance |
| [Move from Self-Hosted to CISOKit Cloud](MIGRATE_TO_CLOUD.md) | Export, review and import your workspace |
| [Backup and disaster recovery](BACKUP_AND_DR.md) | Protect the database, objects and keys, and rehearse a restore |
| [Upgrade and maintenance](UPGRADE.md) | Test a release candidate, apply it and roll back |
| [AWS deployment kit](TERRAFORM.md) | Review what the Terraform module creates and the operator plan, migrate and apply sequence |
| [Archive format](ARCHIVE_FORMAT.md) | Check what a CSK1 encrypted export contains and how its integrity is verified |
| [Hosting and migration](MANAGED_HOSTING.md) | Decide who owns recovery and prepare an encrypted migration file |

The one rule that matters most: keep the named volumes, especially `local`. It holds the tenant id and local wrapping key, and losing it makes every record unreadable. A database dump alone also omits evidence objects and key material, so rehearse the full [restore drill](BACKUP_AND_DR.md#restore-drill) before your first upgrade.

## Architect

You want to know why it is built this way and where the trust boundaries are before you sign off.

| Guide | Use it to |
| --- | --- |
| [Architecture](ARCHITECTURE.md) | Understand the services, request flow, keys, continuous evidence and limits |
| [Data model](DATA_MODEL.md) | See the record kinds, the three Postgres tables and how records are sealed |
| [Threat model](THREAT_MODEL.md) | Review trust boundaries, STRIDE threats and the search privacy tradeoff |
| [Hardening checklist](HARDENING.md) | See the controls an operator applies on top of the defaults |
| [Security policy](../SECURITY.md) | Report a vulnerability and see what has and has not been verified |
| [Cloud parity upgrade plan](CLOUD_PARITY_UPGRADE_PLAN.md) | Follow the staged plan for keeping CISOKit Cloud in step with this edition |

### Architecture decision records

Each record is short and explains the choice, the reasoning and the alternatives we turned down. The index is in [adr/README.md](adr/README.md).

| Record | Decision |
| --- | --- |
| [0001. Serialize evidence collection per tenant](adr/0001-tenant-collection.md) | Why each collection run takes a tenant-scoped advisory lock, so two runs never open duplicate actions |
| [0002. Envelope encryption and rotation](adr/0002-envelope.md) | Random 256-bit tenant data keys, HKDF-derived index keys and why a key change rebuilds both indexes |
| [0003. Tenant isolation](adr/0003-tenant.md) | Set `app.tenant` in every transaction and force row level security on all three tables |
| [0004. Record search](adr/0004-search.md) | Keyed word prefixes for titles and owners, with auditor and guest search limited to their scope |
| [0005. Sessions and sign-in](adr/0005-sessions.md) | Encrypted sign-in flows and sessions in Postgres, with each flow consumed once |
| [0006. Portable recovery](adr/0006-archives.md) | A versioned CSK1 archive that restores through the destination key ring, even with a different wrapping key |
| [0007. Shared behavior](adr/0007-shared.md) | The portable modules listed in `selfhost/shared.mjs`, checked during lint, with illustrative risk calibration |
| [0008. Read-only collectors](adr/0008-collectors.md) | Registered read-only checks that return fixed messages and counts, with signed push ingestion left out for now |
| [0009. Release contents](adr/0009-release.md) | Package named sources and guides from an allowlist, then scan the resulting tree |

## All twelve practitioner guides

For quick reference, here is every guide in [guides/](guides/) in one list:

1. [Get started](guides/getting-started.md)
2. [Controls and evidence](guides/controls-and-evidence.md)
3. [Automated check catalog](guides/automated-checks.md)
4. [Automated checks: integrations and ingest](guides/integrations-and-ingest.md)
5. [Written evidence](guides/written-evidence.md)
6. [Policy versions and approvals](guides/policies.md)
7. [Vendors and risks](guides/vendors-and-risks.md)
8. [Audits and auditors](guides/audits-and-auditors.md)
9. [Run your first audit sample](guides/first-audit-sample.md)
10. [Access and people](guides/access-and-people.md)
11. [Trust Center](guides/trust-center.md)
12. [Workspace glossary](guides/glossary.md)

## Release review and planning

These are for maintainers and reviewers checking a release candidate. They do not open under Help.

| Guide | Use it to |
| --- | --- |
| [Release notes](RELEASE_NOTES.md) | See what the 0.2.0 release candidate includes, how to install it and its known limits |
| [Gaps triage](GAPS_TRIAGE.md) | See which open items block the release candidate, which are accepted limits and where each is documented |
| [Self-host verification](SELF_HOST_REVIEW.md) | Read the latest local gate and browser drill results |
| [Open-core release and sync](OPEN_CORE_SYNC.md) | Prepare and verify the public snapshot |
| [Changelog](../CHANGELOG.md) | See what changed in each release candidate |

When you check the authenticated browser run, compare the route list, restore drill and tenant isolation results with the same build's evidence index. A signed-out visit only checks public navigation. Confirm the source digest in `e2e-flows.json` matches the review before relying on its restore or access results.

## Not documentation

`docs/ollama-drafts/`, `docs/xai-reviews/`, `docs/claude-design/` and `docs/design/` hold machine drafts, review notes and design working papers. They can be out of date or wrong, and they are excluded from the image and the release copy. When a draft disagrees with a guide listed above, the guide and the code win.

## Example: find the restore drill

1. Open Help in CISOKit, or open [Backup and disaster recovery](BACKUP_AND_DR.md) here.
2. Press Ctrl+K and type `restore`.
3. Under Guides, open Backup and disaster recovery. Use the section links to jump to Restore drill.
