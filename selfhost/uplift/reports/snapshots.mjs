/**
 * Board snapshots: one sealed, immutable record of the program per reporting period.
 *
 * Storage uses the encrypted tenant record store, so snapshots inherit tenant row
 * security, envelope encryption and key rotation with no new table. Each snapshot
 * is two records with the same identifier:
 *   board-snapshot-index   a small summary row used for listing and pagination
 *   board-snapshots        the full sealed content, read only by its identifier
 * The identifier is derived from the period key, so a period has one snapshot. The
 * content carries a SHA-256 digest over its canonical JSON. The index repeats the
 * digest, and every read recomputes it, so any later change to either record shows
 * as an integrity mismatch rather than silently rewriting history.
 *
 * Board outcomes for a decision are separate append-only records, so recording what
 * the board decided never alters the sealed snapshot.
 */
import { createHash } from "node:crypto";
import { acceptanceStatus, isActionClosed, riskAssessment, scoreLevel } from "../../risk-register.mjs";
import { observation } from "../executive-overview/metrics.mjs";
import { METRICS, OUTCOMES, comparePeriods, parsePeriod } from "./periods.mjs";

export const INDEX_KIND = "board-snapshot-index";
export const SNAPSHOT_KIND = "board-snapshots";
export const OUTCOME_KIND = "board-decision-outcomes";
export const DEFAULT_PAGE = 12;
export const MAX_PAGE = 50;
export const MAX_DECISIONS = 8;
export const MAX_CUSTOM = 4;
export const MAX_CANDIDATES = 12;
export const MAX_RISKS = 500;
export const LIMITS = { summary: 2000, title: 160, ask: 600, context: 1200, option: 160, options: 4, owner: 160, note: 1000 };

const BANDS = ["Low", "Medium", "High", "Critical"];
const DAY = 86400000;
const str = (value) => (typeof value === "string" ? value : "");
const validDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(str(value)) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
const daysBetween = (from, to) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY);
const href = (kind, id) => "/" + kind + "#" + encodeURIComponent(id);

/** Stable record identifier for one period, shaped as a version 5 style UUID. */
export function snapshotId(key) {
  if (!parsePeriod(key)) throw Error("Invalid period");
  const hex = createHash("sha256").update("cisokit-board-snapshot:" + key).digest("hex").slice(0, 32).split("");
  hex[12] = "5";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
}

/** JSON with object keys sorted at every level, so the digest does not depend on key order. */
export function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return "{" + Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  return JSON.stringify(value ?? null);
}
export const digestOf = (content) => createHash("sha256").update(canonical(content)).digest("hex");

/** Snapshot metrics from the executive overview. Unknown measures stay null. */
export function metricsFrom(overview) {
  const values = observation(overview);
  const counts = overview.checks?.counts ?? {};
  values.failedChecks = overview.checks?.state === "ok" ? (counts.Failed || 0) + (counts.Error || 0) : null;
  values.openAudits = Number.isFinite(overview.audit?.open) ? overview.audit.open : null;
  return Object.fromEntries(METRICS.map((m) => [m.key, Number.isFinite(values[m.key]) ? values[m.key] : null]));
}

/** Open risks with their current band, highest first. Residual ratings win once assessed. */
export function riskRows(risks = [], actions = [], today) {
  return risks.filter((r) => r && !r.closedAt).map((r) => {
    const a = riskAssessment(r, actions, today);
    const current = a.residualAssessed ? a.residualScore : a.inherentScore;
    return {
      id: str(r.id), title: str(r.title) || "Untitled risk", owner: str(r.Owner),
      inherent: a.inherentLevel, residual: a.residualLevel, band: scoreLevel(current), score: current ?? 0,
      response: str(r.Response), acceptance: a.acceptance, acceptanceExpiry: str(r["Acceptance expiry"] || r["Review date"]),
    };
  }).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, MAX_RISKS);
}

const card = (fields) => ({ options: [], recommendation: "", owner: "", dueDate: "", href: "", context: "", ...fields });

/**
 * Decisions the program needs from leadership, drawn from recorded facts only:
 * expiring or expired risk acceptances, severe risks with no chosen treatment,
 * long overdue remediation, open requirement gaps and an audit milestone with
 * outstanding requests. No financial model or proprietary weighting is applied.
 */
export function decisionCandidates({ overview, risks = [], actions = [], today }) {
  const out = [];
  const soon = (date) => validDay(date) && daysBetween(today, date) <= 30;
  for (const risk of risks) {
    if (risk.closedAt) continue;
    const status = acceptanceStatus(risk, today);
    const expiry = str(risk["Acceptance expiry"] || risk["Review date"]);
    if (status === "Expired" || (status === "Approved" && soon(expiry))) {
      out.push(card({ id: "acceptance:" + risk.id, type: "acceptance", severity: status === "Expired" ? "high" : "medium",
        title: (status === "Expired" ? "Acceptance expired: " : "Acceptance ends soon: ") + (str(risk.title) || "Untitled risk"),
        ask: "Renew the acceptance for another period, or direct the owner to treat the risk.",
        context: "Accepted until " + (expiry || "an unrecorded date") + ". " + (str(risk["Acceptance rationale"] || risk.Treatment) || "No rationale recorded."),
        options: ["Renew acceptance", "Fund treatment", "Transfer the risk"], recommendation: "",
        owner: str(risk.Owner), dueDate: expiry, href: href("risks", risk.id) }));
      continue;
    }
    const a = riskAssessment(risk, actions, today);
    const level = a.residualAssessed ? a.residualLevel : a.inherentLevel;
    if ((level === "High" || level === "Critical") && !risk.Response) {
      out.push(card({ id: "treatment:" + risk.id, type: "treatment", severity: level === "Critical" ? "high" : "medium",
        title: "Choose a treatment: " + (str(risk.title) || "Untitled risk"),
        ask: "Agree how the organization responds to this " + level.toLowerCase() + " risk.",
        context: "Rated " + level + " with no recorded response." + (risk.Owner ? "" : " No owner assigned."),
        options: ["Mitigate", "Accept", "Transfer", "Avoid"], recommendation: "Mitigate",
        owner: str(risk.Owner), dueDate: str(risk["Review date"]), href: href("risks", risk.id) }));
    }
  }
  const late = actions.filter((r) => !isActionClosed(r.Status) && validDay(r["Due date"]) && daysBetween(r["Due date"], today) >= 14)
    .sort((x, y) => x["Due date"].localeCompare(y["Due date"])).slice(0, 3);
  for (const action of late) {
    const days = daysBetween(action["Due date"], today);
    out.push(card({ id: "overdue:" + action.id, type: "overdue", severity: days >= 60 ? "high" : "medium",
      title: "Overdue remediation: " + (str(action.title) || "Untitled action"),
      ask: "Confirm a new committed date, add resources, or escalate the blocker.",
      context: days + " days past the " + action["Due date"] + " due date.",
      options: ["Set a new date", "Add resources", "Escalate"], owner: str(action.Owner), dueDate: action["Due date"], href: href("actions", action.id) }));
  }
  const gaps = (overview?.readiness?.frameworks ?? []).filter((f) => f.Gap > 0).sort((x, y) => y.Gap - x.Gap).slice(0, 2);
  for (const f of gaps) {
    out.push(card({ id: "coverage:" + f.id, type: "coverage", severity: f.value !== null && f.value < 50 ? "high" : "medium",
      title: "Close requirement gaps: " + str(f.title),
      ask: "Approve the owners and time needed to close the open gaps, or agree to defer them.",
      context: f.Gap + " of " + f.total + " requirements have no covering control. " + f.Partial + " are partly covered.",
      options: ["Approve the plan", "Defer to next period"], href: "/control-crosswalk" }));
  }
  const audit = overview?.audit;
  if (audit?.state === "scheduled" && audit.next.days >= 0 && audit.next.days <= 45 && audit.requests.outstanding.count > 0) {
    out.push(card({ id: "audit:" + audit.next.id, type: "audit", severity: audit.requests.late.count ? "high" : "medium",
      title: "Audit readiness: " + str(audit.next.title),
      ask: "Confirm the engagement proceeds on schedule with the outstanding requests assigned.",
      context: audit.requests.outstanding.count + " requests outstanding, " + audit.requests.late.count + " late. Next date " + audit.next.date + ".",
      options: ["Proceed on schedule", "Request a new date"], dueDate: audit.next.date, href: "/audits#" + encodeURIComponent(audit.next.id) }));
  }
  const rank = { high: 0, medium: 1 };
  return out.sort((x, y) => rank[x.severity] - rank[y.severity] || (x.dueDate || "9999").localeCompare(y.dueDate || "9999"))
    .slice(0, MAX_CANDIDATES);
}

const text = (value, limit) => (typeof value === "string" ? value.replace(/\p{Cc}/gu, (c) => (c === "\n" ? c : " ")).trim() : "");
const fail = (code, message) => ({ error: { code, message } });

/** Validates a custom decision card. */
export function customDecision(input, index) {
  if (!input || typeof input !== "object") return fail("invalid-decision", "Each custom decision needs a title and an ask.");
  const title = text(input.title), ask = text(input.ask);
  if (!title || !ask) return fail("invalid-decision", "Each custom decision needs a title and an ask.");
  const options = Array.isArray(input.options) ? input.options.map((o) => text(o)).filter(Boolean) : [];
  const dueDate = text(input.dueDate);
  const context = text(input.context), recommendation = text(input.recommendation), owner = text(input.owner);
  if (title.length > LIMITS.title || ask.length > LIMITS.ask || context.length > LIMITS.context || owner.length > LIMITS.owner ||
      options.length > LIMITS.options || options.some((o) => o.length > LIMITS.option) || recommendation.length > LIMITS.option)
    return fail("decision-too-long", "A custom decision is longer than the allowed size.");
  if (dueDate && !validDay(dueDate)) return fail("invalid-decision-date", "Use a real calendar date for the decision deadline.");
  if (recommendation && options.length && !options.includes(recommendation))
    return fail("invalid-recommendation", "The recommendation must be one of the options.");
  return { value: card({ id: "custom:" + (index + 1), type: "custom", severity: "medium", title, ask, context, options, recommendation, owner, dueDate }) };
}

/**
 * Validates the seal request against the server computed candidates.
 * include: candidate ids to keep (all by default). recommendations: chosen option per candidate.
 */
export function sealRequest(body, candidates) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("invalid-request", "Send the period and report details as JSON.");
  const summary = text(body.summary);
  if (summary.length > LIMITS.summary) return fail("summary-too-long", "Keep the summary under " + LIMITS.summary + " characters.");
  const byId = new Map(candidates.map((c) => [c.id, c]));
  let include = candidates.map((c) => c.id);
  if (body.include !== undefined) {
    if (!Array.isArray(body.include) || body.include.some((id) => !byId.has(id)))
      return fail("unknown-decision", "A selected decision is no longer open. Refresh the draft and choose again.");
    include = [...new Set(body.include)];
  }
  const recommendations = body.recommendations && typeof body.recommendations === "object" ? body.recommendations : {};
  const decisions = [];
  for (const id of include) {
    const item = { ...byId.get(id) };
    const choice = recommendations[id];
    if (choice !== undefined && choice !== "") {
      if (!item.options.includes(choice)) return fail("invalid-recommendation", "The recommendation must be one of the options.");
      item.recommendation = choice;
    }
    decisions.push(item);
  }
  const custom = body.custom === undefined ? [] : body.custom;
  if (!Array.isArray(custom) || custom.length > MAX_CUSTOM) return fail("too-many-custom", "Add at most " + MAX_CUSTOM + " custom decisions.");
  for (const [i, entry] of custom.entries()) {
    const result = customDecision(entry, i);
    if (result.error) return result;
    decisions.push(result.value);
  }
  if (decisions.length > MAX_DECISIONS) return fail("too-many-decisions", "A board snapshot holds at most " + MAX_DECISIONS + " decisions.");
  return { value: { summary, decisions } };
}

/** The sealed content. Everything a later report needs is copied in, so reports never reread live records. */
export function buildContent({ period, overview, risks = [], actions = [], capturedAt, capturedBy, company = "", summary = "", decisions = [] }) {
  const register = riskRows(risks, actions, overview.today);
  return {
    version: 1,
    period: { key: period.key, type: period.type, label: period.label, start: period.start, end: period.end },
    capturedAt, capturedBy: str(capturedBy), company: str(company).slice(0, 200), asOf: overview.today,
    summary,
    metrics: metricsFrom(overview),
    frameworks: (overview.readiness?.frameworks ?? []).slice(0, 20).map((f) => ({
      id: str(f.id), title: str(f.title), value: Number.isFinite(f.value) ? f.value : null, total: f.total, Covered: f.Covered, Partial: f.Partial, Gap: f.Gap })),
    readinessSource: overview.readiness?.source ?? "none",
    bands: Object.fromEntries(BANDS.map((b) => [b, register.filter((r) => r.band === b).length])),
    risks: register,
    priorities: (overview.priorities?.top ?? []).slice(0, 5).map((p) => ({ title: str(p.title), impact: str(p.impact), owner: str(p.owner), deadline: str(p.deadline), action: str(p.action) })),
    decisions,
  };
}

/** Small index row. Listing reads only these. */
export function indexRow(id, content, digest) {
  const m = content.metrics;
  return {
    title: "Board snapshot " + content.period.label, snapshot: id, period: content.period, capturedAt: content.capturedAt, capturedBy: content.capturedBy,
    digest, headline: { readiness: m.readiness, severeRisks: m.severeRisks, overdueActions: m.overdueActions }, decisions: content.decisions.length,
  };
}

/** Integrity of a stored snapshot: the content digest, the index digest and the identifier all agree. */
export function verify(index, payload) {
  if (!payload?.content || !parsePeriod(payload.content.period?.key)) return "missing";
  const digest = digestOf(payload.content);
  const ok = digest === payload.digest && (!index || index.digest === digest) && payload.id === snapshotId(payload.content.period.key);
  return ok ? "verified" : "mismatch";
}

/** Index rows that belong to a real period, newest first. Rows whose identifier does not match are dropped. */
export function orderedIndex(rows = []) {
  return rows.filter((r) => parsePeriod(r?.period?.key) && r.id === snapshotId(r.period.key))
    .map((r) => ({ id: r.id, period: parsePeriod(r.period.key), capturedAt: str(r.capturedAt), capturedBy: str(r.capturedBy), digest: str(r.digest),
      headline: r.headline ?? {}, decisions: Number.isInteger(r.decisions) ? r.decisions : 0 }))
    .sort((a, b) => comparePeriods(a.period, b.period));
}

/** Cursor pagination over the index. The cursor is the last period key on the previous page. */
export function page(rows, { limit, cursor, type } = {}) {
  const size = limit === undefined || limit === "" ? DEFAULT_PAGE : Number(limit);
  if (!Number.isInteger(size) || size < 1 || size > MAX_PAGE) return fail("invalid-limit", "Ask for between 1 and " + MAX_PAGE + " snapshots.");
  if (type !== undefined && type !== "" && !["month", "quarter"].includes(type)) return fail("invalid-type", "Filter by month or quarter.");
  let all = orderedIndex(rows);
  if (type) all = all.filter((r) => r.period.type === type);
  let start = 0;
  if (cursor !== undefined && cursor !== "") {
    const at = all.findIndex((r) => r.period.key === cursor);
    if (!parsePeriod(cursor) || at < 0) return fail("invalid-cursor", "The page cursor is not a known snapshot. Start from the first page.");
    start = at + 1;
  }
  const items = all.slice(start, start + size);
  const more = start + size < all.length;
  return { value: { items, total: all.length, nextCursor: more ? items.at(-1).period.key : null } };
}

/** The sealed snapshot immediately before this one, of the same period type. */
export function previousOf(rows, key) {
  const target = parsePeriod(key);
  return orderedIndex(rows).find((r) => r.period.type === target?.type && r.period.end < target.end) ?? null;
}

const bandRank = (band) => BANDS.indexOf(band);

/** Movement from an earlier snapshot to a later one. */
export function movement(current, previous) {
  const metrics = METRICS.map((m) => {
    const to = current.metrics?.[m.key] ?? null;
    if (!previous) return { key: m.key, label: m.label, unit: m.unit, to, direction: "none" };
    const from = previous.metrics?.[m.key] ?? null;
    const delta = Number.isFinite(from) && Number.isFinite(to) ? to - from : null;
    const direction = delta === null ? "unknown" : delta === 0 || m.better === "none" ? "flat" :
      (delta > 0) === (m.better === "up") ? "better" : "worse";
    return { key: m.key, label: m.label, unit: m.unit, from, to, delta, direction };
  });
  if (!previous) return { previous: null, metrics, risks: null, decisions: null };
  const before = new Map((previous.risks ?? []).map((r) => [r.id, r]));
  const now = new Map((current.risks ?? []).map((r) => [r.id, r]));
  const pick = (r, from) => ({ id: r.id, title: r.title, band: r.band, ...(from !== undefined && { from }) });
  const risks = { added: [], resolved: [], escalated: [], improved: [] };
  for (const r of now.values()) {
    const old = before.get(r.id);
    if (!old) risks.added.push(pick(r));
    else if (bandRank(r.band) > bandRank(old.band)) risks.escalated.push(pick(r, old.band));
    else if (bandRank(r.band) < bandRank(old.band)) risks.improved.push(pick(r, old.band));
  }
  for (const r of before.values()) if (!now.has(r.id)) risks.resolved.push(pick(r));
  const earlier = new Set((previous.decisions ?? []).map((d) => d.id));
  const decisions = {
    repeated: (current.decisions ?? []).filter((d) => d.type !== "custom" && earlier.has(d.id)).map((d) => d.id),
    cleared: (previous.decisions ?? []).filter((d) => d.type !== "custom" && !(current.decisions ?? []).some((c) => c.id === d.id)).map((d) => ({ id: d.id, title: d.title })),
  };
  return { previous: { key: previous.period.key, label: previous.period.label }, metrics, risks, decisions };
}

/** Validates a board outcome for one decision in a sealed snapshot. */
export function outcomeRequest(body, content, decisionId) {
  if (!content.decisions.some((d) => d.id === decisionId)) return fail("unknown-decision", "This snapshot has no such decision.");
  const outcome = body?.outcome, note = text(body?.note);
  if (!OUTCOMES.includes(outcome)) return fail("invalid-outcome", "Choose " + OUTCOMES.join(", ") + ".");
  if (note.length > LIMITS.note) return fail("note-too-long", "Keep the note under " + LIMITS.note + " characters.");
  return { value: { outcome, note } };
}

/** Latest recorded outcome per decision, with the count of earlier entries kept as history. */
export function latestOutcomes(rows = [], snapshot) {
  const byDecision = {};
  for (const row of rows.filter((r) => r.snapshot === snapshot).sort((a, b) => str(a.at).localeCompare(str(b.at)))) {
    const prior = byDecision[row.decision];
    byDecision[row.decision] = { outcome: row.outcome, note: str(row.note), actor: str(row.actor), at: str(row.at), revisions: prior ? prior.revisions + 1 : 0 };
  }
  return byDecision;
}
