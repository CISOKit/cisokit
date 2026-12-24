// EU NIS2 Directive, Directive (EU) 2022/2555, governance and the Article 21 risk management
// measures plus reporting duties. Summaries are plain-English restatements, not legal advice.
// Each row: [code, title, summary, shared control keys].
export const nis2 = {
  id: "nis2",
  name: "NIS2 Directive",
  shortName: "NIS2",
  version: "Directive (EU) 2022/2555",
  description: "The EU cybersecurity directive for essential and important entities. Leaders answer for ten baseline risk management measures and strict incident reporting deadlines.",
  category: "European & Regulatory",
  recommended: false,
  groups: [
    ["Governance", [
      ["Art. 20(1)", "Management approval and oversight", "Leaders approve the cybersecurity measures, oversee them and answer for gaps.", "GOV-05 GOV-04"],
      ["Art. 20(2)", "Management training", "Leaders take cybersecurity training and offer it to staff regularly.", "PPL-03"],
    ]],
    ["Article 21 risk management measures", [
      ["Art. 21(2)(a)", "Risk analysis and security policies", "Keep policies on risk analysis and information system security.", "GOV-01 GOV-03"],
      ["Art. 21(2)(b)", "Incident handling", "Prevent, detect and respond to incidents through a set process.", "OPS-01 OPS-08"],
      ["Art. 21(2)(c)", "Business continuity and crisis management", "Keep backups, disaster recovery and crisis plans.", "RES-02 RES-03"],
      ["Art. 21(2)(d)", "Supply chain security", "Manage security in relationships with direct suppliers and providers.", "SUP-01 SUP-02 SUP-04"],
      ["Art. 21(2)(e)", "Secure acquisition and development", "Build in security when buying, building and maintaining systems, including vulnerability handling.", "OPS-12 OPS-03"],
      ["Art. 21(2)(f)", "Effectiveness assessment", "Check whether the measures work, using policies and procedures.", "GOV-07"],
      ["Art. 21(2)(g)", "Cyber hygiene and training", "Practice basic cyber hygiene and train everyone.", "GOV-02 PPL-03 OPS-06"],
      ["Art. 21(2)(h)", "Cryptography", "Set policies for using cryptography and encryption.", "DAT-01 DAT-02 DAT-04"],
      ["Art. 21(2)(i)", "People, access and assets", "Cover HR security, access control and asset management.", "PPL-01 ACC-01 ACC-07 AST-01"],
      ["Art. 21(2)(j)", "Multi-factor and secure communication", "Use multi-factor sign-in and secured voice, video and text channels.", "ACC-05 DAT-04"],
      ["Art. 21(3)", "Supplier vulnerabilities", "Consider each supplier's vulnerabilities and secure development practices.", "SUP-03"],
      ["Art. 21(4)", "Corrective measures", "Take corrective action without delay when a measure falls short.", "GOV-08"],
    ]],
    ["Reporting", [
      ["Art. 23(4)(a)", "Early warning", "Send an early warning to the authority within 24 hours of a significant incident.", "INC-01"],
      ["Art. 23(4)(b)", "Incident notification", "Send an incident notification with an initial assessment within 72 hours.", "INC-01"],
      ["Art. 23(4)(d)", "Final report", "Send a final report with root cause and mitigations within one month.", "INC-02 INC-01"],
      ["Art. 23(1)", "Recipient notification", "Tell service recipients about significant incidents that may affect them.", "INC-01"],
    ]],
  ],
};
