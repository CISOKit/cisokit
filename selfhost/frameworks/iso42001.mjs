// ISO/IEC 42001:2023 AI management system, the Annex A control objectives A.2 to A.10.
// Titles and summaries are original plain-English paraphrases written for CISOKit. They are
// not the published standard text.
// Each row: [code, title, summary, shared control keys].
export const iso42001 = {
  id: "iso42001",
  name: "ISO/IEC 42001 AI Management System",
  shortName: "ISO 42001",
  version: "2023",
  description: "A management system for organizations that build or use AI. Annex A covers AI policy, roles, resources, impact assessment, the AI system life cycle, data, transparency, use and suppliers.",
  category: "Privacy & AI",
  recommended: false,
  groups: [
    ["A.2 Policies related to AI", [
      ["A.2.2", "AI policy", "Publish an AI policy that leaders approve.", "AIG-09"],
      ["A.2.3", "Alignment with other policies", "Align the AI policy with security, privacy and quality policies.", "AIG-09 GOV-01"],
      ["A.2.4", "Policy review", "Review the AI policy on a schedule and after major change.", "AIG-09 GOV-01"],
    ]],
    ["A.3 Internal organization", [
      ["A.3.2", "AI roles and responsibilities", "Define and assign roles for building, approving and running AI.", "AIG-09 GOV-04"],
      ["A.3.3", "Reporting concerns", "Give people a way to raise concerns about AI systems.", "AIG-08 GOV-04"],
    ]],
    ["A.4 Resources for AI systems", [
      ["A.4.2", "Resource documentation", "Document the resources each AI system relies on.", "AIG-07"],
      ["A.4.3", "Data resources", "Document the data used for each AI system.", "AIG-03"],
      ["A.4.4", "Tooling resources", "Document the tools and models used to build AI systems.", "AIG-07 AST-03"],
      ["A.4.5", "System and computing resources", "Document the compute and infrastructure AI systems run on.", "AIG-07 AST-01"],
      ["A.4.6", "Human resources", "Make sure the people working on AI have the needed skills.", "PPL-03"],
    ]],
    ["A.5 Assessing impacts of AI systems", [
      ["A.5.2", "Impact assessment process", "Set a process to assess how AI systems may affect people and society.", "AIG-02"],
      ["A.5.3", "Impact assessment records", "Keep the results of impact assessments.", "AIG-02"],
      ["A.5.4", "Impact on individuals", "Assess possible effects on individuals and groups.", "AIG-02"],
      ["A.5.5", "Societal impact", "Assess possible wider effects on society.", "AIG-02"],
    ]],
    ["A.6 AI system life cycle", [
      ["A.6.1.2", "Responsible development objectives", "Set objectives that guide responsible AI development.", "AIG-09"],
      ["A.6.1.3", "Responsible design processes", "Define processes for responsible design and development.", "AIG-05 OPS-12"],
      ["A.6.2.2", "System requirements", "Document requirements for new AI systems or changes.", "AIG-07"],
      ["A.6.2.3", "Design and development records", "Record design and development choices.", "AIG-07"],
      ["A.6.2.4", "Verification and validation", "Compare evaluation results by use case to release thresholds and document unresolved limitations.", "AIG-05 AIG-07"],
      ["A.6.2.5", "Deployment", "Plan deployment and confirm requirements are met before release.", "AIG-05 OPS-02"],
      ["A.6.2.6", "Operation and monitoring", "Monitor AI systems in operation and repair issues.", "AIG-08"],
      ["A.6.2.7", "Technical documentation", "Keep technical documentation for each AI system.", "AIG-07"],
      ["A.6.2.8", "Event logs", "Record event logs during AI system operation.", "AIG-08 OPS-04"],
    ]],
    ["A.7 Data for AI systems", [
      ["A.7.2", "Data management", "Define how data for AI systems is managed.", "AIG-03"],
      ["A.7.3", "Data acquisition", "Record how data is obtained and selected.", "AIG-03"],
      ["A.7.4", "Data quality", "Set and check data quality requirements.", "AIG-03"],
      ["A.7.5", "Data provenance", "Track where data came from and how it changed.", "AIG-03"],
      ["A.7.6", "Data preparation", "Document how data is cleaned, labeled and prepared.", "AIG-03"],
    ]],
    ["A.8 Information for interested parties", [
      ["A.8.2", "User documentation", "Give users the information they need about the AI system.", "AIG-06 AIG-07"],
      ["A.8.3", "External reporting", "Let outside parties report adverse impacts.", "AIG-08"],
      ["A.8.4", "Incident communication", "Plan how AI incidents are communicated to users.", "AIG-08 INC-01"],
      ["A.8.5", "Information for interested parties", "Decide what information to share with regulators and others.", "AIG-06"],
    ]],
    ["A.9 Use of AI systems", [
      ["A.9.2", "Responsible use processes", "Define processes for responsible use of AI systems.", "AIG-09 AIG-04"],
      ["A.9.3", "Responsible use objectives", "Set objectives that guide responsible use.", "AIG-09"],
      ["A.9.4", "Intended use", "Use AI systems only as intended and documented.", "AIG-04 AIG-07"],
    ]],
    ["A.10 Third-party and customer relationships", [
      ["A.10.2", "Allocating responsibilities", "Divide AI duties between the organization, suppliers and customers.", "CLD-01 AIG-09"],
      ["A.10.3", "Suppliers", "Verify that supplier model changes trigger reassessment of risks and contractual duties.", "SUP-01 SUP-03 AIG-02"],
      ["A.10.4", "Customers", "Consider customer needs and expectations for AI systems.", "AIG-06"],
    ]],
  ],
};
