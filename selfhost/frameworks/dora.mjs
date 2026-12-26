// EU Digital Operational Resilience Act, Regulation (EU) 2022/2554, the five pillars by article.
// Summaries are plain-English restatements written for CISOKit, not legal advice.
// Each row: [code, title, summary, shared control keys].
export const dora = {
  id: "dora",
  name: "Digital Operational Resilience Act",
  shortName: "DORA",
  version: "Regulation (EU) 2022/2554",
  description: "The EU rule for banks, insurers, investment firms and their technology providers. Five pillars: ICT risk management, incident reporting, resilience testing, third-party risk and information sharing.",
  category: "European & Regulatory",
  recommended: false,
  groups: [
    ["ICT risk management", [
      ["Art. 5", "Governance and management body", "The management body sets, approves and answers for the ICT risk framework.", "GOV-05 GOV-04"],
      ["Art. 6", "ICT risk management framework", "Keep a documented framework of strategies, policies and tools, reviewed yearly.", "GOV-01 GOV-03"],
      ["Art. 7", "Fit for purpose systems", "Use ICT systems that are reliable, sized for demand and resilient.", "OPS-14 RES-04"],
      ["Art. 8", "Identification", "Identify and classify ICT assets, functions and their dependencies.", "AST-01 AST-03"],
      ["Art. 9", "Protection and prevention", "Protect systems with access, encryption, patching and change controls.", "ACC-07 DAT-01 OPS-06 OPS-02"],
      ["Art. 10", "Detection", "Detect unusual activity quickly with layered monitoring.", "OPS-08"],
      ["Art. 11", "Response and recovery", "Keep a continuity policy and response and recovery plans.", "RES-03 OPS-01"],
      ["Art. 12", "Backup and restoration", "Back up data, restore it on a schedule and keep recovery separate from production.", "RES-02 RES-01"],
      ["Art. 13", "Learning and evolving", "Learn from incidents and tests and train staff and leaders.", "INC-02 PPL-03"],
      ["Art. 14", "Crisis communication", "Plan how to tell clients, staff and the public during a disruption.", "INC-01"],
    ]],
    ["ICT incident management and reporting", [
      ["Art. 17", "Incident management process", "Detect, log, classify and handle ICT incidents through a set process.", "OPS-01 OPS-08"],
      ["Art. 18", "Incident classification", "Classify incidents by clients affected, duration, data and impact.", "OPS-01"],
      ["Art. 19", "Major incident reporting", "Send initial, intermediate and final reports on major incidents to the authority.", "INC-01"],
      ["Art. 19(4)", "Report sequence", "Connect the initial submission to later updates and the final impact assessment using a common incident ID.", "INC-01 INC-02"],
      ["Art. 19(5)", "Delegated submissions", "Check that outsourced reporting arrangements preserve responsibility and retain submission receipts.", "SUP-02 INC-01"],
      ["Art. 19(3)", "Client notification", "Tell affected clients about major incidents and the steps taken.", "INC-01"],
    ]],
    ["Digital operational resilience testing", [
      ["Art. 24", "Testing program", "Run a risk based resilience testing program.", "RES-05 OPS-07"],
      ["Art. 25", "Testing tools and systems", "Test critical systems at least yearly with scans, scenario tests and code reviews.", "OPS-07 RES-01"],
      ["Art. 24(4)", "Independent testers", "Compare tester assignments with delivery roles and record how conflicts were resolved.", "GOV-07 ACC-07"],
      ["Art. 24(5)", "Retest findings", "Trace failed scenarios through prioritization, remediation and independent confirmation.", "GOV-08 RES-05"],
      ["Art. 27", "Testing provider checks", "Review qualifications, insurance and safeguards for sensitive test material before engagement.", "SUP-01 SUP-02"],
      ["Art. 26", "Threat led penetration testing", "Where required, run threat led penetration tests at least every three years.", "OPS-07 RES-05"],
    ]],
    ["ICT third-party risk", [
      ["Art. 28(1)", "Third-party risk strategy", "Manage ICT provider risk as part of the ICT risk framework.", "SUP-01"],
      ["Art. 28(3)", "Register of information", "Keep a register of all contracts with ICT providers.", "SUP-01 AST-03"],
      ["Art. 28(4)", "Pre-contract assessment", "Assess providers and concentration risk before signing.", "SUP-01 SUP-05"],
      ["Art. 28(8)", "Exit strategies", "Plan exits for providers that support critical functions.", "SUP-05 CLD-02"],
      ["Art. 29", "Concentration risk", "Assess the risk of relying on a few providers for critical services.", "SUP-05"],
      ["Art. 28(7)", "Termination triggers", "Map contract cancellation rights to service failures and obstacles to supervision.", "SUP-05 SUP-02"],
      ["Art. 30(3)", "Critical service terms", "Verify audit access, measurable targets and transition support in a critical service agreement.", "SUP-02 SUP-05"],
      ["Art. 30", "Key contract terms", "Include service levels, security, audit and exit terms in provider contracts.", "SUP-02"],
    ]],
    ["Information sharing", [
      ["Art. 45", "Threat intelligence sharing", "Share cyber threat information with trusted peers where it helps resilience.", "OPS-15"],
    ]],
  ],
};
