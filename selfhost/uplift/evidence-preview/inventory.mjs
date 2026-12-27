/**
 * One evidence inventory for the vault list, lineage panel and review sheet.
 *
 * Freshness, review state and lineage are derived here from the same rules
 * that coverage uses, so the vault, Overview and audit views agree:
 * - Validity runs from the upload date of the current bytes for the shortest
 *   applicable cadence (evidence cadence, linked control cadence or default).
 * - A review decision is bound to one revision and fingerprint. Reviews never
 *   extend validity, and a new version or edit leaves the old decision as
 *   history so the current item reads as needing review.
 * Browser safe: no Node built-ins.
 */
import { DEFAULT_CADENCE_DAYS, cadenceDays } from "../../coverage.mjs";

const DAY = 86400000;
export const REVIEW_STATES = ["Adequate", "Reviewed", "Needs changes", "Review outdated", "Unreviewed"];
export const FRESHNESS_STATES = ["Fresh", "Due soon", "Stale", "Missing"];

/** File names that the vault offers to preview. The server checks the bytes again. */
export function previewKindFor(row) {
  if (!row || row.form === "attestation" || !(row.object || String(row.inline) === "true")) return null;
  const ext = String(row.filename || row.title || "").trim().toLowerCase().split(".").pop();
  if (["png", "jpg", "jpeg", "jfif", "gif", "webp"].includes(ext)) return "image";
  if (ext === "pdf") return "pdf";
  return null;
}

/** Explain which cadence sets the validity window. Mirrors coverage fileDeadlines. */
export function freshnessBasis(file, controls = [], mapping = []) {
  const cadence = new Map(controls.map(c => [c.id, cadenceDays(c)]));
  let control, controlDays = Infinity;
  for (const id of [file.Control, ...mapping.filter(m => m.Evidence === file.id).map(m => m.Control)]) {
    if (cadence.has(id) && cadence.get(id) < controlDays) [control, controlDays] = [id, cadence.get(id)];
  }
  const own = file["Cadence days"] ? cadenceDays(file) : undefined;
  const startedAt = file.uploadedAt || file.updated || null;
  if (own !== undefined && own <= controlDays) return { cadenceDays: own, basis: "evidence", startedAt };
  if (control) return { cadenceDays: controlDays, basis: "control", control, startedAt };
  return { cadenceDays: DEFAULT_CADENCE_DAYS, basis: "default", startedAt };
}

/** Record IDs from the earliest version to this record, following supersedesId. */
export function lineageIds(vault, id) {
  const byId = new Map(vault.map(row => [row.id, row]));
  const chain = [];
  const seen = new Set();
  for (let row = byId.get(id); row && !seen.has(row.id); row = byId.get(row.supersedesId)) {
    seen.add(row.id);
    chain.unshift(row.id);
  }
  return chain;
}

/**
 * Inventory fields for current rows. `vault` includes superseded rows so
 * earlier decisions in the lineage are visible. `reviews` are the stored
 * evidence-reviews records keyed by evidence ID.
 */
export function inventoryFields(vault, reviews, controls = [], mapping = []) {
  const reviewed = new Set(reviews.map(r => r.id));
  return row => {
    const prior = lineageIds(vault, row.id).some(id => reviewed.has(id));
    const reviewState = row.decision || (prior ? "Review outdated" : "Unreviewed");
    const basis = freshnessBasis(row, controls, mapping);
    return {
      reviewState,
      previewKind: previewKindFor(row),
      cadenceDays: basis.cadenceDays,
      freshnessBasis: basis.basis,
      basisControl: basis.control ?? null,
      freshnessStart: basis.startedAt ? new Date(basis.startedAt).toISOString() : null,
    };
  };
}

const empty = names => Object.fromEntries(names.map(name => [name, 0]));

/** Headline counts for the vault summary. Uses the server supplied states. */
export function summarizeInventory(rows, now = Date.now()) {
  const freshness = empty(FRESHNESS_STATES), review = empty(REVIEW_STATES);
  let previewable = 0, locked = 0, expiringSoon = 0;
  for (const row of rows) {
    const state = FRESHNESS_STATES.includes(row.freshness) ? row.freshness : "Missing";
    freshness[state]++;
    review[REVIEW_STATES.includes(row.reviewState) ? row.reviewState : row.decision || "Unreviewed"]++;
    if (row.previewKind) previewable++;
    if (String(row.locked) === "true") locked++;
    const expires = Date.parse(row.expiresAt);
    if (Number.isFinite(expires) && expires > now && expires - now <= 30 * DAY) expiringSoon++;
  }
  const needsReview = review.Unreviewed + review["Review outdated"] + review["Needs changes"];
  return { total: rows.length, freshness, review, needsReview, previewable, locked, expiringSoon };
}
