/**
 * Durable daily observations for the executive overview trend.
 *
 * Each observation is an encrypted record in the tenant store under its own kind,
 * so it inherits tenant row security, envelope encryption and key rotation with no
 * new table. One record per UTC day: the identifier is derived from the date, and a
 * later reading on the same day replaces the earlier one. Days nobody opened the
 * Overview have no observation, and the trend shows the gap instead of filling it.
 */
import { createHash } from "node:crypto";

export const HISTORY_KIND = "executive-observations";
/** Observation fields kept. Anything else in a stored record is ignored on read. */
export const OBSERVED = ["readiness", "operations", "evidenceFresh", "severeRisks", "risksToReview", "openActions", "overdueActions"];

/** Stable record identifier for one UTC day, shaped as a version 5 style UUID. */
export function observationId(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error("Invalid observation date");
  const hex = createHash("sha256").update("cisokit-executive-observation:" + date).digest("hex").slice(0, 32).split("");
  hex[12] = "5";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
}

const clean = (values = {}) => Object.fromEntries(OBSERVED.map((k) => [k, Number.isFinite(values[k]) ? values[k] : null]));

/** Stored rows as trend input. Rows whose identifier does not match their date are discarded. */
export function readHistory(rows = []) {
  const byDate = new Map();
  for (const row of rows) {
    const date = typeof row?.date === "string" ? row.date : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || row.id !== observationId(date)) continue;
    byDate.set(date, { date, values: clean(row.values), recordedAt: typeof row.recordedAt === "string" ? row.recordedAt : "" });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Writes today's observation and returns the history with it in place. */
export async function recordObservation(store, date, values, now = Date.now()) {
  const entry = { title: "Executive overview observation", date, values: clean(values), recordedAt: new Date(now).toISOString() };
  await store.put(HISTORY_KIND, entry, observationId(date));
  return entry;
}
