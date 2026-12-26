// New York cybersecurity regulation, 23 NYCRR Part 500 as amended in 2023, by section.
// Summaries are plain-English restatements written for CISOKit, not legal advice.
// Each row: [code, title, summary, shared control keys].
export const nydfs500 = {
  id: "nydfs_500",
  name: "NYDFS Cybersecurity Regulation (23 NYCRR 500)",
  shortName: "NYDFS 500",
  version: "Second amendment, 2023",
  description: "New York's cybersecurity rule for licensed banks, insurers and financial services firms. Covers the program, the CISO, access, testing, incident notice and yearly certification.",
  category: "Financial & Payments",
  recommended: false,
  groups: [
    ["Program and governance", [
      ["500.2", "Cybersecurity program", "Run a risk based program that protects systems and the information they hold.", "GOV-01 GOV-03"],
      ["500.3", "Cybersecurity policy", "Keep written policies, approved by a senior officer or the board, reviewed yearly.", "GOV-01"],
      ["500.4(a)", "Chief information security officer", "Name a CISO with enough authority to run the program.", "GOV-04"],
      ["500.4(b)", "CISO reporting", "The CISO reports in writing to the board at least once a year.", "GOV-05"],
      ["500.4(d)", "Board oversight", "The board oversees cyber risk and has enough knowledge to do so.", "GOV-05"],
      ["500.17(b)", "Annual certification", "Submit a certification of compliance, or an acknowledgment of gaps, by April 15 each year.", "GOV-11"],
    ]],
    ["Risk and testing", [
      ["500.5(a)", "Penetration testing", "Have a qualified party run penetration tests at least once a year.", "OPS-07"],
      ["500.5(a)(2)", "Vulnerability scanning", "Scan for vulnerabilities automatically and review results.", "OPS-07"],
      ["500.5(c)", "Vulnerability remediation", "Fix vulnerabilities in a timely way based on risk.", "OPS-03 OPS-06"],
      ["500.9", "Risk assessment", "Review and update the written risk assessment at least yearly.", "GOV-03"],
      ["500.13(a)", "Asset inventory", "Keep a complete, accurate and documented asset inventory.", "AST-01"],
    ]],
    ["Access and authentication", [
      ["500.7(a)", "Limit privileged access", "Limit privileged accounts to what each job needs and review them yearly.", "ACC-04 ACC-03 ACC-07"],
      ["500.7(b)", "Privileged access management", "Use tooling to manage and monitor privileged access.", "ACC-04"],
      ["500.7(c)", "Remote access", "Limit and protect remote access to the network.", "ACC-08"],
      ["500.7(d)", "Termination of access", "Remove access promptly when people leave.", "ACC-02"],
      ["500.12", "Multi-factor authentication", "Use multi-factor sign-in for anyone reaching information systems.", "ACC-05"],
    ]],
    ["Operations and data", [
      ["500.6", "Audit trail", "Keep records that support reconstructing financial transactions and detecting events.", "OPS-04 OPS-09"],
      ["500.8", "Application security", "Use secure development practices and test outside applications.", "OPS-12"],
      ["500.10", "Cybersecurity personnel", "Use qualified security staff and keep their skills current.", "PPL-03 GOV-04"],
      ["500.11", "Third-party service providers", "Assess and oversee providers that reach nonpublic information.", "SUP-01 SUP-02 SUP-03"],
      ["500.13(b)", "Data retention", "Dispose of nonpublic information that is no longer needed.", "DAT-06"],
      ["500.14(a)", "Monitoring and training", "Monitor user activity and train everyone on cyber risks at least yearly.", "OPS-08 GOV-02 PPL-03"],
      ["500.14(b)", "Endpoint detection", "Run endpoint detection and response with central logging.", "OPS-05 OPS-08"],
      ["500.15", "Encryption", "Encrypt nonpublic information in transit and at rest.", "DAT-01 DAT-04"],
    ]],
    ["Incidents and resilience", [
      ["500.16(a)", "Incident response plan", "Keep a written incident response plan covering roles, recovery and lessons learned.", "OPS-01 INC-02"],
      ["500.16(a)(2)", "Business continuity plan", "Keep a continuity and disaster recovery plan with backups.", "RES-03 RES-02"],
      ["500.16(d)", "Plan testing", "Test the incident and continuity plans at least once a year.", "RES-01 RES-05"],
      ["500.16(b)", "Plan distribution", "Check that responders can retrieve current plans even when primary systems are unavailable.", "RES-03 OPS-01"],
      ["500.16(c)", "Responder preparation", "Match recovery and response assignments to completed role training.", "PPL-03 RES-05"],
      ["500.16(e)", "Isolated backups", "Inspect restrictions on backup modification and review the last recovery exercise.", "RES-02 RES-01"],
      ["500.17(a)", "Incident notice", "Notify the regulator within 72 hours of finding a reportable cybersecurity event.", "INC-01"],
      ["500.17(c)", "Extortion payment notice", "Report any extortion payment within 24 hours and explain why within 30 days.", "INC-01"],
    ]],
    ["Applicability", [
      ["500.19", "Exemption tracking", "Record the grounds for any exemption and review changes that could end eligibility.", "GOV-06 GOV-11"],
    ]],
  ],
};
