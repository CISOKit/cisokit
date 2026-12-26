// GLBA Safeguards Rule, 16 CFR Part 314, the elements of an information security program.
// Summaries are plain-English restatements written for CISOKit, not legal advice.
// Each row: [code, title, summary, shared control keys].
export const glba = {
  id: "glba",
  name: "GLBA Safeguards Rule",
  shortName: "GLBA",
  version: "16 CFR Part 314 (2023 amendments)",
  description: "The written security program that non-bank financial institutions must run to protect customer information, from risk assessment to breach notice to the regulator.",
  category: "Financial & Payments",
  recommended: false,
  groups: [
    ["Program and oversight", [
      ["314.4(a)", "Qualified individual", "Name one qualified person to run and enforce the security program.", "GOV-04"],
      ["314.4(i)", "Board reporting", "The qualified person reports in writing to the board at least once a year.", "GOV-05"],
      ["314.4(g)", "Program evaluation", "Adjust the program when operations, risks or test results change.", "GOV-07 GOV-03"],
    ]],
    ["Risk assessment", [
      ["314.4(b)", "Written risk assessment", "Assess risks to customer information in writing, with criteria for rating them.", "GOV-03"],
      ["314.4(b)(2)", "Periodic reassessment", "Repeat the risk assessment on a schedule and after major changes.", "GOV-03 GOV-09"],
    ]],
    ["Safeguards", [
      ["314.4(c)(1)", "Access controls", "Limit access to customer information to approved people who need it.", "ACC-01 ACC-07 ACC-03"],
      ["314.4(c)(2)", "Data and system inventory", "Know what data, people, devices and systems the business relies on.", "AST-01 AST-03"],
      ["314.4(c)(3)", "Encryption", "Encrypt customer information at rest and in transit.", "DAT-01 DAT-04"],
      ["314.4(c)(4)", "Secure development", "Use secure development practices for in-house applications.", "OPS-12"],
      ["314.4(c)(5)", "Multi-factor authentication", "Require multi-factor sign-in for anyone reaching customer information.", "ACC-05"],
      ["314.4(c)(6)", "Secure disposal", "Dispose of customer information within two years of last use unless it is still needed.", "DAT-06"],
      ["314.4(c)(7)", "Change management", "Manage changes to systems through a defined process.", "OPS-02"],
      ["314.4(c)(8)", "Activity monitoring", "Monitor and log what authorized users do and detect unauthorized access.", "OPS-04 OPS-08"],
    ]],
    ["Testing and people", [
      ["314.4(d)(1)", "Testing safeguards", "Test or monitor the safeguards regularly.", "GOV-07 OPS-08"],
      ["314.4(d)(2)", "Penetration and vulnerability testing", "Run a penetration test yearly and vulnerability scans every six months, unless monitoring is continuous.", "OPS-07"],
      ["314.4(e)", "Staff training", "Train staff on security and keep security staff skills current.", "GOV-02 PPL-03"],
    ]],
    ["Service providers", [
      ["314.4(f)(1)", "Provider selection", "Choose service providers that can protect customer information.", "SUP-01"],
      ["314.4(f)(2)", "Provider contracts", "Require providers by contract to keep safeguards in place.", "SUP-02"],
      ["314.4(f)(3)", "Provider oversight", "Assess providers periodically based on their risk.", "SUP-03"],
    ]],
    ["Incident response and notice", [
      ["314.4(h)", "Written incident response plan", "Keep a written plan for responding to and recovering from security events.", "OPS-01 RES-03"],
      ["314.4(j)", "Regulator notification", "Notify the regulator within 30 days of discovering an event affecting 500 or more consumers.", "INC-01"],
      ["314.4(h)(1)", "Response goals", "Link plan objectives to outcomes observed in a recent exercise.", "OPS-01 RES-05"],
      ["314.4(h)(2)", "Response workflow", "Trace a simulated event from intake through escalation and recovery.", "OPS-01"],
      ["314.4(h)(3)", "Decision authority", "Check who can authorize containment and who acts when the lead is absent.", "GOV-04 OPS-01"],
      ["314.4(h)(4)", "Communication routes", "Test internal call lists and external reporting channels during an exercise.", "INC-01 OPS-01"],
      ["314.4(h)(5)", "Corrective work", "Link each incident cause to a tracked fix with a named owner.", "GOV-08 INC-02"],
      ["314.4(h)(6)", "Event record", "Reconstruct the response sequence from tickets, logs and decision notes.", "INC-02 OPS-04"],
      ["314.4(h)(7)", "Post event review", "Review and revise the plan after each security event.", "INC-02"],
    ]],
  ],
};
