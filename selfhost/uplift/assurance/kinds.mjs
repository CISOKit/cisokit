/**
 * Record kinds stored by the assurance features. Browser safe.
 * All are written only by their own routes or jobs through the encrypted
 * repository, so they inherit tenant encryption. None are in model sections,
 * so the generic data routes neither list nor write them. They travel in
 * portable archives through archive.mjs.
 */
export const assuranceKinds = Object.freeze({
  aiSettings: "ai-settings",
  evidenceVerdicts: "evidence-verdicts",
  policyMonitor: "policy-monitor",
  policyRuns: "policy-monitor-runs",
  policySuggestions: "policy-suggestions",
  keyRotations: "key-rotations",
  ownerGuides: "owner-guides",
});
export const assuranceKindList = Object.freeze(Object.values(assuranceKinds));
