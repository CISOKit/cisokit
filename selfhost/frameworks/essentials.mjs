// Illustrative, neutral starter library. It is not a copy of any published standard.
// Operators can map these requirements to their own obligations in the Control Crosswalk.
// selfhost/catalog.mjs re-exports these arrays, so existing imports keep working.

export const requirementCatalog = [
  { id: "REQ-01", title: "Access approval", domain: "Access", text: "Access is approved by an owner before it is granted." },
  { id: "REQ-02", title: "Access removal", domain: "Access", text: "Access is removed promptly when a person leaves or changes role." },
  { id: "REQ-03", title: "Recovery testing", domain: "Resilience", text: "Backups are restored on a schedule and the result is recorded." },
  { id: "REQ-04", title: "Data protection", domain: "Data", text: "Sensitive data is encrypted at rest and in transit." },
  { id: "REQ-05", title: "Supplier review", domain: "Suppliers", text: "Suppliers that handle company data are reviewed before use and on a schedule." },
  { id: "REQ-06", title: "Incident response", domain: "Operations", text: "Incidents are reported, triaged, resolved and reviewed." },
  { id: "REQ-07", title: "Privileged access", domain: "Access", text: "Administrative access is limited, strongly authenticated and reviewed." },
  { id: "REQ-08", title: "Periodic access review", domain: "Access", text: "Owners confirm who has access to each important system on a schedule." },
  { id: "REQ-09", title: "Asset inventory", domain: "Assets", text: "Systems and devices that store company data are listed with an owner." },
  { id: "REQ-10", title: "Change review", domain: "Operations", text: "Production changes are reviewed and approved before release." },
  { id: "REQ-11", title: "Vulnerability management", domain: "Operations", text: "Known weaknesses are found, ranked and fixed within agreed times." },
  { id: "REQ-12", title: "Logging and monitoring", domain: "Operations", text: "Security events are logged, retained and watched." },
  { id: "REQ-13", title: "Security awareness", domain: "People", text: "People learn their security duties when they join and each year." },
  { id: "REQ-14", title: "Policy governance", domain: "Governance", text: "Policies are approved, published and acknowledged by the people they cover." },
  { id: "REQ-15", title: "Risk assessment", domain: "Governance", text: "Risks are identified, scored, treated and reviewed." },
  { id: "REQ-16", title: "Key management", domain: "Data", text: "Encryption keys are protected, rotated and can be destroyed on request." },
  { id: "REQ-17", title: "Secure configuration", domain: "Operations", text: "Cloud and system settings follow an approved secure baseline." },
  { id: "REQ-18", title: "Business continuity", domain: "Resilience", text: "Critical services have a tested plan to keep running or recover." },
  { id: "REQ-19", title: "Storage access boundaries", domain: "Data", text: "Evidence stores block anonymous reads and public sharing through bucket policies and access lists." },
  { id: "REQ-20", title: "Version retention", domain: "Resilience", text: "Evidence stores retain earlier object versions so an operator can undo an accidental overwrite." },
];
export const requirementTitles = requirementCatalog.map((r) => r.title);

// Essentials starter set. `check` names the collector check that tests the control automatically.
export const starterControls = [
  { key: "CTL-ACC-01", title: "Approve access requests", requirements: ["Access approval"], cadenceDays: 90, procedure: "Sample five grants. Compare the owner decision with the role assigned and confirm approval preceded provisioning." },
  { key: "CTL-ACC-02", title: "Remove access at departure", requirements: ["Access removal"], cadenceDays: 30, check: "directory-deactivated", procedure: "Match the departure roster to disabled accounts and investigate sessions that survived the cutoff." },
  { key: "CTL-ACC-03", title: "Review access each quarter", requirements: ["Periodic access review", "Access approval"], cadenceDays: 90, check: "access-review-current", procedure: "Confirm every access review entry from the last campaign has a decision." },
  { key: "CTL-ACC-04", title: "Protect administrator accounts", requirements: ["Privileged access"], cadenceDays: 90, procedure: "Confirm administrator and root accounts use multi-factor sign-in." },
  { key: "CTL-DAT-01", title: "Encrypt stored evidence", requirements: ["Data protection", "Key management"], cadenceDays: 1, check: "instance-sealed", procedure: "Seal and open a canary object with the current data key." },
  { key: "CTL-DAT-02", title: "Rotate encryption keys", requirements: ["Key management"], cadenceDays: 365, check: "key-rotation", procedure: "Confirm automatic rotation is on for customer keys and the data key age is under one year." },
  { key: "CTL-DAT-03", title: "Block public storage", requirements: ["Data protection", "Secure configuration", "Storage access boundaries"], cadenceDays: 1, check: "storage-private", procedure: "Confirm every public access block setting is on for the evidence bucket." },
  { key: "CTL-RES-01", title: "Test a restore", requirements: ["Recovery testing", "Business continuity"], cadenceDays: 30, check: "export-recent", procedure: "Restore the latest encrypted export into an isolated instance and open one evidence file." },
  { key: "CTL-RES-02", title: "Keep storage versioned", requirements: ["Recovery testing", "Version retention"], cadenceDays: 1, check: "storage-versioned", procedure: "Confirm object versioning is enabled on the evidence bucket." },
  { key: "CTL-SUP-01", title: "Review suppliers before use", requirements: ["Supplier review"], cadenceDays: 365, check: "vendors-reviewed", procedure: "Confirm each active supplier has a reviewed questionnaire and a decision." },
  { key: "CTL-OPS-01", title: "Respond to incidents", requirements: ["Incident response"], cadenceDays: 365, procedure: "Run a tabletop exercise and record actions in Remediation." },
  { key: "CTL-OPS-02", title: "Review production changes", requirements: ["Change review"], cadenceDays: 90, procedure: "Sample changes from the period and confirm each had an approval." },
  { key: "CTL-OPS-03", title: "Fix known weaknesses", requirements: ["Vulnerability management"], cadenceDays: 30, check: "actions-overdue", procedure: "Confirm no remediation item is past its due date." },
  { key: "CTL-OPS-04", title: "Keep an audit trail", requirements: ["Logging and monitoring"], cadenceDays: 30, procedure: "Confirm sign-in failures and record changes appear in the log store." },
  { key: "CTL-GOV-01", title: "Approve and publish policies", requirements: ["Policy governance"], cadenceDays: 365, check: "policies-approved", procedure: "Confirm each policy has an approved version reviewed in the last year." },
  { key: "CTL-GOV-02", title: "Collect policy acknowledgements", requirements: ["Policy governance", "Security awareness"], cadenceDays: 365, check: "policies-acknowledged", procedure: "Compare acknowledgements for current versions with the people list." },
  { key: "CTL-GOV-03", title: "Review the risk register", requirements: ["Risk assessment"], cadenceDays: 90, check: "risks-reviewed", procedure: "Confirm every open risk has a review date that has not passed." },
  { key: "CTL-AST-01", title: "Keep an asset list", requirements: ["Asset inventory"], cadenceDays: 90, check: "asset-inventory", procedure: "Confirm each asset has an owner and a location." },
];

// The Essentials pack maps each baseline requirement to the starter controls that list it.
export const essentialsPack = {
  id: "essentials",
  name: "CISOKit Essentials",
  shortName: "Essentials",
  version: "1.0",
  description: "Eighteen starter controls that cover the basics most audits ask about first. A quick way to begin before you pick a formal framework.",
  category: "Starter",
  recommended: true,
  groups: [...new Set(requirementCatalog.map((r) => r.domain))].map((domain) => [
    domain,
    requirementCatalog.filter((r) => r.domain === domain).map((r) => [
      r.id,
      r.title,
      r.text,
      starterControls.filter((c) => c.requirements.includes(r.title)).map((c) => c.key.slice(4)).join(" "),
    ]),
  ]),
};
