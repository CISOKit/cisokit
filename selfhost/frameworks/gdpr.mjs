// EU General Data Protection Regulation, Regulation (EU) 2016/679, the principles, rights and
// controller duties security and privacy teams usually own. Not legal advice.
// Each row: [code, title, summary, shared control keys].
export const gdpr = {
  id: "gdpr",
  name: "General Data Protection Regulation",
  shortName: "GDPR",
  version: "Regulation (EU) 2016/679",
  description: "The EU data protection law. Covers lawful processing, people's rights, privacy by design, security of processing, breach notice, impact assessments and international transfers.",
  category: "Privacy & AI",
  recommended: false,
  groups: [
    ["Principles and lawful basis", [
      ["Art. 5(1)(a)", "Lawful and transparent processing", "Process personal data lawfully and tell people openly what happens to it.", "PRV-03 DAT-08"],
      ["Art. 5(1)(b)", "Purpose limitation", "Collect personal data for clear purposes and do not reuse it for unrelated ones.", "PRV-01"],
      ["Art. 5(1)(c)", "Data minimization", "Collect only the personal data the purpose needs.", "DAT-09"],
      ["Art. 5(1)(d)", "Accuracy", "Keep personal data accurate and fix or erase errors quickly.", "DAT-08"],
      ["Art. 5(1)(e)", "Storage limitation", "Keep personal data in identifiable form only as long as needed.", "DAT-06"],
      ["Art. 5(1)(f)", "Integrity and confidentiality", "Protect personal data against loss, misuse and unauthorized access.", "DAT-01 ACC-07"],
      ["Art. 5(2)", "Accountability", "Be able to show compliance with the principles.", "PRV-01 GOV-07"],
      ["Art. 6", "Lawful basis", "Rely on a valid lawful basis for each processing activity.", "PRV-03"],
      ["Art. 7", "Conditions for consent", "Keep proof of consent and make withdrawing it as easy as giving it.", "PRV-03"],
      ["Art. 9", "Special category data", "Apply stricter conditions to health, biometric and other sensitive data.", "PRV-03 DAT-05"],
    ]],
    ["Rights of the data subject", [
      ["Art. 12", "Transparent communication", "Answer rights requests clearly, free of charge, within one month.", "PRV-04"],
      ["Art. 13-14", "Information to people", "Give people a privacy notice when collecting their data.", "DAT-08"],
      ["Art. 15", "Right of access", "Give people a copy of their personal data on request.", "PRV-04"],
      ["Art. 16", "Right to rectification", "Correct inaccurate personal data on request.", "PRV-04"],
      ["Art. 17", "Right to erasure", "Erase personal data when there is no longer a reason to keep it.", "PRV-04 DAT-06"],
      ["Art. 20", "Right to data portability", "Provide personal data in a portable format on request.", "PRV-04 CLD-02"],
      ["Art. 21", "Right to object", "Stop processing when a person objects and no overriding reason applies.", "PRV-04"],
      ["Art. 22", "Automated decisions", "Protect people from significant decisions made only by automated means.", "AIG-04"],
    ]],
    ["Controller and processor duties", [
      ["Art. 24", "Controller responsibility", "Put measures in place to meet the regulation and review them.", "GOV-01 PRV-07"],
      ["Art. 25", "Privacy by design and default", "Build data protection into systems and default to the least data.", "PRV-06"],
      ["Art. 28", "Processors", "Use only processors that give sufficient guarantees, under a written contract.", "SUP-02 SUP-01"],
      ["Art. 30", "Records of processing", "Keep a record of processing activities.", "PRV-01"],
      ["Art. 32", "Security of processing", "Use measures such as encryption, resilience and regular testing suited to the risk.", "DAT-01 DAT-04 RES-01 GOV-07"],
      ["Art. 33", "Breach notice to the authority", "Report a personal data breach to the supervisory authority within 72 hours.", "INC-01"],
      ["Art. 34", "Breach notice to people", "Tell affected people about a breach that poses a high risk to them.", "INC-01"],
      ["Art. 35", "Data protection impact assessment", "Assess high risk processing before it starts.", "PRV-02"],
      ["Art. 37-39", "Data protection officer", "Appoint a data protection officer where required and support their role.", "PRV-07"],
    ]],
    ["International transfers", [
      ["Art. 44-46", "Transfer safeguards", "Transfer personal data outside the EU only with an adequacy decision or approved safeguards.", "PRV-05"],
    ]],
  ],
};
