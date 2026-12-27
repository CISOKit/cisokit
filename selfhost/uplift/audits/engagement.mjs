/**
 * Audit engagement management: scope, milestones, the request board,
 * deadlines, bottlenecks, sampled versions and closure readiness.
 *
 * Pure functions over tenant-scoped records. Routes supply the rows and
 * persist the results. Nothing here reads storage or the clock directly
 * except through the `today` argument.
 */
import { createHash } from "node:crypto";
import { validDate, versionsFor } from "../../audit-period.mjs";

export const MILESTONES = [
  { key: "kickoff", label: "Kickoff" },
  { key: "fieldworkStart", label: "Fieldwork starts" },
  { key: "fieldworkEnd", label: "Fieldwork ends" },
  { key: "reportDue", label: "Report due" },
];

// Board columns in working order. Unknown statuses fall back to Requested.
export const STAGES = [
  { key: "requested", label: "Requested", statuses: ["Open"] },
  { key: "revision", label: "Needs revision", statuses: ["Returned"] },
  { key: "review", label: "Awaiting review", statuses: ["Responded"] },
  { key: "accepted", label: "Accepted", statuses: ["Accepted", "Approved"] },
  { key: "withdrawn", label: "Withdrawn", statuses: ["Withdrawn"] },
];

export const LIMITS = { lead: 200, objectives: 4000, title: 300, request: 4000, reason: 2000, assignee: 200, controls: 200 };
export const DUE_SOON_DAYS = 7;
// A request waiting this many days in one stage is a bottleneck.
export const STALE_DAYS = 10;
export const DEFAULT_RESPONSE_DAYS = 14;

const DAY = 86400000;
const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const optional = (value, max) => value === undefined || value === null || (typeof value === "string" && value.length <= max);
const isoDay = value => (value instanceof Date ? value.toISOString() : String(value || "")).slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

export function stageOf(row) {
  const status = String(row?.Status || "Open").trim();
  return (STAGES.find(s => s.statuses.some(x => x.toLowerCase() === status.toLowerCase())) || STAGES[0]).key;
}
export const isResolved = row => ["accepted", "withdrawn"].includes(stageOf(row));

export function engagementOf(audit) {
  const e = audit?.engagement && typeof audit.engagement === "object" ? audit.engagement : {};
  return {
    controls: Array.isArray(e.controls) ? e.controls.filter(id => typeof id === "string") : [],
    milestones: e.milestones && typeof e.milestones === "object" ? e.milestones : {},
    lead: e.lead || "",
    objectives: e.objectives || "",
    responseDays: Number.isInteger(e.responseDays) ? e.responseDays : DEFAULT_RESPONSE_DAYS,
    revision: e.revision || null,
  };
}

/** The primary audit control first, then any additional controls in scope. */
export function scopeControls(audit) {
  return [...new Set([audit?.Control, ...engagementOf(audit).controls].filter(Boolean))];
}

/**
 * Validate a submitted engagement plan. Returns {value} or {error:{code,message}}.
 * Controls must exist in this tenant. Milestones must be valid dates in order.
 */
export function normalizeEngagement(input, { controls = [], audit = {} } = {}) {
  const fail = (code, message) => ({ error: { code, message } });
  if (!input || typeof input !== "object") return fail("invalid-plan", "Send the engagement plan.");
  const known = new Set(controls.map(c => c.id));
  const ids = input.controls ?? [];
  if (!Array.isArray(ids) || ids.length > LIMITS.controls || ids.some(id => typeof id !== "string"))
    return fail("invalid-controls", "Choose up to " + LIMITS.controls + " controls.");
  if (ids.some(id => !known.has(id))) return fail("unknown-control", "A selected control no longer exists. Reload and choose again.");
  const extra = [...new Set(ids)].filter(id => id !== audit.Control);
  const milestones = {};
  const raw = input.milestones ?? {};
  if (typeof raw !== "object" || Array.isArray(raw)) return fail("invalid-milestones", "Enter milestone dates as YYYY-MM-DD.");
  for (const { key, label } of MILESTONES) {
    const value = raw[key];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" || !validDate(value)) return fail("invalid-milestones", label + " needs a valid date.");
    milestones[key] = value;
  }
  const ordered = MILESTONES.map(m => milestones[m.key]).filter(Boolean);
  if (ordered.some((d, i) => i > 0 && d < ordered[i - 1]))
    return fail("milestone-order", "Milestones must run in order: kickoff, fieldwork start, fieldwork end, report due.");
  if (!optional(input.lead, LIMITS.lead)) return fail("invalid-lead", "Keep the audit lead under " + LIMITS.lead + " characters.");
  if (!optional(input.objectives, LIMITS.objectives)) return fail("invalid-objectives", "Keep the objectives under " + LIMITS.objectives + " characters.");
  const days = input.responseDays === undefined || input.responseDays === "" ? DEFAULT_RESPONSE_DAYS : Number(input.responseDays);
  if (!Number.isInteger(days) || days < 1 || days > 90) return fail("invalid-response-days", "Set a response window from 1 to 90 days.");
  return { value: { controls: extra, milestones, lead: (input.lead || "").trim(), objectives: (input.objectives || "").trim(), responseDays: days } };
}

/** Assignee, then the owner of the request control, then the owner of the primary control. */
export function requestOwner(row, audit, controls) {
  if (row.assignee) return row.assignee;
  const control = controls.find(c => c.id === (row.Control || audit?.Control));
  return control?.Owner || "";
}

/**
 * The version an auditor is reviewing. Sampled requests stay pinned to the
 * drawn object even when the vault later receives a newer version.
 */
export function sampledVersion(row, { samples = [], vault = [], history = [] } = {}) {
  if (!row.evidenceId || !row.objectId) return null;
  const file = vault.find(f => f.id === row.evidenceId);
  const versions = file ? versionsFor(file, history) : [];
  const pinned = versions.find(v => v.Object === row.objectId);
  const sample = samples.find(s => s.id === row.sample);
  const drawn = sample?.selectedVersions?.find(v => v.id === row.evidenceId);
  const current = versions.at(-1);
  return {
    evidenceId: row.evidenceId,
    title: row.attachment?.title || row.Sample || file?.title || "",
    version: row.attachment?.version ?? drawn?.version ?? pinned?.Version ?? null,
    sha256: row.evidenceDigest || drawn?.sha256 || pinned?.Digest || null,
    uploadedAt: row.attachment?.uploadedAt || drawn?.uploadedAt || pinned?.Uploaded || null,
    form: row.form || drawn?.form || pinned?.Form || "file",
    source: row.attachment ? "attached" : row.sample ? "sampled" : "linked",
    seed: sample?.seed || null,
    currentVersion: current?.Version ?? null,
    newerVersion: !!current && current.Object !== row.objectId,
  };
}

function lastActivity(row) {
  const times = [row.updated, row.resubmittedAt, row.acceptedAt, ...(row.comments || []).map(c => c.at)]
    .map(v => Date.parse(v instanceof Date ? v.toISOString() : v)).filter(Number.isFinite);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

export function requestCard(row, ctx) {
  const { audit, controls = [], today } = ctx;
  const stage = stageOf(row);
  const resolved = isResolved(row);
  const due = validDate(row["Due date"] || "") ? row["Due date"] : "";
  const daysLeft = due ? daysBetween(today, due) : null;
  const activity = lastActivity(row);
  const comments = Array.isArray(row.comments) ? row.comments : [];
  const control = controls.find(c => c.id === (row.Control || audit.Control));
  return {
    id: row.id, title: row.title || "Request", request: row["Evidence request"] || "", status: row.Status || "Open", stage,
    owner: requestOwner(row, audit, controls), assignee: row.assignee || "",
    control: control?.id || "", controlTitle: control?.title || "",
    due, daysLeft, overdue: !resolved && daysLeft !== null && daysLeft < 0,
    dueSoon: !resolved && daysLeft !== null && daysLeft >= 0 && daysLeft <= DUE_SOON_DAYS,
    lastActivity: activity, idleDays: activity ? Math.max(0, daysBetween(isoDay(activity), today)) : null,
    returns: comments.filter(c => c.action === "return").length,
    comments: comments.map(({ author, role, at, message, action }) => ({ author, role, at, message, action })),
    receipt: String(row.mode || "").toLowerCase() === "requests" || String(row.form || "").toLowerCase() === "receipt",
    hasFile: !!row.objectId, attachmentRevision: row.attachmentRevision || "",
    sampled: sampledVersion(row, ctx),
    accepted: row.acceptedAt ? { by: row.acceptedBy || "", at: row.acceptedAt, sha256: row.acceptedDigest || "" } : null,
    withdrawn: row.withdrawnAt ? { by: row.withdrawnBy || "", at: row.withdrawnAt, reason: row.withdrawnReason || "" } : null,
  };
}

/** Owners and stages that hold up the engagement, worst first. */
export function bottlenecks(cards) {
  const active = cards.filter(c => !["accepted", "withdrawn"].includes(c.stage));
  const byOwner = new Map();
  for (const card of active) {
    // Reviews wait on the audit team, not on the evidence owner.
    const who = card.stage === "review" ? "Audit reviewers" : card.owner || "Unassigned";
    const entry = byOwner.get(who) || { owner: who, open: 0, overdue: 0, returned: 0, stale: 0, oldestIdle: 0, requests: [] };
    entry.open++;
    if (card.overdue) entry.overdue++;
    if (card.stage === "revision") entry.returned++;
    if ((card.idleDays ?? 0) >= STALE_DAYS) entry.stale++;
    entry.oldestIdle = Math.max(entry.oldestIdle, card.idleDays ?? 0);
    entry.requests.push(card.id);
    byOwner.set(who, entry);
  }
  return [...byOwner.values()].map(entry => {
    const reasons = [];
    if (entry.overdue) reasons.push(entry.overdue + " overdue");
    if (entry.returned) reasons.push(entry.returned + " returned for revision");
    if (entry.stale) reasons.push(entry.stale + " idle " + STALE_DAYS + " days or more");
    if (entry.owner === "Unassigned") reasons.push("no owner");
    return { ...entry, reasons, severity: entry.overdue * 3 + entry.returned * 2 + entry.stale + (entry.owner === "Unassigned" ? 1 : 0) };
  }).filter(e => e.severity > 0).sort((a, b) => b.severity - a.severity || b.open - a.open || a.owner.localeCompare(b.owner));
}

export function milestoneStrip(audit, today) {
  const { milestones } = engagementOf(audit);
  const points = [
    ...MILESTONES.map(m => ({ key: m.key, label: m.label, date: milestones[m.key] || "" })),
  ];
  if (audit["Due date"] && validDate(audit["Due date"])) points.push({ key: "due", label: "Audit due", date: audit["Due date"] });
  if (audit["Period end"] && validDate(audit["Period end"])) points.push({ key: "periodEnd", label: "Period ends", date: audit["Period end"] });
  const dated = points.filter(p => p.date).sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key))
    .map(p => ({ ...p, daysLeft: daysBetween(today, p.date), state: p.date < today ? "past" : p.date === today ? "today" : "upcoming" }));
  return { points: dated, missing: points.filter(p => !p.date && MILESTONES.some(m => m.key === p.key)).map(p => p.label),
    next: dated.find(p => p.state !== "past") || null };
}

/** Blocking reasons for verified closure. Digest checks against storage run in the route. */
export function closureBlockers(audit, rows) {
  const blockers = [];
  if (audit.closedAt) blockers.push({ code: "closed", message: "This audit is already closed." });
  if (!rows.length) blockers.push({ code: "no-requests", message: "Add a request or draw a sample before closing." });
  const count = key => rows.filter(r => stageOf(r) === key).length;
  const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
  if (count("requested")) blockers.push({ code: "open", message: plural(count("requested"), "request is", "requests are") + " still open." });
  if (count("revision")) blockers.push({ code: "returned", message: plural(count("revision"), "request needs", "requests need") + " revision." });
  if (count("review")) blockers.push({ code: "review", message: plural(count("review"), "response is", "responses are") + " awaiting review." });
  const accepted = rows.filter(r => stageOf(r) === "accepted");
  if (rows.length && !accepted.length) blockers.push({ code: "nothing-accepted", message: "Accept at least one request before closing." });
  for (const row of accepted) {
    if (!row.objectId || !row.evidenceDigest)
      blockers.push({ code: "unverifiable", request: row.id, message: (row.title || "A request") + " has no sealed file to verify." });
    else if (row.acceptedDigest && row.acceptedDigest !== row.evidenceDigest)
      blockers.push({ code: "digest-changed", request: row.id, message: (row.title || "A request") + " changed after acceptance." });
  }
  return blockers;
}

export function buildBoard(audit, rows, ctx) {
  const today = ctx.today;
  const cards = rows.map(row => requestCard(row, { ...ctx, audit, today }))
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") || a.title.localeCompare(b.title));
  const counts = Object.fromEntries(STAGES.map(s => [s.key, cards.filter(c => c.stage === s.key).length]));
  const inPlay = cards.length - counts.withdrawn;
  const blockers = closureBlockers(audit, rows);
  const scope = scopeControls(audit).map(id => {
    const control = (ctx.controls || []).find(c => c.id === id);
    return { id, title: control?.title || "Missing control", owner: control?.Owner || "", primary: id === audit.Control,
      requests: cards.filter(c => c.control === id).length };
  });
  const e = engagementOf(audit);
  return {
    audit: { id: audit.id, title: audit.title, scope: audit.Scope || "", auditor: audit["Auditor email"] || "",
      periodStart: audit["Period start"] || "", periodEnd: audit["Period end"] || "", due: audit["Due date"] || "",
      closedAt: audit.closedAt || null, closedBy: audit.closedBy || null },
    engagement: { ...e, scope },
    stages: STAGES.map(s => ({ key: s.key, label: s.label, items: cards.filter(c => c.stage === s.key) })),
    counts: { ...counts, total: cards.length, overdue: cards.filter(c => c.overdue).length, dueSoon: cards.filter(c => c.dueSoon).length },
    progress: inPlay ? Math.round((counts.accepted / inPlay) * 100) : 0,
    deadlines: { overdue: cards.filter(c => c.overdue), dueSoon: cards.filter(c => c.dueSoon), milestones: milestoneStrip(audit, today) },
    bottlenecks: bottlenecks(cards),
    closure: audit.closure || null,
    closable: { ready: !blockers.length, blockers },
    today,
  };
}

/** Canonical closure record and its digest. Field order is fixed so the digest can be recomputed. */
export function closureRecord(audit, rows, { actor, at, statement, verified }) {
  const requests = [...rows].sort((a, b) => a.id.localeCompare(b.id)).map(r => ({
    id: r.id, status: r.Status, evidenceId: r.evidenceId || null, sha256: r.evidenceDigest || null,
    acceptedBy: r.acceptedBy || null, acceptedAt: r.acceptedAt || null, withdrawnBy: r.withdrawnBy || null,
  }));
  const body = { audit: audit.id, title: audit.title, periodStart: audit["Period start"] || "", periodEnd: audit["Period end"] || "",
    scope: scopeControls(audit), verifiedAt: at, verifiedBy: actor, statement, verifiedFiles: verified,
    accepted: requests.filter(r => /^(accepted|approved)$/i.test(r.status)).length,
    withdrawn: requests.filter(r => r.status === "Withdrawn").length, requests };
  return { ...body, sha256: createHash("sha256").update(JSON.stringify(body)).digest("hex") };
}

/** Recompute the closure digest, for pack recipients and tests. */
export function verifyClosure(closure) {
  if (!closure?.sha256) return false;
  const { sha256, ...body } = closure;
  return createHash("sha256").update(JSON.stringify(body)).digest("hex") === sha256;
}

export const BOARD_COLUMNS = ["Request ID", "Title", "Stage", "Status", "Owner", "Control", "Due date", "Days left", "Overdue",
  "Returns", "Comments", "Sampled version", "Sampled SHA-256", "Newer version in vault", "Accepted by", "Accepted at", "Withdrawn reason"];
export function boardRows(board) {
  const label = Object.fromEntries(STAGES.map(s => [s.key, s.label]));
  return [BOARD_COLUMNS, ...board.stages.flatMap(s => s.items).map(c => [c.id, c.title, label[c.stage], c.status, c.owner,
    c.controlTitle, c.due, c.daysLeft ?? "", c.overdue ? "Yes" : "No", c.returns, c.comments.length,
    c.sampled?.version ?? "", c.sampled?.sha256 ?? "", c.sampled?.newerVersion ? "Yes" : "No",
    c.accepted?.by ?? "", c.accepted?.at ?? "", c.withdrawn?.reason ?? ""])];
}

export { text as validText };
