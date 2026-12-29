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
 * Period membership uses each version's original upload time. A metadata-only
 * revision reseals the same bytes and keeps that time, so it never moves an
 * old file into the current period. Superseded records are resolved to the
 * visible head of their lineage, whose history already holds the earlier
 * versions.
 *
 * Pure functions over tenant-scoped records supplied by the caller.
 */
import { createHash } from "node:crypto";
import { validPeriod, validPriorAudit, versionsFor } from "../../audit-period.mjs";

export const STATUSES = Object.freeze(["renewed", "changed", "missing", "new", "none"]);
export const STATUS_LABELS = Object.freeze({ renewed: "Renewed", changed: "Changed", missing: "Missing this year",
  new: "New this year", none: "No evidence" });
export const UNASSIGNED = "unassigned";
const DAY = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);

/** Normalized owner identity: full lowercase trimmed text, empty becomes "unassigned". Never truncated. */
export const ownerKey = value => String(value ?? "").normalize("NFKC").trim().toLowerCase() || UNASSIGNED;
/** Collision resistant opaque group id for URLs and record keys. */
export const groupIdOf = key => key === UNASSIGNED ? UNASSIGNED : createHash("sha256").update("owner|" + key).digest("hex").slice(0, 40);
/** Display label only. Grouping and authorization always use the full key. */
const displayLabel = value => { const text = String(value).trim(); return text.length > 200 ? text.slice(0, 197) + "..." : text; };

/**
 * Resolve the two periods. Default: this year is the 365 days ending today,
 * last year is the 365 days before it. With audit and prior ids, use each
 * audit's Period start and end after validation. Any earlier non-practice
 * audit that ends before the current one starts may be chosen, as long as
 * the pair does not form a prior-audit cycle (validPriorAudit).
 * Returns {current, prior} or {error, status}.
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
const extensionOf = name => (/\.([\p{L}\p{N}]{1,8})$/u.exec(String(name || ""))?.[1] || "").toLowerCase();

/** Name family: strips only recognized period and version markers, keeps Unicode letters and digits. */
export const family = name => String(name || "").normalize("NFKC").toLowerCase().replace(/\.[\p{L}\p{N}]{1,8}$/u, "")
  .replace(/(?<!\p{N})(?:19|20)\d{2}(?:[-_ .]?(?:1[0-2]|0?[1-9]))?(?:[-_ .]?(?:3[01]|[12]\d|0?[1-9]))?(?!\p{N})/gu, " ")
  .replace(/(?<![\p{L}\p{N}])(?:q[1-4]|h[12]|fy\d{2,4}|v\d{1,3})(?![\p{L}\p{N}])/gu, " ")
  .replace(/[^\p{L}\p{N}]+/gu, "");
const safeId = value => typeof value === "string" && /^[\w .:-]{1,80}$/.test(value) ? value : "";
const atIso = value => { const at = Date.parse(value); return Number.isFinite(at) ? new Date(at).toISOString() : ""; };
const methodOf = row => row.form === "attestation" ? "attestation" : row.source === "connector" ? "connector" : "upload";

/** Follow supersededBy to the visible head of a lineage (bounded). */
function headOf(id, byId) {
  let row = byId.get(id), hops = 0;
  while (row?.supersededBy && byId.has(row.supersededBy) && hops++ < 50) row = byId.get(row.supersededBy);
  return row;
}

/**
 * Human review bound to one exact version: same revision, digest and record
 * timestamp, as the vault requires. The head version uses the live review row
 * and shows "Review outdated" when that row no longer binds. Earlier versions
 * use the latest bound review event. Returns a short label.
 */
function reviewLabel(source, isHead, reviewOf, events) {
  const bound = r => r && r.revision === (source.revision || "") && r.digest === (source.digest || "") &&
    !!r.atVersion && r.atVersion === atIso(source.updated);
  if (isHead) {
    const live = reviewOf.get(source.id);
    if (live) return bound(live) ? String(live.decision || "Reviewed").slice(0, 40) : "Review outdated";
    if (events.some(e => e.record === source.id)) return "Not reviewed";
  }
  const event = events.filter(bound).sort((a, b) => String(b.reviewedAt || "").localeCompare(String(a.reviewedAt || "")))[0];
  if (!event || event.decision === "Clear") return isHead ? "Not reviewed" : "Earlier version, not reviewed";
  return String(event.decision || "Reviewed").slice(0, 40) + (isHead ? "" : " (earlier version)");
}

/**
 * Every dated evidence version with the fields the comparison and guide need.
 * One entry per visible lineage head and distinct upload.
 */
export function evidenceVersions(vault, history, reviews = [], events = []) {
  const reviewOf = new Map(reviews.map(r => [r.id, r]));
  const reviewEvents = events.filter(e => e && e.action === "review" && e.kind === "evidence-vault");
  const byId = new Map(vault.map(r => [r.id, r]));
  const out = [];
  for (const file of vault) {
    if (file.practice || file.source === "replay") continue;
    // A superseded record's versions are copied into its successor's history.
    if (file.supersededBy && byId.has(file.supersededBy)) continue;
    const earlier = history.filter(h => h.kind === "evidence-vault" && h.previous?.id === file.id).map(h => h.previous);
    const found = new Map();
    for (const version of versionsFor(file, history)) {
      const isHead = file.object === version.Object;
      const source = isHead ? file : earlier.find(p => p.object === version.Object) || file;
      const date = source.uploadedAt || source.versionedAt || source.updated || version.Uploaded;
      const provenance = source.provenance && typeof source.provenance === "object" ? source.provenance : {};
      const entry = { evidenceId: file.id, object: version.Object, digest: version.Digest || "", form: version.Form || "file",
        version: version.Version, date, filename: nameOf(source), title: String(source.title || "").slice(0, 300),
        description: String(source.Description || "").slice(0, 600), source: String(source.source || "").slice(0, 80),
        method: methodOf(source), collector: safeId(provenance.collector), check: safeId(provenance.check),
        connector: String(source.connector || source.integration || "").slice(0, 120),
        fileBytes: Number(source.fileBytes) || null, uploadedBy: source.uploadedBy ? "recorded" : "",
        status: reviewLabel(source, isHead, reviewOf, reviewEvents), head: isHead, archived: !!file.archivedAt };
      // A metadata revision reseals identical bytes and keeps the upload time; show that upload once, preferring the head.
      const key = (entry.digest || entry.object) + "|" + atIso(date);
      const have = found.get(key);
      if (!have || (isHead && !have.head)) found.set(key, entry);
    }
    out.push(...found.values());
  }
  return out;
}

/** Map control id -> Set of visible lineage head ids linked directly or through evidence-mapping. */
export function controlLinks(vault, mappings) {
  const byId = new Map(vault.map(r => [r.id, r]));
  const links = new Map();
  const add = (control, evidence) => {
    const head = evidence && headOf(evidence, byId);
    if (!control || !head || head.practice || head.source === "replay") return;
    if (!links.has(control)) links.set(control, new Set());
    links.get(control).add(head.id);
  };
  for (const file of vault) if (!file.practice && file.source !== "replay") add(file.Control, file.id);
  for (const link of mappings) if (link.source !== "replay" && !link.practice) add(link.Control, link.Evidence);
  return links;
}

/** One version per period under a total order, so the table, export, cache and guide always agree. */
export function pickVersion(versions, ids, period) {
  return versions.filter(v => ids.has(v.evidenceId) && inPeriod(v.date, period))
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || a.evidenceId.localeCompare(b.evidenceId) ||
      String(a.object).localeCompare(String(b.object)))[0] || null;
}

export function statusFor(prior, current) {
  if (!prior && !current) return "none";
  if (!current) return "missing";
  if (!prior) return "new";
  if ((prior.method || "upload") !== (current.method || "upload")) return "changed";
  if (prior.digest && prior.digest === current.digest) return "renewed";
  const a = family(prior.filename), b = family(current.filename);
  const sameName = a ? a === b : String(prior.filename || "").toLowerCase() === String(current.filename || "").toLowerCase();
  if (sameName && extensionOf(prior.filename) === extensionOf(current.filename) && prior.form === current.form &&
      (prior.collector || "") === (current.collector || "") && (prior.check || "") === (current.check || "")) return "renewed";
  return "changed";
}

const cell = version => version && { evidenceId: version.evidenceId, filename: version.filename || "Untitled evidence",
  date: String(version.date || "").slice(0, 10), status: version.status, version: version.version, earlier: !version.head,
  archived: version.archived, link: "/evidence-vault" + (version.archived ? "?archived=1" : "") + "#" + version.evidenceId };

function prepared(records) {
  const { vault = [], history = [], mappings = [], reviews = [], events = [] } = records;
  return { versions: evidenceVersions(vault, history, reviews, events), links: controlLinks(vault, mappings) };
}

/**
 * Build the owner-grouped comparison.
 * records: {controls, vault, history, mappings, reviews, events}
 * options: {periods, mine, email, group}  group is a group id from groupIdOf.
 */
export function compareOwners(records, { periods, mine = false, email = "", group: only = "" } = {}) {
  const { controls = [] } = records;
  const { versions, links } = prepared(records);
  const me = ownerKey(email);
  const groups = new Map();
  for (const control of [...controls].sort((a, b) => String(a.title || a.id).localeCompare(String(b.title || b.id)))) {
    if (control.practice) continue;
    const key = ownerKey(control.Owner);
    const gid = groupIdOf(key);
    if (mine && (key === UNASSIGNED || key !== me)) continue;
    if (only && gid !== only) continue;
    const ids = links.get(control.id) || new Set();
    const prior = pickVersion(versions, ids, periods.prior), current = pickVersion(versions, ids, periods.current);
    const status = statusFor(prior, current);
    if (!groups.has(key)) groups.set(key, { id: gid, owner: key,
      label: key === UNASSIGNED ? "Unassigned" : displayLabel(control.Owner), mine: key !== UNASSIGNED && key === me,
      counts: { renewed: 0, changed: 0, missing: 0, new: 0 }, controls: [], artifacts: new Map() });
    const entry = groups.get(key);
    if (status !== "none") entry.counts[status]++;
    if (prior) entry.artifacts.set(control.id, prior);
    entry.controls.push({ controlId: control.id, title: String(control.title || control.id).slice(0, 300),
      testProcedure: String(control["Test procedure"] || "").slice(0, 600), status, prior: cell(prior), current: cell(current) });
  }
  const owners = [...groups.values()].sort((a, b) =>
    (a.owner === UNASSIGNED) - (b.owner === UNASSIGNED) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  return { periods, owners };
}

/** Strip server-only fields before a group leaves the API. */
export const publicGroup = ({ artifacts, ...group }) => group;
