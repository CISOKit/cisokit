import { requirementCatalog } from "./catalog.mjs";

// Illustrative links only. Keep the baseline stable across library revisions.
export const libraries = [
  ["SOC 2", ["CC6.1","REQ-01"], ["CC6.2","REQ-02"], ["CC8.1","REQ-10"], ["CC6.3","REQ-07"], ["CC6.7","REQ-04"],
    ["CC7.2","REQ-12"], ["CC7.4","REQ-06"], ["CC9.2","REQ-05"]],
  ["ISO 27001", ["A.5.15","REQ-01"], ["A.5.19","REQ-05"], ["A.8.13","REQ-03"], ["A.5.9","REQ-09"], ["A.5.18","REQ-08"],
    ["A.5.26","REQ-06"], ["A.8.9","REQ-17"], ["A.8.16","REQ-12"], ["A.8.24","REQ-16"]],
  ["NIST CSF 2.0", ["PR.AA-01","REQ-02"], ["ID.AM-01","REQ-09"], ["PR.AT-01","REQ-13"], ["GV.PO-01","REQ-14"],
    ["ID.RA-01","REQ-11"], ["PR.DS-01","REQ-04"], ["RS.MA-01","REQ-06"]],
  ["NIST 800-53", ["AC-2","REQ-08"], ["IR-4","REQ-06"], ["RA-5","REQ-11"]],
  ["HIPAA", ["164.308(a)(1)(ii)(A)","REQ-15"], ["164.308(a)(7)(ii)(B)","REQ-18"], ["164.312(b)","REQ-12"]],
  ["PCI DSS", ["8.3","REQ-07"], ["10.2","REQ-12"], ["11.3","REQ-11"], ["2.2","REQ-17"], ["3.5","REQ-04"],
    ["3.6","REQ-16"], ["6.5","REQ-10"], ["12.10","REQ-06"]],
].map(([library,...links]) => ({library,links:links.map(([ref,id])=>({ref,baseline:[id]}))}));

export function validateLibrary({library, links}) {
  const refs = new Set();
  if (!library || !links?.length) throw Error("Empty library");
  for (const {ref, baseline} of links) {
    if (!ref || refs.has(ref) || !baseline?.length) throw Error("Invalid reference");
    refs.add(ref);
    for (const id of baseline) {
      const row = requirementCatalog.find(r => r.id === id);
      if (!row || row.title.split(/\s+/).length > 8) throw Error("Invalid baseline");
    }
  }
}
libraries.forEach(validateLibrary);

// Policy types. Classifying a policy links it to the baseline requirements it supports.
// Illustrative links only, like the libraries above. "Other" links to nothing.
export const policyTypes = [
  ["Information security", "REQ-14", "REQ-15"],
  ["Acceptable use", "REQ-13", "REQ-09"],
  ["Access control", "REQ-01", "REQ-02", "REQ-07", "REQ-08"],
  ["Authentication", "REQ-07", "REQ-01"],
  ["Asset management", "REQ-09"],
  ["Backup and recovery", "REQ-03", "REQ-18"],
  ["Business continuity", "REQ-18", "REQ-03"],
  ["Change management", "REQ-10", "REQ-17"],
  ["Data handling and retention", "REQ-04", "REQ-16"],
  ["Encryption", "REQ-04", "REQ-16"],
  ["Incident response", "REQ-06", "REQ-12"],
  ["Logging and monitoring", "REQ-12"],
  ["Risk management", "REQ-15", "REQ-11"],
  ["Security awareness", "REQ-13"],
  ["Vendor management", "REQ-05"],
  ["Other"],
].map(([type, ...requirements]) => ({ type, requirements }));

// Title words that suggest a type for an unclassified policy. First match wins.
const typeHints = [
  ["Authentication", /\b(password|sign-in|login|authentication)\b/i],
  ["Access control", /\baccess\b/i],
  ["Acceptable use", /\bacceptable use\b/i],
  ["Asset management", /\basset/i],
  ["Backup and recovery", /\bbackup|recovery\b/i],
  ["Business continuity", /\bcontinuity\b/i],
  ["Change management", /\bchange\b/i],
  ["Data handling and retention", /\b(retention|data handling|classification)\b/i],
  ["Encryption", /\b(encryption|cryptograph)/i],
  ["Incident response", /\bincident/i],
  ["Logging and monitoring", /\b(logging|monitoring)\b/i],
  ["Risk management", /\brisk\b/i],
  ["Security awareness", /\b(awareness|training)\b/i],
  ["Vendor management", /\b(vendor|supplier|third party)\b/i],
  ["Information security", /\binformation security\b/i],
];
export function suggestPolicyType(title) {
  return typeHints.find(([, pattern]) => pattern.test(String(title || "")))?.[0] ?? "";
}

export function validatePolicyTypes(types) {
  const names = new Set();
  for (const { type, requirements } of types) {
    if (!type || names.has(type) || !Array.isArray(requirements)) throw Error("Invalid policy type");
    names.add(type);
    for (const id of requirements)
      if (!requirementCatalog.some(r => r.id === id)) throw Error("Invalid baseline");
  }
}
validatePolicyTypes(policyTypes);
