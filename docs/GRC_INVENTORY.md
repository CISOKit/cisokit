# CISOKit GRC inventory

[Set up outbound email](EMAIL_SETUP.md) for optional notifications and local operator recovery. Email is off by default.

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

Scheduled and in-progress tests appear in reminders when due within 14 days or overdue. An assignment replaces the cadence reminder for the same control and date. Scheduling a run leaves the last completed result unchanged.

## Engagements and sampling

An auditor signed in through a group can switch between audits assigned to their email. An invitation covers just one audit, even if the email has other assignments. The portal shows requests, progress and sample metadata for the selected engagement. Only administrators can export packs. Closing an audit ends sampling, new invitations, discussion and review changes. Existing records remain readable.

For ticket sampling, upload a UTF-8 CSV up to 1 MiB with at most 5,000 data rows and 32 columns. Use a unique, nonempty id per row. If the id column is absent, title becomes the identifier. The pack includes every identifier and the full selected rows. Use opaque identifiers and remove sensitive columns before uploading.

The population SHA-256 covers sorted identifiers joined with line breaks. It does not verify other cell values. Keep the original CSV and use the recorded sample size and seed to repeat a draw while the audit is open.

## Security Questionnaires

Administrators and editors can open Security Questionnaires on /vendors or follow the link from /trust. Choose Core SaaS, Access and identity, Data and cloud security, Incident response and continuity or a customer CSV. Each run captures references to matching workspace records at generation time. Check the current records again before sharing an older reply.

Only approved replies appear in CSV and Markdown downloads. Encrypted CSK1 backups and Cloud migration ZIPs include saved runs, draft text and approval details in questionnaire-runs. Protect these exports as confidential. A local CSK1 restore reopens all replies as drafts. Review and approve them again before sharing.

## Custom libraries and Trust Center

Administrators can preview and import up to 1,000 requirements per library from a CSV or JSON array up to 1 MiB. Each entry needs a unique code, title and description. Administrators and editors can map these requirements to existing controls. Built-in mappings stay separate.

On /trust, administrators can link an uploaded vault file to a request as its signed NDA. Only staff can see this link. Linking a document does not approve access or replace the guest acknowledgement.

Set TRUST_WEBHOOK_URL to a public HTTPS endpoint to receive a request ID, the fixed audience label and a timestamp after each public access request. An empty setting disables delivery. Failures do not affect the request. CRM lookups and reminder delivery have separate settings.

Encrypted CSK1 backups and version 2 Cloud migration ZIPs use the existing record kinds for assignments, samples, libraries, mappings and NDA links. The migration ZIP includes decrypted evidence. Protect it during storage and transfer.

## BYO Enterprise AI

**Advisory only: human review required**

AI is off by default. Leave `AI_PROVIDER`, `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` and `QUESTIONNAIRE_LLM_URL` empty for zero AI egress. Drafting and matching run locally. Only an explicit request from an admin or editor can start inference. Choose `openai` or `anthropic` with a model and key, or `openai-compatible` with a model and explicit base URL. Compatible servers may omit the key.

On Overview, ask Program Advisor about coverage gaps, overdue reminders, failing or untested controls, stale evidence and top risks by inherent score. In Evidence Vault, select a control and choose **Review evidence quality**. The review includes the control test procedure and up to 10 linked evidence records with titles, descriptions, dates and status fields. It cannot verify file contents. Neither action changes records. In Security Questionnaires, polish can adjust wording before editing. Invalid wording restores the deterministic draft. Only human-approved replies can be exported.

The provider receives selected text and counts. Evidence files stay local. Redaction filters recognizable credentials and email addresses but can miss sensitive text. Keep secrets out of questions, titles, test procedures and descriptions. Questionnaire polish sends only recognized topic words and control statuses. A configured `QUESTIONNAIRE_LLM_URL` takes precedence for polish and uses its existing optional `QUESTIONNAIRE_LLM_MODEL`.

Workspace events record `ai.review_evidence`, `ai.advisor` and `ai.questionnaire_polish` with actor, target, provider, model and outcome. Prompts and answers stay out of the audit trail.
