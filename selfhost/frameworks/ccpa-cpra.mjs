// California Consumer Privacy Act as amended by the California Privacy Rights Act, Civil Code
// 1798.100 and following, with the security duties teams usually own. Not legal advice.
// Each row: [code, title, summary, shared control keys].
export const ccpaCpra = {
  id: "ccpa_cpra",
  name: "California Consumer Privacy Act / California Privacy Rights Act",
  shortName: "CCPA / CPRA",
  version: "Civil Code 1798.100 and following",
  description: "California's consumer privacy law. Covers notice at collection, the rights to know, delete, correct and opt out, limits on sensitive data, contractor terms and reasonable security.",
  category: "Privacy & AI",
  recommended: false,
  groups: [
    ["Notice and collection", [
      ["1798.100(a)", "Notice at collection", "Tell consumers what personal information is collected, why and how long it is kept.", "DAT-08 PRV-01"],
      ["1798.100(c)", "Purpose and minimization", "Collect and use personal information only as reasonably needed for the stated purpose.", "DAT-09 PRV-01"],
      ["1798.130(a)(5)", "Privacy policy", "Publish a privacy policy and update it at least every twelve months.", "DAT-08"],
    ]],
    ["Consumer rights", [
      ["1798.105", "Right to delete", "Delete a consumer's personal information on a verified request, and tell contractors to do the same.", "PRV-04 DAT-06"],
      ["1798.106", "Right to correct", "Correct inaccurate personal information on a verified request.", "PRV-04"],
      ["1798.110", "Right to know", "Disclose what personal information was collected and why on a verified request.", "PRV-04"],
      ["1798.115", "Right to know about sharing", "Disclose categories of information sold or shared and who received them.", "PRV-04 PRV-01"],
      ["1798.120", "Right to opt out of sale or sharing", "Let consumers stop the sale or sharing of their personal information.", "PRV-03 PRV-04"],
      ["1798.121", "Limit use of sensitive information", "Let consumers limit the use of sensitive personal information.", "PRV-03 DAT-05"],
      ["1798.125", "No retaliation", "Do not penalize consumers for using their privacy rights.", "DAT-08"],
      ["1798.130(a)(2)", "Response timing", "Answer verified requests within 45 days, with one extension when needed.", "PRV-04"],
      ["1798.120(c)", "Youth authorization", "Check age bands and who authorized sharing before enabling a minor's data flow.", "PRV-03 PRV-06"],
      ["1798.125(b)", "Incentive enrollment", "Trace an incentive offer to its value calculation, enrollment decision and withdrawal path.", "PRV-03 DAT-08"],
      ["1798.130(a)(1)", "Request channels", "Submit test inquiries through published intake channels and confirm routing.", "PRV-04"],
      ["1798.130(a)(3)", "Disclosure scope", "Reconcile the categories returned to a verified requester with the processing register.", "PRV-04 PRV-01"],
      ["1798.130(a)(6)", "Frontline preparation", "Ask support staff to route a correction request and retain the training record.", "PPL-03 PRV-04"],
      ["1798.135(a)(1)", "Sharing preference link", "Follow the public opt-out link and check the resulting preference in downstream systems.", "PRV-06 PRV-03"],
      ["1798.135(a)(2)", "Sensitive use link", "Exercise the published limit-use link where applicable and inspect the saved setting.", "PRV-06 PRV-04"],
      ["1798.135(b)(1)", "Browser preferences", "Test recognition of a qualifying opt-out signal on a fresh browser profile.", "PRV-06 PRV-03"],
      ["1798.135", "Opt out links and signals", "Offer clear opt out links and honor browser opt out preference signals.", "PRV-03"],
    ]],
    ["Contracts and accountability", [
      ["1798.100(d)", "Contracts with recipients", "Bind service providers, contractors and third parties by contract to protect the data.", "SUP-02"],
      ["1798.140(ag)", "Service provider limits", "Service providers use personal information only for the contracted business purpose.", "SUP-02 SUP-03"],
      ["1798.185(a)(15)", "Risk assessments and audits", "Run privacy risk assessments and cybersecurity audits where processing is high risk.", "PRV-02 GOV-07"],
      ["1798.185(a)(16)", "Automated decision technology", "Give access and opt out rights for automated decision making where the rules require.", "AIG-04 AIG-06"],
    ]],
    ["Security", [
      ["1798.100(e)", "Reasonable security", "Use security procedures suited to the nature of the personal information.", "DAT-01 ACC-07 DAT-04"],
      ["1798.150", "Breach of unencrypted data", "Prevent breaches of unencrypted or unredacted personal information, which carry statutory damages.", "DAT-01 DAT-09 INC-01"],
    ]],
  ],
};
