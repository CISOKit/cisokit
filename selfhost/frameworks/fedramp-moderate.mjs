// FedRAMP Moderate baseline (Rev. 5), key controls in each of its 18 families with the
// FedRAMP specific expectations a cloud provider meets for an authorization. Summaries are
// original plain-English restatements written for CISOKit. Confirm parameters with the
// current FedRAMP baseline documents.
// Each row: [code, title, summary, shared control keys].
export const fedrampModerate = {
  id: "fedramp_moderate",
  name: "FedRAMP Moderate Baseline",
  shortName: "FedRAMP Moderate",
  version: "Rev. 5 baseline",
  description: "The US federal cloud authorization baseline for moderate impact systems. Builds on NIST 800-53 with FedRAMP parameters for scanning, remediation times, incident reporting and continuous monitoring.",
  category: "Federal & Defense",
  recommended: false,
  groups: [
    ["Access Control (AC)", [
      ["AC-2", "Account management", "Manage accounts by role and disable inactive accounts within the FedRAMP set period.", "ACC-01 ACC-02 ACC-03"],
      ["AC-6", "Least privilege", "Grant least privilege and review privileged roles at least yearly.", "ACC-07 ACC-04"],
      ["AC-17", "Remote access", "Allow remote access only through managed, encrypted and monitored paths.", "ACC-08"],
    ]],
    ["Awareness and Training (AT)", [
      ["AT-2", "Awareness training", "Train users on security, including insider threat, at least yearly.", "GOV-02 PPL-03"],
      ["AT-3", "Role based training", "Train people with security roles before they act and each year.", "PPL-03"],
    ]],
    ["Audit and Accountability (AU)", [
      ["AU-2", "Event logging", "Log the event types agreed with the authorizing agency.", "OPS-04"],
      ["AU-6", "Audit review", "Review logs at least weekly and report findings.", "OPS-08"],
      ["AU-11", "Audit record retention", "Keep audit records online for at least 90 days and as federal rules require.", "OPS-09"],
    ]],
    ["Assessment, Authorization and Monitoring (CA)", [
      ["CA-2", "Independent assessment", "Have an accredited third-party assessor test the controls each year.", "GOV-07"],
      ["CA-5", "Plan of action and milestones", "Track every open weakness in the POA&M and update it monthly.", "GOV-08"],
      ["CA-7", "Continuous monitoring", "Run continuous monitoring and send monthly reports to the agency.", "GOV-07 OPS-08"],
    ]],
    ["Configuration Management (CM)", [
      ["CM-2", "Baseline configuration", "Keep secure baselines and review them at least yearly.", "OPS-11"],
      ["CM-6", "Configuration settings", "Apply settings from approved benchmarks and document deviations.", "OPS-11"],
      ["CM-8", "Component inventory", "Keep an inventory of system components, updated monthly.", "AST-01 AST-03"],
    ]],
    ["Contingency Planning (CP)", [
      ["CP-2", "Contingency plan", "Keep a contingency plan for the system, reviewed yearly.", "RES-03"],
      ["CP-4", "Plan testing", "Test the contingency plan at least yearly.", "RES-01 RES-05"],
      ["CP-9", "System backup", "Back up user and system data on the FedRAMP set schedule and protect the copies.", "RES-02"],
    ]],
    ["Identification and Authentication (IA)", [
      ["IA-2", "User authentication", "Use phishing resistant multi-factor sign-in for all users.", "ACC-05 ACC-06"],
      ["IA-5", "Authenticator management", "Manage passwords and keys to current federal digital identity guidance.", "ACC-06"],
    ]],
    ["Incident Response (IR)", [
      ["IR-4", "Incident handling", "Handle incidents through preparation, detection, containment and recovery.", "OPS-01"],
      ["IR-6", "Incident reporting", "Report suspected incidents to the agency and federal incident center within one hour.", "INC-01"],
      ["IR-8", "Incident response plan", "Keep an incident response plan and update it after each incident.", "OPS-01 INC-02"],
    ]],
    ["Maintenance (MA)", [
      ["MA-2", "Controlled maintenance", "Plan, approve and record all maintenance.", "OPS-16"],
      ["MA-4", "Nonlocal maintenance", "Use strong authentication for remote maintenance sessions.", "OPS-16 ACC-05"],
    ]],
    ["Media Protection (MP)", [
      ["MP-5", "Media transport", "Protect and track media carried outside controlled areas.", "PHY-03"],
      ["MP-6", "Media sanitization", "Sanitize media to federal guidance before disposal or reuse.", "AST-02 DAT-06"],
    ]],
    ["Physical and Environmental Protection (PE)", [
      ["PE-3", "Physical access control", "Control entry to facilities that house the system.", "PHY-01"],
      ["PE-13", "Fire protection", "Protect facilities with fire detection and suppression.", "PHY-02"],
    ]],
    ["Planning (PL)", [
      ["PL-2", "System security plan", "Keep a system security plan in the FedRAMP template, reviewed yearly.", "GOV-10"],
      ["PL-4", "Rules of behavior", "Have users sign rules of behavior before access.", "PPL-02"],
    ]],
    ["Personnel Security (PS)", [
      ["PS-3", "Personnel screening", "Screen people to the level their position requires.", "PPL-01"],
      ["PS-4", "Personnel termination", "Remove access within the FedRAMP set time when people leave.", "ACC-02"],
    ]],
    ["Risk Assessment (RA)", [
      ["RA-3", "Risk assessment", "Assess risk and update the assessment at least every three years or on change.", "GOV-03"],
      ["RA-5", "Vulnerability scanning", "Scan operating systems, databases and web apps monthly and fix highs in 30 days, moderates in 90 and lows in 180.", "OPS-07 OPS-03"],
    ]],
    ["System and Services Acquisition (SA)", [
      ["SA-9", "External system services", "Require providers of outside services to meet FedRAMP requirements.", "SUP-02 SUP-03"],
      ["SA-11", "Developer testing", "Require developers to test security and fix what they find.", "OPS-12"],
    ]],
    ["System and Communications Protection (SC)", [
      ["SC-7", "Boundary protection", "Control traffic at managed boundary points.", "OPS-10"],
      ["SC-8", "Transmission confidentiality", "Encrypt data in transit.", "DAT-04"],
      ["SC-13", "Cryptographic protection", "Use FIPS validated cryptography.", "DAT-10"],
      ["SC-28", "Protection at rest", "Encrypt federal data at rest.", "DAT-01"],
    ]],
    ["System and Information Integrity (SI)", [
      ["SI-2", "Flaw remediation", "Apply security patches within the FedRAMP remediation times.", "OPS-06 OPS-03"],
      ["SI-4", "System monitoring", "Monitor the system for attacks and indicators of compromise.", "OPS-08"],
      ["SI-5", "Security alerts", "Receive federal security alerts and act on them.", "OPS-15"],
    ]],
    ["Supply Chain Risk Management (SR)", [
      ["SR-3", "Supply chain controls", "Use contract and technical controls to manage supply chain risk.", "SUP-04 SUP-02"],
      ["SR-6", "Supplier assessments", "Assess and review critical suppliers each year.", "SUP-03"],
    ]],
  ],
};
