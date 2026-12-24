// Illustrative, neutral starter library. It is not a copy of any published standard.
// Operators can map these requirements to their own obligations in the Control Crosswalk.

// The baseline requirements and the eighteen Essentials controls live with the framework packs.
// They are re-exported here unchanged so every existing import keeps working.
export { requirementCatalog, requirementTitles, starterControls } from "./frameworks/essentials.mjs";
// Framework packs with shared canonical controls and crosswalk links.
export {
  frameworkPacks,
  frameworkIds,
  frameworkById,
  frameworkSummary,
  frameworkUnion,
  controlMappings,
  sharedControls,
} from "./frameworks/index.mjs";

const policy = (title, text) => ({ title, text });
export const starterPolicies = [
  policy("Information security policy", "{company} protects the data it holds and the systems it runs. Leaders approve this policy each year. Every person follows the policies listed in CISOKit."),
  policy("Acceptable use policy", "Use company systems for company work. Keep devices locked and updated. Report lost devices and suspicious messages the same day."),
  policy("Access control policy", "Owners approve access before it is granted. Access is removed when a person leaves. Owners review access to important systems each quarter."),
  policy("Password and sign-in policy", "Use the company identity provider with multi-factor sign-in. Store other passwords in the approved password manager. Never share accounts."),
  policy("Asset management policy", "Each system and device that holds company data has an owner and appears in the asset list."),
  policy("Backup and recovery policy", "Back up production data every day. Test a restore each month and record the time it took and any missing data."),
  policy("Change management policy", "Production changes are reviewed by someone other than the author and can be rolled back."),
  policy("Incident response policy", "Report suspected incidents right away. The response lead triages, contains, recovers and writes a short review with actions."),
  policy("Vendor management policy", "Review suppliers that handle company data before use and each year. Record the decision and the next review date."),
  policy("Data retention policy", "Keep records only as long as the business or the law needs them. Delete them on schedule and record the deletion."),
];

export const questionnaireTemplate = [
  "Do you encrypt our data at rest and in transit?",
  "Do your staff use multi-factor sign-in for systems that hold our data?",
  "How quickly do you remove access when someone leaves?",
  "When did you last test a restore from backup?",
  "How will you tell us about an incident that affects our data, and how fast?",
  "Which subcontractors process our data?",
  "Where is our data stored?",
  "Do you have an independent security assessment you can share under NDA?",
  "How do you find and fix vulnerabilities?",
  "How do we get our data back if we stop using your service?",
];
