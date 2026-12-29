/**
 * Owner-grouped year-over-year evidence comparison.
 *
 * For each control, pick the newest evidence version uploaded in last year's
 * period and in this year's period, then classify the control as renewed,
 * changed, missing this year, new this year or none. Evidence versions come
 * from current evidence-vault rows plus earlier versions kept in history rows
 * (versionsFor). Evidence links to a control directly (Control field) or
 * through evidence-mapping. Practice and replay rows never count.
 *
 * Pure functions over tenant-scoped records supplied by the caller.
 */
import { validPeriod, validPriorAudit, versionsFor } from "../../audit-period.mjs";

export const STATUSES = Object.freeze(["renewed", "changed", "missing", "new", "none"]);
export const STATUS_LABELS = Object.freeze({ renewed: "Renewed", changed: "Changed", missing: "Missing this year",
  new: "New this year", none: "No evidence" });
export const UNASSIGNED = "unassigned";
const DAY = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);

/** Normalized owner key: lowercase trimmed text, empty becomes "unassigned". */
export const ownerKey = value => String(value ?? "").trim().toLowerCase().slice(0, 200) || UNASSIGNED;

/**
 * Resolve the two periods. Default: this year is the 365 days ending today,
 * last year is the 365 days before it. With audit and prior ids, use each
 * audit's Period start and end after validation. Returns {current, prior} or {error, status}.
 */
export function resolvePeriods({ audit, prior } = {}, audits = [], now = Date.now()) {
  if (!audit && !prior) {
    const today = Date.parse(iso(now));
    return {
      current: { key: "rolling-" + iso(today), label: "This year", start: iso(today - 364 * DAY), end: iso(today) },
      prior: { key: "rolling-prior-" + iso(today), label: "Last year", start: iso(today - 729 * DAY), end: iso(today - 365 * DAY) },
    };
  }
  if (!audit || !prior || audit === prior) return { status: 400, error: "Choose both audits." };
  const current = audits.find(a => a.id === audit), previous = audits.find(a => a.id === prior);
  if (!current || !previous) return { status: 404, error: "Audit unavailable." };
  if (current.practice || previous.practice) return { status: 400, error: "Practice audits cannot be compared." };
  if (!validPeriod(current) || !validPeriod(previous) || !current["Period start"] || !previous["Period start"])
    return { status: 400, error: "Both audits need a valid period." };
  if (!validPriorAudit(current.id, previous.id, audits) || previous["Period end"] >= current["Period start"])
    return { status: 400, error: "The prior audit must end before the current audit starts." };
  const view = (row, label) => ({ key: "audit-" + row.id, label, auditId: row.id, title: String(row.title || "").slice(0, 200),
    start: row["Period start"], end: row["Period end"] });
  return { current: view(current, "This audit"), prior: view(previous, "Prior audit") };
}

const inPeriod = (when, period) => {
  const at = Date.parse(when);
  return Number.isFinite(at) && at >= Date.parse(period.start) && at < Date.parse(period.end) + DAY;
};
const nameOf = row => String(row?.filename || row?.title || "").slice(0, 300);
const extensionOf = name => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] || "").toLowerCase();
const family = name => String(name || "").toLowerCase().replace(/\.[a-z0-9]{1,8}$/, "")
  .replace(/\d{4}[-_ .]?\d{0,2}[-_ .]?\d{0,2}|\bq[1-4]\b|\bfy\d{2,4}\b|\bv\d+\b/g, "").replace(/[^a-z]+/g, "");

/** Every dated evidence version with the fields the comparison and guide need. */
export function evidenceVersions(vault, history, reviews = []) {
  const reviewOf = new Map(reviews.map(r => [r.id, r]));
  const out = [];
  for (const file of vault) {
    if (file.practice || file.source === "replay") continue;
    const earlier = history.filter(h => h.kind === "evidence-vault" && h.previous?.id === file.id).map(h => h.previous);
    for (const version of versionsFor(file, history)) {
      const source = file.object === version.Object ? file : earlier.find(p => p.object === version.Object) || file;
      const review = reviewOf.get(file.id);
      const status = file.object !== version.Object ? "Earlier version"
        : review?.digest && review.digest === (version.Digest || "") ? String(review.decision || "Reviewed").slice(0, 40)
        : file.supersededBy ? "Superseded" : file.archivedAt ? "Archived" : "Not reviewed";
      out.push({ evidenceId: file.id, object: version.Object, digest: version.Digest || "", form: version.Form,
        date: version.Uploaded, filename: nameOf(source), title: String(source.title || "").slice(0, 300),
        description: String(source.Description || "").slice(0, 600), source: String(source.source || "").slice(0, 80),
        connector: String(source.connector || source.collector || source.integration || "").slice(0, 120),
        fileBytes: Number(source.fileBytes) || null, uploadedBy: source.uploadedBy ? "recorded" : "", status,
        current: file.object === version.Object && !file.supersededBy && !file.archivedAt, archived: !!file.archivedAt });
    }
  }
  return out;
}

/** Map control id -> Set of evidence ids linked directly or through evidence-mapping. */
export function controlLinks(vault, mappings) {
  const links = new Map();
  const add = (control, evidence) => {
    if (!control || !evidence) return;
    if (!links.has(control)) links.set(control, new Set());
    links.get(control).add(evidence);
  };
  for (const file of vault) if (!file.practice && file.source !== "replay") add(file.Control, file.id);
  for (const link of mappings) if (link.source !== "replay" && !link.practice) add(link.Control, link.Evidence);
  return links;
}

export function statusFor(prior, current) {
  if (!prior && !current) return "none";
  if (!current) return "missing";
  if (!prior) return "new";
  if ((prior.digest && prior.digest === current.digest) || family(prior.filename) === family(current.filename) &&
      extensionOf(prior.filename) === extensionOf(current.filename) && prior.form === current.form) return "renewed";
  return "changed";
}

const cell = version => version && { evidenceId: version.evidenceId, filename: version.filename || "Untitled evidence",
  date: String(version.date || "").slice(0, 10), status: version.status, link: "/evidence-vault#" + version.evidenceId };

/**
 * Build the owner-grouped comparison.
 * records: {controls, vault, history, mappings, reviews}
 * options: {periods, mine, email, owner}
 */
export function compareOwners(records, { periods, mine = false, email = "", owner = "" } = {}) {
  const { controls = [], vault = [], history = [], mappings = [], reviews = [] } = records;
  const versions = evidenceVersions(vault, history, reviews);
  const links = controlLinks(vault, mappings);
  const pick = (ids, period) => versions.filter(v => ids.has(v.evidenceId) && inPeriod(v.date, period))
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || a.evidenceId.localeCompare(b.evidenceId))[0] || null;
  const me = ownerKey(email);
  const groups = new Map();
  for (const control of [...controls].sort((a, b) => String(a.title || a.id).localeCompare(String(b.title || b.id)))) {
    if (control.practice) continue;
    const key = ownerKey(control.Owner);
    if (mine && (key === UNASSIGNED || key !== me)) continue;
    if (owner && key !== ownerKey(owner)) continue;
    const ids = links.get(control.id) || new Set();
    const prior = pick(ids, periods.prior), current = pick(ids, periods.current);
    const status = statusFor(prior, current);
    if (!groups.has(key)) groups.set(key, { owner: key, label: key === UNASSIGNED ? "Unassigned" : String(control.Owner).trim().slice(0, 200),
      counts: { renewed: 0, changed: 0, missing: 0, new: 0 }, controls: [] });
    const group = groups.get(key);
    if (status !== "none") group.counts[status]++;
    group.controls.push({ controlId: control.id, title: String(control.title || control.id).slice(0, 300),
      testProcedure: String(control["Test procedure"] || "").slice(0, 600), status, prior: cell(prior), current: cell(current) });
  }
  const owners = [...groups.values()].sort((a, b) =>
    (a.owner === UNASSIGNED) - (b.owner === UNASSIGNED) || a.label.localeCompare(b.label));
  return { periods, owners };
}

/** Full prior-period version records for the guide, keyed by control id. */
export function priorArtifacts(records, periods, controlIds) {
  const versions = evidenceVersions(records.vault || [], records.history || [], records.reviews || []);
  const links = controlLinks(records.vault || [], records.mappings || []);
  const out = new Map();
  for (const id of controlIds) {
    const ids = links.get(id) || new Set();
    const found = versions.filter(v => ids.has(v.evidenceId) && inPeriod(v.date, periods.prior))
      .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
    if (found) out.set(id, found);
  }
  return out;
}
