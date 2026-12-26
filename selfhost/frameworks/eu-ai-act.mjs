// EU Artificial Intelligence Act, Regulation (EU) 2024/1689, the governance, risk,
// transparency and oversight duties for providers and deployers. Article 113 sets the dates
// each duty applies from, and proposals to adjust high risk timing were under discussion,
// so confirm current dates. Summaries are plain-English restatements, not legal advice.
// Each row: [code, title, summary, shared control keys].
export const euAiAct = {
  id: "eu_ai_act",
  name: "EU Artificial Intelligence Act",
  shortName: "EU AI Act",
  version: "Regulation (EU) 2024/1689",
  description: "The EU law for AI systems, sorted by risk. Covers banned practices, AI literacy, high risk system duties for providers and deployers, transparency and general purpose models.",
  category: "Privacy & AI",
  recommended: false,
  groups: [
    ["All organizations", [
      ["Art. 4", "AI literacy", "Make sure staff who build, run or oversee AI have enough AI knowledge.", "PPL-03 AIG-09"],
      ["Art. 5", "Prohibited practices", "Stop or redesign any banned AI practice, such as manipulative or social scoring systems.", "AIG-01 AIG-02"],
      ["Art. 6", "Risk classification", "Decide whether each AI system is high risk and record the reasoning.", "AIG-01"],
    ]],
    ["High risk providers", [
      ["Art. 9", "Risk management system", "Run a risk management process across the life of the system.", "AIG-02 GOV-03"],
      ["Art. 10", "Data governance", "Apply data governance to training, validation and test data, including bias checks.", "AIG-03"],
      ["Art. 11", "Technical documentation", "Prepare technical documentation before the system reaches the market.", "AIG-07"],
      ["Art. 12", "Record keeping", "Build in automatic event logging.", "AIG-08 OPS-04"],
      ["Art. 13", "Instructions for use", "Give deployers clear instructions and information about the system.", "AIG-06 AIG-07"],
      ["Art. 14", "Human oversight", "Design the system so people can oversee it and step in.", "AIG-04"],
      ["Art. 15", "Accuracy, robustness and cybersecurity", "Reach suitable accuracy and resilience and protect the system from attack.", "AIG-05 OPS-07"],
      ["Art. 17", "Quality management system", "Operate a documented quality management system.", "AIG-09 GOV-01"],
      ["Art. 43-49", "Conformity and registration", "Complete conformity assessment, the declaration, CE marking and EU database registration.", "AIG-07 GOV-11"],
      ["Art. 72", "Post-market monitoring", "Monitor the system after release and act on what you find.", "AIG-08"],
      ["Art. 73", "Serious incident reporting", "Report serious incidents to the market surveillance authority.", "AIG-08 INC-01"],
    ]],
    ["High risk deployers", [
      ["Art. 26(1)", "Use as instructed", "Use the system according to the provider's instructions.", "AIG-04"],
      ["Art. 26(2)", "Assign competent oversight", "Assign trained people with authority to oversee the system.", "AIG-04 PPL-03"],
      ["Art. 26(4)", "Input data relevance", "Make sure input data you control is relevant for the purpose.", "AIG-03"],
      ["Art. 26(5)", "Monitor operation", "Monitor the system and report risks or incidents to the provider.", "AIG-08"],
      ["Art. 26(6)", "Keep logs", "Keep automatically generated logs for at least six months.", "AIG-08 OPS-09"],
      ["Art. 26(7)", "Inform workers", "Tell workers and their representatives before using high risk AI at work.", "AIG-06"],
      ["Art. 27", "Fundamental rights impact assessment", "Assess the effect on people's rights where the law requires it.", "AIG-02 PRV-02"],
      ["Art. 86", "Right to explanation", "Explain decisions made with high risk AI to affected people on request.", "AIG-06 AIG-04"],
    ]],
    ["Transparency and general purpose models", [
      ["Art. 50(1)", "Disclose AI interaction", "Tell people when they are talking to an AI system.", "AIG-06"],
      ["Art. 50(2)", "Mark synthetic content", "Mark AI generated content in a machine readable way.", "AIG-06"],
      ["Art. 50(4)", "Disclose deepfakes", "Disclose deepfakes and AI generated public interest text.", "AIG-06"],
      ["Art. 53", "General purpose model duties", "Providers of general purpose models keep documentation and a copyright policy.", "AIG-07 GOV-06"],
    ]],
    ["Model distribution and systemic risk", [
      ["Art. 51", "Systemic risk screening", "Retain the compute estimate and any designation decision for each general-purpose model.", "AIG-01 AIG-02"],
      ["Art. 52", "Designation notices", "Track threshold crossings to the provider assessment and regulator correspondence.", "AIG-01 GOV-11"],
      ["Art. 54", "Provider representation", "Verify the mandate and contact details of the representative for applicable overseas providers.", "GOV-06 AIG-09"],
      ["Art. 55", "Systemic risk response", "Review model evaluations, mitigation decisions and serious incident records together.", "AIG-05 AIG-08"],
    ]],
    ["Market participants", [
      ["Art. 18", "Provider records", "Check that prior versions of technical files can be retrieved throughout the retention period.", "AIG-07 DAT-06"],
      ["Art. 20", "Corrective interventions", "Trace a nonconforming release through withdrawal or correction and communication to users.", "AIG-08 GOV-08"],
      ["Art. 23", "Importer review", "Inspect an incoming release for provider identification, documentation and conformity records.", "SUP-01 AIG-07"],
      ["Art. 24", "Distributor review", "Sample a shipment and confirm the required markings and instructions reached the recipient.", "SUP-03 AIG-07"],
      ["Art. 25", "Role changes", "Review modifications and rebranding decisions for a transfer of provider duties.", "AIG-09 SUP-02"],
    ]],
  ],
};
