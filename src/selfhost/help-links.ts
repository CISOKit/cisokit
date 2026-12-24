const links: Record<string, string> = {
  setup: "self-hosting#first-run", system: "runbook", hosting: "managed-hosting",
  integrations: "integrations-and-ingest", policies: "policies#review-a-policy",
  vendors: "vendors-and-risks#review-a-vendor", risks: "vendors-and-risks#track-a-risk",
  actions: "vendors-and-risks#track-a-risk", audits: "audits-and-auditors", auditor: "audits-and-auditors",
  access: "access-and-people", people: "access-and-people", assets: "access-and-people",
  trust: "trust-center", "trust-requests": "trust-center", controls: "controls-and-evidence",
  "control-crosswalk": "controls-and-evidence#map-evidence-once",
  "evidence-vault": "controls-and-evidence", "evidence-mapping": "controls-and-evidence",
};
export const helpFor = (route: string) => "/help/" + (links[route] || "getting-started");
