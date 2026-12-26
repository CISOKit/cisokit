// NIST SP 800-53 Rev. 5, the most cited base controls across all 20 families, with the
// moderate baseline. Summaries are plain-English restatements written for CISOKit.
// Each row: [code, title, summary, shared control keys].
export const nist80053 = {
  id: "nist_800_53",
  name: "NIST SP 800-53 Rev. 5",
  shortName: "NIST 800-53",
  version: "Rev. 5",
  description: "The federal security and privacy control catalog, covering 20 control families. A common base for government, contractor and high assurance programs.",
  category: "Federal & Defense",
  recommended: false,
  groups: [
    ["Access Control", [
      ["AC-1", "Access control policy", "Keep a current access control policy and procedures, reviewed each year.", "GOV-01"],
      ["AC-2", "Account management", "Create, change, disable and remove accounts through a set process and disable idle ones.", "ACC-01 ACC-02 ACC-03"],
      ["AC-3", "Access enforcement", "Systems enforce the approved access rules.", "ACC-07"],
      ["AC-4", "Permitted information paths", "Compare approved data routes with enforced network and application rules.", "DAT-07 OPS-10"],
      ["AC-5", "Independent decisions", "Check that a requester cannot also authorize the same sensitive operation.", "ACC-07 ACC-01"],
      ["AC-6", "Least privilege", "Give users only the access their job needs.", "ACC-07 ACC-04"],
      ["AC-7", "Failed sign-in limits", "Lock or slow accounts after repeated failed sign-ins.", "ACC-09"],
      ["AC-17", "Remote access", "Authorize, encrypt and monitor all remote access.", "ACC-08"],
      ["AC-18", "Wireless access", "Restrict, encrypt and monitor wireless access.", "ACC-08"],
    ]],
    ["Awareness and Training", [
      ["AT-1", "Training policy", "Keep a security training policy and procedures, reviewed each year.", "GOV-01"],
      ["AT-2", "Awareness training", "Train everyone on security at hire and each year.", "GOV-02"],
      ["AT-3", "Role-based training", "Give extra training to people in privileged or security roles.", "PPL-03"],
      ["AT-4", "Training records", "Keep records of who finished which training.", "GOV-02 PPL-03"],
    ]],
    ["Audit and Accountability", [
      ["AU-1", "Logging policy", "Keep an audit and logging policy and procedures, reviewed each year.", "GOV-01"],
      ["AU-2", "Event logging", "Decide which events to log, including sign-ins, privilege use and changes.", "OPS-04"],
      ["AU-3", "Audit record content", "Logs show who, what, when, where, source and outcome.", "OPS-04"],
      ["AU-4", "Log capacity", "Check storage forecasts against the expected event rate and retention window.", "OPS-14 OPS-09"],
      ["AU-5", "Collection interruptions", "Trace an ingestion outage to its alert, owner and recovery record.", "OPS-08 OPS-04"],
      ["AU-6", "Log review and reporting", "Review logs and alerts on a set schedule and act on findings.", "OPS-08"],
      ["AU-9", "Log protection", "Protect logs from tampering and unauthorized deletion.", "OPS-09"],
      ["AU-11", "Log retention", "Keep logs for the required period.", "OPS-09"],
      ["AU-12", "Audit record generation", "Every in scope system produces logs.", "OPS-04"],
    ]],
    ["Assessment, Authorization, and Monitoring", [
      ["CA-1", "Assessment policy", "Keep an assessment and authorization policy, reviewed each year.", "GOV-01"],
      ["CA-2", "Control assessments", "Assess controls independently at least each year.", "GOV-07"],
      ["CA-3", "Information exchange", "Approve, document and watch connections to outside systems.", "AST-03 SUP-02"],
      ["CA-5", "Plan of action", "Track every open finding with a plan and target date.", "GOV-08"],
      ["CA-6", "Authorization", "A senior official formally accepts the risk of running the system.", "GOV-09 GOV-05"],
      ["CA-7", "Continuous monitoring", "Run an ongoing monitoring program for controls and risk.", "OPS-08 GOV-07"],
    ]],
    ["Configuration Management", [
      ["CM-1", "Configuration policy", "Keep a configuration management policy, reviewed each year.", "GOV-01"],
      ["CM-2", "Baseline configuration", "Keep a current secure baseline for each system type.", "OPS-11"],
      ["CM-3", "Change control", "Review and approve production changes through a documented workflow.", "OPS-02"],
      ["CM-4", "Change impact", "Review a change assessment for affected permissions, data paths and dependent services.", "OPS-02 APP-05"],
      ["CM-5", "Change authority", "Compare deployment permissions with the list of authorized maintainers.", "ACC-07 OPS-02"],
      ["CM-6", "Configuration settings", "Enforce secure settings and watch for drift.", "OPS-11 DAT-03"],
      ["CM-7", "Least functionality", "Disable or remove services, ports and software that are not needed.", "OPS-11 OPS-10"],
      ["CM-8", "Component inventory", "Keep an accurate inventory of system components.", "AST-01 AST-03"],
    ]],
    ["Contingency Planning", [
      ["CP-1", "Contingency policy", "Keep a contingency planning policy, reviewed each year.", "GOV-01"],
      ["CP-2", "Contingency plan", "Keep a plan with recovery time and data loss targets per system.", "RES-03"],
      ["CP-3", "Contingency training", "Train people who have roles in the contingency plan.", "PPL-03 RES-03"],
      ["CP-4", "Plan testing", "Test the contingency plan at least each year.", "RES-01 RES-03"],
      ["CP-9", "System backup", "Take encrypted backups and store them in a separate location.", "RES-02 RES-01"],
      ["CP-10", "Recovery and reconstitution", "Restore systems from backup and confirm recovery works.", "RES-01"],
    ]],
    ["Identification and Authentication", [
      ["IA-1", "Authentication policy", "Keep an identification and authentication policy, reviewed each year.", "GOV-01"],
      ["IA-2", "User authentication", "Identify every user uniquely and require multi-factor sign-in for privileged and remote access.", "ACC-05 ACC-06"],
      ["IA-3", "Device authentication", "Identify and authenticate devices before they connect.", "ACC-08 AST-01"],
      ["IA-5", "Authenticator management", "Manage passwords, keys and tokens through their whole life.", "ACC-06 DAT-02"],
      ["IA-8", "Outside user authentication", "Identify and authenticate partners and other outside users.", "ACC-06 ACC-05"],
    ]],
    ["Incident Response", [
      ["IR-1", "Incident response policy", "Keep an incident response policy, reviewed each year.", "GOV-01"],
      ["IR-2", "Incident response training", "Train responders at hire and each year.", "PPL-03"],
      ["IR-3", "Incident response testing", "Exercise the response plan at least each year.", "OPS-01"],
      ["IR-4", "Incident handling", "Detect, analyze, contain, remove and recover from incidents.", "OPS-01 INC-02"],
      ["IR-5", "Incident tracking", "Reconcile the response queue with reported events and check each case has a current disposition.", "OPS-01 INC-02"],
      ["IR-6", "Incident reporting", "Report incidents to the right authorities on the required timeline.", "INC-01"],
      ["IR-8", "Incident response plan", "Keep a current, approved and shared response plan.", "OPS-01"],
    ]],
    ["Maintenance", [
      ["MA-1", "Maintenance policy", "Keep a system maintenance policy, reviewed each year.", "GOV-01"],
      ["MA-2", "Controlled maintenance", "Schedule, approve, log and review maintenance.", "OPS-16"],
      ["MA-4", "Remote maintenance", "Authorize, watch and close remote maintenance sessions.", "OPS-16 ACC-08"],
      ["MA-5", "Maintenance personnel", "Only authorized people perform maintenance, with escorts when needed.", "OPS-16 PHY-01"],
    ]],
    ["Media Protection", [
      ["MP-1", "Media policy", "Keep a media protection policy, reviewed each year.", "GOV-01"],
      ["MP-2", "Media access", "Limit access to removable and backup media.", "PHY-03"],
      ["MP-4", "Media storage", "Store media securely and encrypted.", "PHY-03 DAT-01"],
      ["MP-6", "Media sanitization", "Wipe or destroy media before disposal or reuse.", "DAT-06 AST-02"],
      ["MP-7", "Media use", "Restrict and watch the use of specific media types.", "PHY-03 DAT-07"],
    ]],
    ["Physical and Environmental Protection", [
      ["PE-1", "Physical security policy", "Keep a physical and environmental policy, reviewed each year.", "GOV-01"],
      ["PE-2", "Physical access authorizations", "Keep an approved list of people with facility access.", "PHY-01"],
      ["PE-3", "Physical access control", "Enforce entry and exit controls at all times.", "PHY-01"],
      ["PE-6", "Physical access monitoring", "Watch and review physical access events.", "PHY-01"],
      ["PE-12", "Emergency lighting", "Install and test emergency lighting.", "PHY-02"],
      ["PE-13", "Fire protection", "Install and test fire detection and suppression.", "PHY-02"],
    ]],
    ["Planning", [
      ["PL-1", "Planning policy", "Keep a security planning policy, reviewed each year.", "GOV-01"],
      ["PL-2", "System security plan", "Describe the system, its boundaries and how each control is met.", "GOV-10"],
      ["PL-4", "Rules of behavior", "Users accept rules of behavior before they get access.", "PPL-02"],
      ["PL-8", "Security architecture", "Document a security architecture that fits the enterprise design.", "GOV-10"],
    ]],
    ["Personnel Security", [
      ["PS-1", "Personnel security policy", "Keep a personnel security policy, reviewed each year.", "GOV-01"],
      ["PS-3", "Personnel screening", "Screen people before they get access.", "PPL-01"],
      ["PS-4", "Personnel termination", "Revoke all access promptly when someone leaves.", "ACC-02"],
      ["PS-5", "Personnel transfer", "Review and adjust access when someone changes role.", "ACC-02 ACC-03"],
      ["PS-6", "Access agreements", "People sign access, confidentiality and acceptable use agreements.", "PPL-02"],
      ["PS-7", "External personnel", "Apply the same personnel rules to contractors and third parties.", "SUP-02 PPL-01"],
    ]],
    ["Risk Assessment", [
      ["RA-1", "Risk assessment policy", "Keep a risk assessment policy, reviewed each year.", "GOV-01"],
      ["RA-2", "Security categorization", "Categorize the system and its data by impact.", "DAT-05 AST-01"],
      ["RA-3", "Risk assessment", "Keep a current risk assessment and update it after big changes.", "GOV-03"],
      ["RA-5", "Vulnerability scanning", "Scan for weaknesses regularly and fix them within set times.", "OPS-07 OPS-03"],
      ["RA-7", "Risk response", "Decide to accept, transfer, reduce or avoid each risk.", "GOV-03 GOV-09"],
    ]],
    ["System and Services Acquisition", [
      ["SA-1", "Acquisition policy", "Keep an acquisition and development policy, reviewed each year.", "GOV-01"],
      ["SA-2", "Security resources", "Plan people and budget for security in the system life cycle.", "GOV-05"],
      ["SA-4", "Acquisition process", "Include security requirements in purchases and contracts.", "SUP-02"],
      ["SA-9", "External services", "Vet, contract and watch outside service providers.", "SUP-01 SUP-03"],
      ["SA-11", "Developer testing", "Developers run security tests at each release.", "OPS-12"],
    ]],
    ["System and Communications Protection", [
      ["SC-1", "Communications policy", "Keep a communications protection policy, reviewed each year.", "GOV-01"],
      ["SC-7", "Boundary protection", "Enforce network boundaries that deny traffic by default.", "OPS-10"],
      ["SC-8", "Transmission protection", "Protect data in transit with strong encryption.", "DAT-04"],
      ["SC-12", "Key management", "Create, rotate and revoke keys through a managed key service.", "DAT-02"],
      ["SC-13", "Cryptographic protection", "Use approved cryptographic modules for sensitive data.", "DAT-01 DAT-04"],
      ["SC-28", "Data at rest", "Encrypt stored data with managed keys.", "DAT-01 DAT-03"],
    ]],
    ["System and Information Integrity", [
      ["SI-1", "Integrity policy", "Keep a system and information integrity policy, reviewed each year.", "GOV-01"],
      ["SI-2", "Flaw remediation", "Find and apply security patches within set times.", "OPS-06 OPS-03"],
      ["SI-3", "Malicious code protection", "Run anti-malware that updates itself and triage its alerts.", "OPS-05"],
      ["SI-4", "System monitoring", "Watch continuously for attacks and signs of compromise.", "OPS-08"],
      ["SI-5", "Security alerts and advisories", "Follow security advisories and act on relevant ones.", "OPS-15"],
      ["SI-7", "Software and data integrity", "Check the integrity of code and critical files.", "SUP-04 OPS-11"],
      ["SI-12", "Information retention", "Manage and keep information as records rules require.", "DAT-06"],
    ]],
    ["Program Management", [
      ["PM-1", "Security program plan", "Keep an organization wide security program plan that leaders approve and review.", "GOV-01 GOV-10"],
      ["PM-2", "Program leadership", "Name a senior security leader with the authority and budget to run the program.", "GOV-04"],
      ["PM-5", "System inventory", "Keep an inventory of the organization's systems.", "AST-01 AST-03"],
      ["PM-9", "Risk management strategy", "Set a strategy for managing security and privacy risk, including risk tolerance.", "GOV-09 GOV-03"],
      ["PM-14", "Testing, training and monitoring", "Plan and coordinate security testing, training and monitoring across the organization.", "GOV-07 PPL-03"],
      ["PM-16", "Threat awareness", "Share threat information across the organization and with trusted partners.", "OPS-15"],
    ]],
    ["PII Processing and Transparency", [
      ["PT-1", "Privacy processing policy", "Keep a policy for how personal information is processed, reviewed each year.", "GOV-01 DAT-08"],
      ["PT-2", "Authority to process", "Confirm a legal authority exists before processing personal information.", "PRV-03"],
      ["PT-3", "Processing purposes", "Use personal information only for the purposes that were documented.", "PRV-01 DAT-09"],
      ["PT-4", "Consent", "Give people a way to consent to processing where consent is needed.", "PRV-03"],
      ["PT-5", "Privacy notice", "Tell people clearly how their personal information is used.", "DAT-08"],
    ]],
    ["Supply Chain Risk Management", [
      ["SR-1", "Supply chain policy", "Keep a supply chain risk policy and procedures, reviewed each year.", "GOV-01 SUP-01"],
      ["SR-2", "Supply chain risk plan", "Plan how supply chain risks to systems and components are found and handled.", "SUP-01 SUP-03"],
      ["SR-3", "Supply chain controls", "Use contract and technical controls to limit supply chain harm.", "SUP-02 SUP-04"],
      ["SR-5", "Acquisition strategies", "Choose suppliers and buying methods that reduce supply chain risk.", "SUP-01 SUP-05"],
      ["SR-6", "Supplier assessments", "Assess and review suppliers of critical systems and services.", "SUP-03"],
      ["SR-11", "Component authenticity", "Detect and keep counterfeit components out of systems.", "SUP-04"],
    ]],
  ],
};

// Shared selection of base controls for the two cloud profiles. Keep enhancements and
// program parameters separate from these family-level readiness checks.
const moderateCodes = new Set([
  "AC-1", "AC-2", "AC-3", "AC-4", "AC-5", "AC-6", "AC-7", "AC-17", "AC-18",
  "AT-1", "AT-2", "AT-3", "AT-4",
  "AU-1", "AU-2", "AU-3", "AU-4", "AU-5", "AU-6", "AU-9", "AU-11", "AU-12",
  "CA-1", "CA-2", "CA-3", "CA-5", "CA-6", "CA-7",
  "CM-1", "CM-2", "CM-3", "CM-4", "CM-5", "CM-6", "CM-7", "CM-8",
  "CP-1", "CP-2", "CP-3", "CP-4", "CP-9", "CP-10",
  "IA-1", "IA-2", "IA-3", "IA-5", "IA-8",
  "IR-1", "IR-2", "IR-3", "IR-4", "IR-5", "IR-6", "IR-8",
  "MA-1", "MA-2", "MA-4", "MA-5",
  "MP-1", "MP-2", "MP-4", "MP-6", "MP-7",
  "PE-1", "PE-2", "PE-3", "PE-6", "PE-12", "PE-13",
  "PL-1", "PL-2", "PL-4", "PL-8",
  "PS-1", "PS-3", "PS-4", "PS-5", "PS-6", "PS-7",
  "RA-1", "RA-2", "RA-3", "RA-5", "RA-7",
  "SA-1", "SA-2", "SA-4", "SA-9", "SA-11",
  "SC-1", "SC-7", "SC-8", "SC-12", "SC-13", "SC-28",
  "SI-1", "SI-2", "SI-3", "SI-4", "SI-5", "SI-7", "SI-12",
  "SR-1", "SR-2", "SR-3", "SR-5", "SR-6", "SR-11",
]);

export function moderateFamilies(overrides) {
  const groups = [];
  for (const [name, rows] of nist80053.groups) {
    const family = rows[0][0].split("-")[0];
    const selected = new Map(rows.filter(([id]) => moderateCodes.has(id)).map(([id, ...fields]) => [id, fields]));
    for (const [id, fields] of overrides) {
      if (id.startsWith(family + "-")) selected.set(id, fields);
    }
    if (selected.size) groups.push([name + " (" + family + ")", [...selected].map(([id, fields]) => [id, ...fields])]);
  }
  return groups;
}
