export interface RiskDedupCandidate {
  title?: string | null;
  category?: string | null;
  source_type?: string | null;
  source_ids?: string[] | null;
}

const DASHES = new RegExp("[\\u2013\\u2014]", "g");
function normalizeText(value?: string | null): string {
  return (value ?? "").replace(DASHES, "-").replace(/\s+/g, " ").trim().toLowerCase();
}

export function makeRiskDedupKey(candidate: RiskDedupCandidate): string {
  return [
    normalizeText(candidate.title),
    normalizeText(candidate.category),
    normalizeText(candidate.source_type),
  ].join("::");
}

export function normalizeSourceIds(sourceIds?: string[] | null): string[] {
  return Array.from(new Set((sourceIds ?? []).map((id) => id.trim()).filter(Boolean)));
}

export function hasSharedSourceId(a?: string[] | null, b?: string[] | null): boolean {
  const right = new Set(normalizeSourceIds(b));
  return normalizeSourceIds(a).some((id) => right.has(id));
}

/**
 * Strips the module prefix we stamp on auto-synced titles:"[BIA] ", "[Gap] ",
 * "[Privacy] ", "[Breach] " etc.:so the same underlying issue discovered by
 * two different modules collapses to one dedup key.
 */
export function stripSourcePrefix(title?: string | null): string {
  return normalizeText((title ?? "").replace(/^\s*\[[^\]]{1,40}\]\s*/, ""));
}

/**
 * Cross-source dedup key: intentionally EXCLUDES source_type so a control gap
 * found by the compliance assessment and the same gap found by the breach or
 * privacy assessment does not create two register entries.
 */
export function makeCrossSourceRiskKey(candidate: RiskDedupCandidate): string {
  return [stripSourcePrefix(candidate.title), normalizeText(candidate.category)].join("::");
}
