// GovRAMP (formerly StateRAMP), the security verification program for cloud providers that
// serve US state and local governments. It builds on the NIST 800-53 moderate baseline, so
// codes follow 800-53, with program steps listed first. Summaries are original plain-English
// restatements written for CISOKit. Confirm details with current program documents.
// Each row: [code, title, summary, shared control keys].
export const govramp = {
  id: "govramp",
  name: "GovRAMP (formerly StateRAMP)",
  shortName: "GovRAMP",
  version: "Moderate impact level",
  description: "The cloud security baseline that state and local governments use to verify providers. Builds on NIST 800-53 with independent assessment, a security snapshot and monthly continuous monitoring.",
  category: "Federal & Defense",
  recommended: false,
  groups: [
    ["Program requirements", [
      ["PRG-1", "Security snapshot", "Complete a security snapshot that scores maturity against the core controls.", "GOV-07"],
      ["PRG-2", "Independent assessment", "Have an approved third-party assessor test the controls before verification.", "GOV-07"],
      ["PRG-3", "Monthly continuous monitoring", "Send scan results and plan of action updates to the program each month.", "GOV-07 GOV-08"],
      ["PRG-4", "Significant change notice", "Tell the program before making a significant change to the system.", "OPS-02 GOV-11"],
      ["PRG-5", "Annual reassessment", "Reassess a subset of controls each year to keep verified status.", "GOV-07 GOV-11"],
    ]],
    ["Access and identity", [
      ["AC-2", "Account management", "Manage accounts by role and disable them promptly when no longer needed.", "ACC-01 ACC-02"],
      ["AC-6", "Least privilege", "Give users only the access their job needs.", "ACC-07"],
      ["AC-17", "Remote access", "Protect and monitor remote access.", "ACC-08"],
      ["IA-2", "Multi-factor sign-in", "Require multi-factor sign-in for privileged and network access.", "ACC-05 ACC-04"],
    ]],
    ["Logging and monitoring", [
      ["AU-2", "Event logging", "Log the security events agencies need.", "OPS-04"],
      ["AU-6", "Log review", "Review logs regularly and report suspicious activity.", "OPS-08"],
      ["SI-4", "System monitoring", "Monitor the system for attacks.", "OPS-08"],
    ]],
    ["Configuration and vulnerability", [
      ["CM-2", "Baseline configuration", "Keep and enforce secure baselines.", "OPS-11"],
      ["CM-8", "Component inventory", "Keep an accurate inventory of system components.", "AST-01"],
      ["RA-5", "Vulnerability scanning", "Scan at least monthly and fix findings within set times.", "OPS-07 OPS-03"],
      ["SI-2", "Flaw remediation", "Patch systems within set times.", "OPS-06"],
    ]],
    ["Data protection", [
      ["SC-7", "Boundary protection", "Control traffic at system boundaries.", "OPS-10"],
      ["SC-8", "Encryption in transit", "Encrypt government data in transit.", "DAT-04"],
      ["SC-13", "Validated cryptography", "Use validated cryptographic modules.", "DAT-10"],
      ["SC-28", "Encryption at rest", "Encrypt government data at rest.", "DAT-01"],
      ["MP-6", "Media sanitization", "Sanitize media before disposal or reuse.", "AST-02"],
    ]],
    ["Resilience and response", [
      ["CP-2", "Contingency plan", "Keep a contingency plan and review it yearly.", "RES-03"],
      ["CP-9", "Backups", "Back up data and protect the copies.", "RES-02"],
      ["IR-4", "Incident handling", "Handle incidents through a documented process.", "OPS-01"],
      ["IR-6", "Incident reporting", "Report incidents to affected government customers within agreed times.", "INC-01"],
    ]],
    ["Governance and people", [
      ["PL-2", "System security plan", "Keep a system security plan describing the boundary and controls.", "GOV-10"],
      ["AT-2", "Security awareness", "Train users on security each year.", "GOV-02 PPL-03"],
      ["PS-3", "Personnel screening", "Screen people before granting access.", "PPL-01"],
      ["SA-9", "External services", "Hold outside service providers to the same security bar.", "SUP-02 SUP-03"],
    ]],
  ],
};
