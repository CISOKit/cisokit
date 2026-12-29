/**
 * Share record fields, choices and routes between the browser and server.
 * The API must authorize submitted changes independently of the choices shown
 * in the UI. Stored field names also travel in portable archives.
 */
import { questionnaireTemplate, requirementTitles } from "./catalog.mjs";
import { policyTypes } from "./libraries.mjs";

// Field keys are part of the CSK1 export format. Add new keys; never rename existing ones.
export const sections = {
  controls: ["Controls", "Owner", "Test procedure", "Test result", "Status", "Cadence days"],
  "evidence-vault": ["Evidence Vault", "Owner", "Description", "Control", "Tags", "Cadence days"],
  "evidence-mapping": ["Evidence Mapping", "Evidence", "Control", "Rationale"],
  "control-crosswalk": ["Control Crosswalk", "Control", "Requirement", "Rationale"],
  policies: ["Policies", "Owner", "Policy text", "Review state", "Review date",
    // Lifecycle fields. All optional so earlier records stay valid. Approver is the named sign off email.
    "Approver", "Classification", "Policy type", "Review frequency"],
  vendors: [
    "Vendor risk",
    "Public subprocessor",
    "Owner",
    "Contact email",
    "Questionnaire",
    "Questionnaire response",
    ...questionnaireTemplate.map((_, i) => "Answer " + (i + 1)),
    "Questionnaire status",
    "Tier",
    "Decision",
    "Review date",
  ],
  risks: [
    "Risk register",
    "Owner",
    "Treatment",
    "Response",
    "Likelihood",
    "Impact",
    "Residual likelihood",
    "Residual impact",
    "Review date",
    // Optional comma separated control record IDs that reduce this risk.
    "Mitigating controls",
    // Enterprise register fields. All optional so earlier records stay valid.
    "Description",
    "Category",
    "Risk tier",
    // Optional risk record ID on a broader tier.
    "Parent risk",
    "Priority",
    "Risk source",
    "Treatment owner",
    // Remediation deadline, independent of the review schedule.
    "Remediation due date",
    "Review frequency",
    "Acceptance rationale",
    "Acceptance expiry",
    "Transferred to",
    // Optional comma separated evidence record IDs that support the assessment.
    "Linked evidence",
  ],
  actions: ["Remediation", "Owner", "Due date", "Status", "Verification"],
  audits: ["Audit Manager", "Auditor email", "Scope", "Control", "Frequency", "Due date", "Period start", "Period end", "prior_audit_id"],
  auditor: [
    "Auditor Portal",
    "Auditor email",
    "Audit",
    "Evidence request",
    "Sample",
    "Method",
    "Response",
    "Status",
    // Optional date the auditor expects a response by.
    "Due date",
  ],
  access: ["Access reviews", "Reviewer", "Account", "System", "Decision", "Exception"],
  assets: ["Assets", "Owner", "Location", "Status"],
  people: ["People", "Email", "Team", "Status"],
  trust: ["Trust Center", "Audience", "Statement", "Approved email", "Readers", "Control"],
  "trust-requests": ["Trust Center requests", "Email", "Reason", "Status"],
  integrations: ["Integrations", "Owner", "System", "Review date"],
};
// Records the worker and API write that people read but never edit through the generic form.
export const derived = ["evidence-versions", "snapshot", "observations", "control-tests", "acknowledgements", "events", "collection-playbooks",
  // Immutable published policy versions and acknowledgement campaigns, written only by the policy routes.
  "policy-versions", "policy-campaigns"];
// Kinds an editor may not change. Admins only.
export const adminKinds = ["audits", "auditor", "trust", "trust-requests", "integrations"];
export { presets as providers, requiredConfig } from "./sso-presets.mjs";
export const levels = ["Very Low", "Low", "Medium", "High", "Very High"];
export const singleton = "00000000-0000-4000-8000-000000000001";
export const release = "0.2.0-rc.2";
// Friction points where the hosting prompt may appear. At most one prompt renders per page.
export const frictions = ["backups", "keys", "sso", "upgrade", "health", "support", "export"];

export const sampleRoutes = {
  overview:"overview", controls:"controls", evidence:"evidence-vault", mapping:"evidence-mapping",
  crosswalk:"control-crosswalk", policies:"policies", vendors:"vendors", risks:"risks",
  audits:"audits", access:"access", actions:"actions", trust:"public"
};

export const routes = [
  "overview",
  // Staff queue of open work across modules. Client route only; it adds no record kind.
  "my-items",
  // Sealed board snapshots and their reports. Client route only; the API stores its own record kinds.
  "board-reports",
  // Guided tabletop exercises and their after-action reports. Client route only; the API stores its own record kinds.
  "tabletop",
  "policy-monitoring",
  // Owner-grouped year-over-year evidence and reproduce guides. Client route only; the API stores its own record kinds.
  "owner-evidence",
  "setup",
  ...Object.keys(sections),
  "system",
  "hosting",
  "help",
  "public",
];
export const requirements = requirementTitles;
export const choices = {
  "Public subprocessor": ["No", "Yes"],
  Readers: ["Named reader", "Every approved reader"],
  "Test result": ["Not run", "Passed", "Failed", "Error"],
  "Review state": ["Draft", "In review", "Approved"],
  Requirement: requirements,
  Decision: ["Pending", "Approved", "Rejected"],
  "Questionnaire status": ["Not sent", "Sent", "Responded", "Reviewed"],
  Tier: ["Low", "Medium", "High", "Critical"],
  Response: ["Mitigate", "Accept", "Transfer", "Avoid"],
  Frequency: ["Annual", "Quarterly", "Monthly", "Weekly", "Daily", "Many per day"],
  Category: ["Operational", "Information security", "Privacy", "Compliance", "Technology", "Third party",
    "Financial", "Strategic", "Reputational", "People", "Legal", "Physical"],
  // Risk hierarchy from the most specific record to the broadest.
  "Risk tier": ["Finding", "Theme", "Business risk"],
  Priority: ["Low", "Medium", "High", "Critical"],
  "Risk source": ["Risk assessment", "Audit finding", "Control test", "Incident", "Vendor review",
    "Business impact analysis", "Self identified"],
  "Review frequency": ["Monthly", "Quarterly", "Semiannual", "Annual"],
  // Policy document handling label and the type that links a policy to baseline requirements.
  Classification: ["Public", "Internal", "Confidential", "Restricted"],
  "Policy type": policyTypes.map(t => t.type),
};
// Optional choice fields accept an empty value so records saved before the field existed stay editable.
export const optionalChoices = [
  "Public subprocessor",
  "Readers",
  "Questionnaire status",
  "Tier",
  "Response",
  "Frequency",
  "Residual likelihood",
  "Residual impact",
  "Category",
  "Risk tier",
  "Priority",
  "Risk source",
  "Review frequency",
  "Classification",
  "Policy type",
];

// Links release checks to the product routes they exercise.
export const capabilities = [
  {"item": "controls", "points": 2, "routes": ["controls"], "kinds": ["controls", "control-tests"], "api": ["POST /api/cloud/check"], "tests": ["grc.test.mjs: updates bound controls, keeps history and raises drift once"], "e2e": ["onboarding with starter content", "idp choice preview", "control drawer history", "exception partial coverage"]},
  {"item": "evidence", "points": 3, "routes": ["evidence-vault", "evidence-mapping", "system"], "kinds": ["evidence-vault", "evidence-mapping", "observations", "snapshot"], "api": ["GET /api/file/:id"], "tests": ["grc.test.mjs: counts evidence linked through Evidence Mapping"], "e2e": ["restore drill","evidence re-upload version","recorded collector drift"]},
  {"item": "crosswalk", "points": 2, "routes": ["control-crosswalk"], "kinds": ["control-crosswalk"], "api": ["GET /api/coverage"], "tests": ["grc.test.mjs: maps one control to every requirement it is linked to"], "e2e": ["crosswalk views"]},
  {"item": "policies", "points": 2, "routes": ["policies"], "kinds": ["policies", "acknowledgements", "history"], "api": ["POST /api/acknowledge"], "tests": ["release.test.mjs: two approvals exclude the author and duplicate operator"], "e2e": ["policy revisions and approval trail", "current policy acknowledgement"]},
  {"item": "vendors", "points": 2, "routes": ["vendors"], "kinds": ["vendors"], "api": ["POST /api/vendors/:id/questionnaire"], "tests": ["release.test.mjs: imports by exact question, preserves earlier rounds and derives review state"], "e2e": ["vendor questionnaire and incomplete review rejection","subprocessor title opt-in and withdrawal"]},
  {"item": "risks", "points": 2, "routes": ["risks"], "kinds": ["risks"], "api": ["POST /api/data/:kind"], "tests": ["release.test.mjs: validates risk levels and treatment options"], "e2e": ["risk heatmap", "risk treatment and residual score"]},
  {"item": "audit", "points": 3, "routes": ["audits", "auditor"], "kinds": ["audits", "auditor", "audit-samples"], "api": ["GET /api/pack/:id"], "tests": ["grc.test.mjs: records the seed, population digest and method"], "e2e": ["auditor invite, scope and revocation","audit readiness panel"]},
  {"item": "access", "points": 2, "routes": ["access", "assets", "people"], "kinds": ["access", "assets", "people"], "api": ["POST /api/access/campaign"], "tests": ["workflows.test.mjs: creates one pending entry per active person without an open review"], "e2e": ["access review campaign"]},
  {"item": "trust", "points": 2, "routes": ["trust", "trust-requests", "public"], "kinds": ["trust", "trust-requests", "invites"], "api": ["GET /api/public/status"], "tests": ["workflows.test.mjs: walks request, approval, guest invite, scoped reading and revocation"], "e2e": ["NDA request approval"]},
];

export const COMPLIANCE_DISCLAIMER = "CISOKit is a compliance readiness and evidence workflow tool, not legal advice, an accredited audit, or a formal certification.";
