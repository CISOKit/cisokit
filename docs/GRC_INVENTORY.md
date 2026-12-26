# CISOKit GRC inventory

The table maps the original hosted components to this isolated source package. Only selected shared primitives, helpers and contracts are present here. The local route allowlist lives in selfhost/model.mjs and src/selfhost/main.tsx. The self-host interface has smaller record workflows. No hosted table, auth or edge endpoint is exposed. Existing framework-specific copy and production calibration require review before any further port.

| Existing code | Local path | This build | Remaining port |
| --- | --- | --- | --- |
| ControlNarratives, FrameworkControls | /controls | Owner, procedure, status, assigned test runs with evidence and notes, cadence and assignment reminders | - |
| EvidenceVault, EvidenceLibrary, ConnectedEvidence | /evidence-vault, /evidence-mapping, /overview | Encrypted files, shared cadence helper, evidence and control references, scheduled bucket probe | Broader managed cloud inventory and alert delivery (Cloud only) |
| FrameworkCrosswalk | /control-crosswalk | Saved control to requirement links, coverage rollups and custom CSV or JSON requirement libraries with import preview | - |
| PolicyManager, PolicyBuilder | /policies | Starter drafts, version diffs, one or two approvals, encrypted history, acknowledgements and review reminders | - |
| VendorRisk | /vendors | Inventory, CSV questionnaire rounds, evidence links, reviewer comments and item decisions and review reminders | External supplier sign-in (Cloud only) |
| RiskRegister, POAMTracker | /risks, /actions | Inherent and residual matrices, illustrative likelihood times impact on five levels, Mitigate, Accept, Transfer or Avoid responses, revision bound acceptance approval with expiry, linked mitigation actions with owners and dates, review and due-date reminders | External task sync (Cloud only), quantified dollar loss scoring (Cloud only) |
| AuditCommandCenter, AuditorPortalManager, AuditorWorkspace, AuditorPortalView | /audits, /auditor | Scope, requests, file sampling that can be repeated from the recorded seed and eligible population, scoped comment threads, submission, return with reason, resubmission, acceptance and downloads, print, CSV and scoped administrator packs, engagement switching and seeded CSV ticket sampling | - |
| AccessReview | /access, /assets, /people | Review decisions, owner and roster records, revision-bound attestation and verified removal reconciliation | - |
| TrustCenterManager, TrustCenterPublic | /trust, /public | Public statement projection with monitoring chart, public access request form, email, domain and company rules, optional Salesforce or webhook CRM label, approval with a 30 or 90 day term and statement scope, decline, click-through NDA acknowledgement, expiring, revocable guest invitations, view and download events, staff-only signed NDA vault links and optional new-request webhook | - |
| OnboardingWizard, Integrations | /setup, /integrations | Company, preset selection, login test, storage check, starter controls, mappings and policy drafts | In-app credentials (Cloud only), staff invitations (Cloud only), broader managed cloud inventory (Cloud only) |
| Shared Surface and Stack | /hosting | Comparison, configurable link, encrypted backup and [three-step migration](MIGRATE_TO_CLOUD.md). Export the v2 ZIP and checksum from System health, open Import from Self-Hosted in Cloud Team & Seats, then preview counts and verify the checksum before confirming import | - |

Help includes bundled guides and a keyboard search across guide text and staff-visible record titles, section names and owners. Search does not include files or record bodies.

The original hosted routes are outside the crawler's scope. The route test reads the route list at runtime and also exercises login and invitation acceptance. It does not establish hosted feature parity.

## Overview and audit reporting

Overview lists overdue reviews and work due in the next 14 days. The optional reminder webhook is off by default and requires an administrator to trigger each delivery. The executive summary exports framework coverage, control status, reminders, risks, remediation, vendor tiers and active audit status as Markdown or printable HTML.

Audits can sample sealed evidence or a CSV with a unique id or title per row. The population SHA-256 covers the sorted identifiers. Replay a draw with the recorded seed, sample size and original population. The Audit Pack manifest preserves the selected ticket rows. Keep the original CSV for verification.

Set TRUST_WEBHOOK_URL to an HTTPS endpoint to receive a request ID, audience and timestamp after each public access request. Delivery is off by default and failures do not affect the request. Signed NDA links are visible only to staff.
