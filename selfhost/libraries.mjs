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
  ["HIPAA", ["164.308(a)(1)","REQ-15"], ["164.308(a)(7)","REQ-18"], ["164.312(b)","REQ-12"]],
  ["PCI DSS", ["8.3.1","REQ-07"], ["10.2.1","REQ-12"], ["11.3.1","REQ-11"], ["2.2.1","REQ-17"], ["3.5.1","REQ-04"],
    ["3.6.1","REQ-16"], ["6.5.1","REQ-10"], ["12.10.1","REQ-06"]],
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
