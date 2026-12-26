# CISOKit GRC inventory

The table maps the original hosted components to this isolated source package. Only selected shared primitives, helpers and contracts are present here. The local route allowlist lives in selfhost/model.mjs and src/selfhost/main.tsx. The self-host interface has smaller record workflows. No hosted table, auth or edge endpoint is exposed. Existing framework-specific copy and production calibration require review before any further port.

| Existing code | Local path | This build | Remaining port |
| --- | --- | --- | --- |
| ControlNarratives, FrameworkControls | /controls | Owner, procedure, status and test reminders | Assigned test runs |
| EvidenceVault, EvidenceLibrary, ConnectedEvidence | /evidence-vault, /evidence-mapping, /overview | Encrypted files, shared cadence helper, evidence and control references, scheduled bucket probe | Broader cloud inventory and alert delivery |
| FrameworkCrosswalk | /control-crosswalk | Saved control to requirement links and coverage rollups | Imported requirement libraries |
| PolicyManager, PolicyBuilder | /policies | Starter drafts, version diffs, one or two approvals, encrypted history, acknowledgements and review reminders | - |
| VendorRisk | /vendors | Inventory, CSV questionnaire rounds, evidence links, reviewer comments and item decisions and review reminders | External supplier sign-in |
| RiskRegister, POAMTracker | /risks, /actions | Inherent and residual matrices, illustrative likelihood times impact on five levels, Mitigate, Accept, Transfer or Avoid responses, revision bound acceptance approval with expiry, linked mitigation actions with owners and dates, review and due-date reminders | External task synchronization, quantified loss scoring (Cloud only) |
| AuditCommandCenter, AuditorPortalManager, AuditorWorkspace, AuditorPortalView | /audits, /auditor | Scope, requests, file sampling that can be repeated from the recorded seed and eligible population, scoped comment threads, submission, return with reason, resubmission, acceptance and downloads, print, CSV and scoped administrator packs | Multi-engagement switcher |
| AccessReview | /access, /assets, /people | Review decisions, owner and roster records, revision-bound attestation and verified removal reconciliation | - |
| TrustCenterManager, TrustCenterPublic | /trust, /public | Public statement projection with monitoring chart, public access request form, email, domain and company rules, optional Salesforce or webhook CRM label, approval with a 30 or 90 day term and statement scope, decline, click-through NDA acknowledgement, expiring, revocable guest invitations, view and download events | Signed NDA documents, notification on new requests |
| OnboardingWizard, Integrations | /setup, /integrations | Company, preset selection, login test, storage check, starter controls, mappings and policy drafts | In-app credential management, staff invitations, broader cloud inventory |
| Shared Surface and Stack | /hosting | Comparison, configurable link, encrypted export | Verified managed destination and migration intake |

Help includes bundled guides and a keyboard search across guide text and staff-visible record titles, section names and owners. Search does not include files or record bodies.

The original hosted routes are outside the crawler's scope. The route test reads the route list at runtime and also exercises login and invitation acceptance. It does not establish hosted feature parity.

## Overview and audit reporting

Overview lists overdue reviews and work due in the next 14 days. The optional reminder webhook is off by default and requires an administrator to trigger each delivery. The executive summary exports framework coverage, control status, reminders, risks, remediation, vendor tiers and active audit status as Markdown or printable HTML.

Sampling from uploaded ticket populations remains planned. The current draw uses linked sealed evidence. A pack preserves the selection made at draw time.
