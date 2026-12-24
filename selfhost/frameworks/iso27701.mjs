// ISO/IEC 27701:2019 privacy information management, the PIMS clauses and the controller
// (Annex A) and processor (Annex B) controls. Titles and summaries are original plain-English
// paraphrases written for CISOKit. They are not the published standard text.
// Each row: [code, title, summary, shared control keys].
export const iso27701 = {
  id: "iso27701",
  name: "ISO/IEC 27701 Privacy Information Management",
  shortName: "ISO 27701",
  version: "2019",
  description: "Extends an ISO 27001 program into a privacy information management system, with controls for organizations acting as controllers and as processors of personal data.",
  category: "Privacy & AI",
  recommended: false,
  groups: [
    ["PIMS requirements", [
      ["5.2.1", "Privacy context", "Decide whether the organization acts as a controller, a processor or both.", "PRV-01 GOV-06"],
      ["5.4.1.2", "Privacy risk assessment", "Include risks to people's privacy in the risk assessment.", "GOV-03 PRV-02"],
      ["6.3.1.1", "Privacy roles", "Name a person responsible for privacy and give them the means to act.", "PRV-07"],
      ["6.4.2.2", "Privacy awareness", "Train people on privacy duties and the impact of a breach.", "PPL-03"],
      ["6.13.1.5", "Privacy incident response", "Include personal data breaches in incident handling and notice.", "OPS-01 INC-01"],
    ]],
    ["Controller: conditions for collection and processing", [
      ["A.7.2.1", "Identify purposes", "Document the specific purposes for processing personal data.", "PRV-01"],
      ["A.7.2.2", "Identify lawful basis", "Record the lawful basis for each purpose.", "PRV-03"],
      ["A.7.2.3", "Consent", "Decide when consent is needed and how it is obtained.", "PRV-03"],
      ["A.7.2.4", "Record consent", "Keep a record of each consent given.", "PRV-03"],
      ["A.7.2.5", "Privacy impact assessment", "Assess privacy impact when new or changed processing is planned.", "PRV-02"],
      ["A.7.2.6", "Processor contracts", "Bind processors by contract to the required controls.", "SUP-02"],
      ["A.7.2.8", "Processing records", "Keep records of processing activities.", "PRV-01"],
    ]],
    ["Controller: obligations to principals", [
      ["A.7.3.2", "Privacy notice", "Give people clear information about how their data is processed.", "DAT-08"],
      ["A.7.3.4", "Modify or withdraw consent", "Let people change or withdraw consent easily.", "PRV-03"],
      ["A.7.3.6", "Access, correction and erasure", "Let people see, correct and erase their personal data.", "PRV-04"],
      ["A.7.3.9", "Handling requests", "Answer privacy requests through a defined process and deadline.", "PRV-04"],
      ["A.7.3.10", "Automated decisions", "Address people's rights when decisions are made by automated means.", "AIG-04"],
    ]],
    ["Controller: privacy by design and default", [
      ["A.7.4.1", "Limit collection", "Collect only the personal data the purpose needs.", "DAT-09"],
      ["A.7.4.4", "Minimization objectives", "Set and meet data minimization goals, including de-identification.", "DAT-09 PRV-06"],
      ["A.7.4.5", "Delete at end of processing", "Delete or de-identify personal data when processing ends.", "DAT-06"],
      ["A.7.4.7", "Retention", "Keep personal data no longer than needed.", "DAT-06"],
      ["A.7.4.9", "Transmission controls", "Protect personal data sent over networks.", "DAT-04"],
    ]],
    ["Controller: sharing, transfer and disclosure", [
      ["A.7.5.1", "Transfer basis", "Identify and record the basis for transfers between jurisdictions.", "PRV-05"],
      ["A.7.5.3", "Transfer records", "Record transfers of personal data to and from third parties.", "PRV-05 PRV-01"],
      ["A.7.5.4", "Disclosure records", "Record disclosures of personal data to third parties.", "PRV-01"],
    ]],
    ["Processor controls", [
      ["B.8.2.1", "Customer agreement", "Process personal data under a contract that sets out the customer's instructions.", "SUP-02"],
      ["B.8.2.2", "Customer purposes", "Process personal data only for the purposes the customer sets.", "PRV-01"],
      ["B.8.3.1", "Help customers with requests", "Help customers answer the rights requests of their users.", "PRV-04"],
      ["B.8.4.2", "Return or dispose", "Return or securely delete personal data when the contract ends.", "DAT-06 CLD-02"],
      ["B.8.5.6", "Subprocessor disclosure", "Tell customers about subprocessors before using them.", "SUP-01 SUP-02"],
      ["B.8.5.7", "Subprocessor engagement", "Engage subprocessors only under contract and with the customer's approval.", "SUP-02 SUP-03"],
    ]],
  ],
};
