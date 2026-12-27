/**
 * Executive overview measures, computed from the records a workspace already holds.
 *
 * Pure and synchronous. The API runs it against the tenant store, and the read-only
 * sample workspace runs it in the browser against its synthetic lists, so both show
 * the same definitions. Every measure carries the records that produced it, so each
 * number on the dashboard can open the list behind it.
 *
 * Three measures stay separate on purpose:
 * - readiness: requirements with a ready control (mapping, a passing test and current evidence)
 * - operations: controls whose latest passing test is dated and inside its cadence
 * - exposure: risk placement on the illustrative five by five matrix
 * There is no blended score and no likelihood of a breach. A measure with nothing to
 * count reports state "no-data" and a null value, never zero.
 */
import { cadenceDays } from "../../coverage.mjs";

const DAY = 86400000;
export const LEVELS = ["Very Low", "Low", "Medium", "High", "Very High"];
/** Most records listed in one drilldown. The count is always exact. */
export const DRILL_LIMIT = 250;
/** Observations kept in the trend payload. */
export const TREND_DAYS = 180;

const str = (value) => (typeof value === "string" ? value : value instanceof Date ? value.toISOString() : "");
const closed = (status) => /^(done|closed|complete|completed|resolved|cancelled|canceled)$/i.test(str(status).trim());
const retired = (status) => /^(retired|archived|inactive|decommissioned)$/i.test(str(status).trim());
const dayOf = (value) => {
  const text = str(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const at = Date.parse(text);
  return Number.isFinite(at) ? new Date(at).toISOString().slice(0, 10) : "";
};
const daysBetween = (from, to) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY);
const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);
const levelIndex = (level) => LEVELS.indexOf(str(level)) + 1;

/** Illustrative bands shared with the Risk register heatmap. */
export function riskBand(score) {
  if (!score) return null;
  if (score >= 20) return "Critical";
  if (score >= 12) return "High";
  if (score >= 6) return "Medium";
  return "Low";
}

/** Compact record reference for a drilldown table. */
function ref(kind, row, detail = "", date = "") {
  return { kind, id: str(row.id), title: str(row.title) || "Untitled", owner: str(row.Owner).trim(), detail, date };
}
function bucket(records) {
  return { count: records.length, records: records.slice(0, DRILL_LIMIT), truncated: records.length > DRILL_LIMIT };
}

/** Latest completed test date and result for a control. Scheduled assignments are not results. */
export function latestTest(control, tests = []) {
  const id = str(control.id);
  const done = tests
    .filter((t) => str(t.control) === id && str(t.result) && !(t.source === "assigned" && t.result === "Not run"))
    .map((t) => ({ at: str(t.recordedAt) || str(t.at), result: str(t.result) }))
    .filter((t) => Number.isFinite(Date.parse(t.at)))
    .sort((a, b) => a.at.localeCompare(b.at));
  const newest = done.at(-1);
  const storedAt = Number.isFinite(Date.parse(str(control["Last tested"]))) ? str(control["Last tested"]) : "";
  const stored = str(control["Test result"]);
  if (newest && (!storedAt || newest.at >= storedAt)) return { at: newest.at, result: newest.result };
  if (storedAt) return { at: storedAt, result: stored || "Not run" };
  // A manually entered result without a date is reported as undated rather than current.
  return { at: "", result: stored || "Not run" };
}

/**
 * Operational health: a control counts as healthy only when its latest result passed
 * and the test is dated inside the control's cadence.
 */
export function operations(controls = [], tests = [], now = Date.now()) {
  const groups = { current: [], retest: [], undated: [], failed: [], untested: [] };
  for (const control of controls) {
    const { at, result } = latestTest(control, tests);
    const cadence = cadenceDays(control);
    const age = at ? Math.floor((now - Date.parse(at)) / DAY) : null;
    if (result === "Failed" || result === "Error")
      groups.failed.push(ref("controls", control, result === "Error" ? "Test could not complete" : "Latest test failed", dayOf(at)));
    else if (result === "Passed" && !at) groups.undated.push(ref("controls", control, "Passed with no test date recorded"));
    else if (result === "Passed" && age > cadence)
      groups.retest.push(ref("controls", control, "Passed " + age + " days ago, cadence is " + cadence + " days", dayOf(at)));
    else if (result === "Passed") groups.current.push(ref("controls", control, "Passed within its " + cadence + " day cadence", dayOf(at)));
    else groups.untested.push(ref("controls", control, "No completed test"));
  }
  const total = controls.length;
  return {
    state: total ? "ok" : "no-data",
    value: pct(groups.current.length, total),
    total,
    segments: {
      current: bucket(groups.current), retest: bucket(groups.retest), undated: bucket(groups.undated),
      failed: bucket(groups.failed), untested: bucket(groups.untested),
    },
  };
}

/**
 * Readiness from loaded framework packs, or the baseline requirement library when no
 * formal framework is loaded. `frameworks` rows carry their requirement statuses.
 */
export function readiness({ frameworks = [], baseline = null } = {}) {
  const source = frameworks.length ? "frameworks" : baseline?.rows?.length ? "baseline" : "none";
  const rows = source === "frameworks" ? frameworks.map((f) => ({
    id: str(f.id), title: str(f.shortName) || str(f.name) || str(f.id),
    requirements: (f.requirements ?? []).map((r) => ({ id: str(r.code) || str(r.id) || str(r.title), title: (r.code ? r.code + " " : "") + str(r.title), status: r.status, controls: r.controls ?? [] })),
  })) : source === "baseline" ? [{
    id: "baseline", title: "Baseline requirements",
    requirements: baseline.rows.map((r) => ({ id: str(r.requirement), title: str(r.requirement), status: r.status, controls: (r.controls ?? []).map((c) => c.id) })),
  }] : [];
  const totals = { Covered: 0, Partial: 0, Gap: 0 };
  const list = { Covered: [], Partial: [], Gap: [] };
  const bars = rows.map((f) => {
    const counts = { Covered: 0, Partial: 0, Gap: 0 };
    for (const r of f.requirements) {
      if (!Object.hasOwn(counts, r.status)) continue;
      counts[r.status]++;
      totals[r.status]++;
      list[r.status].push({ kind: "requirements", id: r.id, title: r.title, owner: "", framework: f.id,
        detail: f.title + ": " + (r.status === "Covered" ? "a linked control is ready" : r.status === "Partial" ? "linked controls are not ready yet" : "no ready control linked"),
        date: "" });
    }
    const total = counts.Covered + counts.Partial + counts.Gap;
    return { id: f.id, title: f.title, total, ...counts, value: pct(counts.Covered, total), state: total ? "ok" : "no-data" };
  });
  const total = totals.Covered + totals.Partial + totals.Gap;
  return {
    state: total ? "ok" : "no-data",
    source,
    value: pct(totals.Covered, total),
    total,
    frameworks: bars,
    segments: { Covered: bucket(list.Covered), Partial: bucket(list.Partial), Gap: bucket(list.Gap) },
  };
}

/**
 * Risks that need a decision. A missing review date counts, matching the automated
 * "Open risks have a current review date" check, so both surfaces agree.
 */
export function riskReview(risks = [], today) {
  const due = [], missing = [], past = [], acceptance = [];
  for (const risk of risks) {
    const date = str(risk["Review date"]);
    if (risk.acceptance === "Expired" || risk.acceptance === "Pending") {
      acceptance.push(ref("risks", risk, "Acceptance " + str(risk.acceptance).toLowerCase(), date));
      due.push(risk);
    } else if (!date) {
      missing.push(ref("risks", risk, "No review date set"));
      due.push(risk);
    } else if (date < today) {
      past.push(ref("risks", risk, "Review date passed", date));
      due.push(risk);
    }
  }
  return {
    state: risks.length ? "ok" : "no-data",
    total: risks.length,
    due: due.length,
    segments: { acceptance: bucket(acceptance), missing: bucket(missing), past: bucket(past) },
  };
}

/** Five by five placement, inherent and residual. Unassessed risks are listed, not placed. */
export function exposure(risks = [], today) {
  const cells = (pick) => {
    const grid = [];
    for (let l = 5; l >= 1; l--)
      for (let i = 1; i <= 5; i++) grid.push({ likelihood: LEVELS[l - 1], impact: LEVELS[i - 1], score: l * i, band: riskBand(l * i), records: [] });
    const unplaced = [];
    for (const risk of risks) {
      const [l, i] = pick(risk);
      if (!l || !i) { unplaced.push(risk); continue; }
      grid[(5 - l) * 5 + (i - 1)].records.push(ref("risks", risk, LEVELS[l - 1] + " likelihood, " + LEVELS[i - 1] + " impact", str(risk["Review date"])));
    }
    return { cells: grid.map((c) => ({ ...c, count: c.records.length })), unplaced };
  };
  const inherent = cells((r) => [levelIndex(r.Likelihood), levelIndex(r.Impact)]);
  const residual = cells((r) => [levelIndex(r["Residual likelihood"]), levelIndex(r["Residual impact"])]);
  const severe = residual.cells.filter((c) => c.band === "High" || c.band === "Critical").flatMap((c) => c.records);
  const assessed = risks.length - residual.unplaced.length;
  return {
    state: risks.length ? "ok" : "no-data",
    total: risks.length,
    // Share of risks with a residual assessment that sit in the high or critical bands.
    value: assessed ? pct(severe.length, assessed) : null,
    assessed,
    inherent: { cells: inherent.cells, unplaced: bucket(inherent.unplaced.map((r) => ref("risks", r, "Inherent likelihood or impact not set"))) },
    residual: { cells: residual.cells, unplaced: bucket(residual.unplaced.map((r) => ref("risks", r, "Residual assessment not recorded"))) },
    severe: bucket(severe),
    review: riskReview(risks, today),
  };
}

/** Evidence freshness for active files and the share of controls with linked evidence. */
export function evidence(files = [], controls = [], mapping = []) {
  const active = files.filter((f) => !f.practice && !f.archivedAt && !f.supersededBy);
  const groups = { Fresh: [], "Due soon": [], Stale: [], Missing: [] };
  for (const file of active) {
    const label = Object.hasOwn(groups, file.freshness) ? file.freshness : "Missing";
    const expires = dayOf(file.expiresAt);
    groups[label].push(ref("evidence-vault", file,
      label === "Missing" ? "No file or written attestation attached" : label === "Stale" ? "Past its review cadence" : label === "Due soon" ? "Refresh before " + (expires || "its cadence ends") : "Within its review cadence",
      expires));
  }
  // A control has evidence when an active file with an attachment links to it directly or through a mapping.
  const attached = new Set(active.filter((f) => f.freshness !== "Missing").map((f) => str(f.id)));
  const linked = new Set(active.filter((f) => attached.has(str(f.id))).map((f) => str(f.Control)));
  for (const m of mapping) if (attached.has(str(m.Evidence))) linked.add(str(m.Control));
  const withEvidence = controls.filter((c) => linked.has(str(c.id)));
  const without = controls.filter((c) => !linked.has(str(c.id)));
  return {
    state: active.length ? "ok" : "no-data",
    total: active.length,
    value: pct(groups.Fresh.length, active.length),
    segments: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, bucket(v)])),
    coverage: {
      state: controls.length ? "ok" : "no-data",
      total: controls.length,
      value: pct(withEvidence.length, controls.length),
      covered: bucket(withEvidence.map((c) => ref("controls", c, "Has an attached evidence file"))),
      missing: bucket(without.map((c) => ref("controls", c, "No attached evidence linked"))),
    },
  };
}

/** Next open audit, its countdown and the milestone strip. Closed engagements are left out. */
export function auditTimeline(audits = [], requests = [], today) {
  const open = audits.filter((a) => !a.closedAt && !a.closed);
  const target = (a) => dayOf(a["Due date"]) || dayOf(a["Period end"]);
  const dated = open.filter((a) => target(a));
  const upcoming = dated.filter((a) => target(a) >= today).sort((a, b) => target(a).localeCompare(target(b)));
  const overdue = dated.filter((a) => target(a) < today).sort((a, b) => target(a).localeCompare(target(b)));
  const next = overdue[0] ?? upcoming[0];
  const undated = open.filter((a) => !target(a)).map((a) => ref("audits", a, "No due date or period end"));
  if (!next) return { state: open.length ? "undated" : "none", open: open.length, undated: bucket(undated) };
  const mine = requests.filter((r) => str(r.Audit) === str(next.id));
  const accepted = mine.filter((r) => r.Status === "Accepted");
  const outstanding = mine.filter((r) => r.Status !== "Accepted");
  const late = outstanding.filter((r) => dayOf(r["Due date"]) && dayOf(r["Due date"]) < today);
  const returned = outstanding.filter((r) => r.Status === "Returned");
  const reqRef = (r, detail) => ({ ...ref("auditor", r, detail, dayOf(r["Due date"])), title: str(r.title) || str(r["Evidence request"]) || "Request" });
  const milestones = [
    ["Period start", dayOf(next["Period start"])],
    ...[...new Set(outstanding.map((r) => dayOf(r["Due date"])).filter(Boolean))].sort().slice(0, 6).map((d) => ["Requests due", d]),
    ["Period end", dayOf(next["Period end"])],
    ["Audit due", dayOf(next["Due date"])],
  ].filter(([, d]) => d).sort((a, b) => a[1].localeCompare(b[1]))
    .map(([label, date]) => ({
      label, date, days: daysBetween(today, date),
      state: date < today ? "past" : date === today ? "today" : "upcoming",
      count: label === "Requests due" ? outstanding.filter((r) => dayOf(r["Due date"]) === date).length : undefined,
    }));
  return {
    state: "scheduled",
    open: open.length,
    next: {
      id: str(next.id), title: str(next.title) || "Audit", date: target(next), days: daysBetween(today, target(next)),
      overdue: target(next) < today, scope: str(next.Scope),
    },
    requests: {
      total: mine.length,
      accepted: bucket(accepted.map((r) => reqRef(r, "Accepted"))),
      outstanding: bucket(outstanding.map((r) => reqRef(r, str(r.Status) || "Open"))),
      late: bucket(late.map((r) => reqRef(r, "Past its due date"))),
      returned: bucket(returned.map((r) => reqRef(r, "Returned by the auditor"))),
    },
    milestones,
    undated: bucket(undated),
    later: upcoming.filter((a) => a !== next).slice(0, 3).map((a) => ({ id: str(a.id), title: str(a.title) || "Audit", date: target(a), days: daysBetween(today, target(a)) })),
  };
}

/** Automated check outcomes, each state counted on its own. Never-run checks are not successes. */
export function checkOutcomes(snapshot, catalog = []) {
  const results = snapshot?.checks ?? {};
  const ids = catalog.length ? catalog.map((c) => c.id) : Object.keys(results);
  const counts = { Passed: 0, Failed: 0, Error: 0, "Not run": 0 };
  const records = { Passed: [], Failed: [], Error: [], "Not run": [] };
  for (const id of ids) {
    const result = results[id]?.result;
    const key = result === "Passed" || result === "Failed" || result === "Error" ? result : "Not run";
    counts[key]++;
    const label = catalog.find((c) => c.id === id)?.label ?? id.replaceAll("-", " ");
    records[key].push({ kind: "checks", id, title: label, owner: "", detail: str(results[id]?.detail) || (key === "Not run" ? "Not configured or not run yet" : ""), date: "" });
  }
  const ran = counts.Passed + counts.Failed + counts.Error;
  return {
    state: !snapshot ? "no-data" : ids.length ? "ok" : "no-data",
    ranAt: str(snapshot?.updated),
    total: ids.length,
    ran,
    counts,
    // An unqualified all clear needs every applicable check to have run and passed.
    allClear: ran > 0 && counts.Failed === 0 && counts.Error === 0 && counts["Not run"] === 0,
    segments: Object.fromEntries(Object.entries(records).map(([k, v]) => [k, bucket(v)])),
  };
}

/** Real activity per week from dated records. Weeks with no records show zero activity, which is observed. */
export function velocity({ tests = [], files = [], now = Date.now(), weeks = 12 } = {}) {
  const end = Date.parse(new Date(now).toISOString().slice(0, 10) + "T00:00:00Z") + DAY;
  const start = end - weeks * 7 * DAY;
  const series = Array.from({ length: weeks }, (_, i) => ({ week: new Date(start + i * 7 * DAY).toISOString().slice(0, 10), tests: 0, uploads: 0 }));
  const place = (value, key) => {
    const at = Date.parse(str(value));
    if (!Number.isFinite(at) || at < start || at >= end) return;
    series[Math.floor((at - start) / (7 * DAY))][key]++;
  };
  const completed = tests.filter((t) => !(t.source === "assigned" && t.result === "Not run"));
  for (const t of completed) place(t.recordedAt || t.at, "tests");
  for (const f of files) if (!f.practice && f.uploadedAt) place(f.uploadedAt, "uploads");
  const datedTests = completed.some((t) => Number.isFinite(Date.parse(str(t.recordedAt || t.at))));
  const datedFiles = files.some((f) => f.uploadedAt);
  return { state: datedTests || datedFiles ? "ok" : "no-data", weeks: series };
}

/** Values recorded once per day so the trend never depends on one browser. */
export function observation(overview) {
  return {
    readiness: overview.readiness.value,
    operations: overview.operations.value,
    evidenceFresh: overview.evidence.value,
    severeRisks: overview.exposure.state === "ok" ? overview.exposure.severe.count : null,
    risksToReview: overview.exposure.state === "ok" ? overview.exposure.review.due : null,
    openActions: overview.actions.state === "ok" ? overview.actions.open : null,
    overdueActions: overview.actions.state === "ok" ? overview.actions.overdue.count : null,
  };
}

/** Trend from stored observations only. Fewer than two days is reported as insufficient. */
export function trend(history = [], today) {
  const points = history
    .filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(str(h.date)) && h.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-TREND_DAYS)
    .map((h) => ({ date: h.date, ...Object.fromEntries(Object.entries(h.values ?? {}).map(([k, v]) => [k, Number.isFinite(v) ? v : null])) }));
  const first = points[0], last = points.at(-1);
  const delta = (key) => (points.length > 1 && Number.isFinite(first[key]) && Number.isFinite(last[key]) ? last[key] - first[key] : null);
  return {
    state: points.length >= 2 ? "ok" : points.length ? "insufficient" : "no-data",
    since: first?.date ?? null,
    points,
    change: { readiness: delta("readiness"), operations: delta("operations"), evidenceFresh: delta("evidenceFresh"), severeRisks: delta("severeRisks") },
  };
}

function actionState(actions = [], today) {
  const open = actions.filter((a) => !closed(a.Status));
  const overdue = open.filter((a) => dayOf(a["Due date"]) && dayOf(a["Due date"]) < today);
  const undated = open.filter((a) => !dayOf(a["Due date"]));
  return {
    state: "ok",
    open: open.length,
    overdue: bucket(overdue.map((a) => ref("actions", a, "Due " + dayOf(a["Due date"]), dayOf(a["Due date"])))),
    undated: bucket(undated.map((a) => ref("actions", a, "No due date set"))),
  };
}

/**
 * Ranks candidate work by business consequence. Each item names the impact, the owner,
 * a deadline that comes from a record (or says none is set), and where to act.
 */
export function priorities(input, parts, today) {
  const { controls = [], actions = [], risks = [], requests = [] } = input;
  const items = [];
  const openActions = actions.filter((a) => !closed(a.Status));
  const actionFor = (field, id) => openActions.filter((a) => str(a[field]) === id && dayOf(a["Due date"]))
    .sort((a, b) => dayOf(a["Due date"]).localeCompare(dayOf(b["Due date"])))[0];
  const reqByControl = new Map();
  for (const f of input.frameworks ?? []) for (const r of f.requirements ?? []) for (const c of r.controls ?? []) reqByControl.set(c, (reqByControl.get(c) ?? 0) + 1);
  for (const row of input.baseline?.rows ?? []) for (const c of row.controls ?? []) reqByControl.set(c.id, (reqByControl.get(c.id) ?? 0) + 1);
  const audit = parts.audit.state === "scheduled" ? parts.audit.next : null;
  const auditSoon = audit && audit.days <= 30;
  const push = (item) => {
    const due = item.deadline || "";
    const late = due && due < today;
    const soon = due && !late && daysBetween(today, due) <= 7;
    items.push({ ...item, deadline: due, deadlineState: late ? "overdue" : soon ? "soon" : due ? "scheduled" : "none",
      score: item.weight + (late ? 30 : soon ? 15 : 0) + (item.audit && auditSoon ? 20 : 0) });
  };
  const byId = new Map(controls.map((c) => [str(c.id), c]));
  for (const r of parts.operations.segments.failed.records) {
    const control = byId.get(r.id) ?? {};
    const reqs = reqByControl.get(r.id) ?? 0;
    const action = actionFor("control", r.id);
    push({ id: "control-failed:" + r.id, kind: "controls", recordId: r.id, title: "Fix failing control: " + r.title,
      impact: reqs ? "Blocks readiness for " + reqs + (reqs === 1 ? " requirement" : " requirements") + ". Auditors ask about failed tests first."
        : "A failed test is the first thing an auditor asks about.",
      owner: str(control.Owner).trim(), deadline: action ? dayOf(action["Due date"]) : "", action: "Open control", weight: 60 + Math.min(reqs, 20), audit: true });
  }
  for (const r of parts.audit.state === "scheduled" ? parts.audit.requests.late.records : []) {
    push({ id: "request-late:" + r.id, kind: "auditor", recordId: r.id, title: "Answer overdue audit request: " + r.title,
      impact: "The " + audit.title + " engagement is waiting on this response.", owner: "", deadline: r.date, action: "Open request", weight: 65, audit: true });
  }
  for (const r of parts.audit.state === "scheduled" ? parts.audit.requests.returned.records : []) {
    if (items.some((i) => i.recordId === r.id)) continue;
    const row = requests.find((q) => str(q.id) === r.id) ?? {};
    push({ id: "request-returned:" + r.id, kind: "auditor", recordId: r.id, title: "Resubmit returned request: " + r.title,
      impact: "The auditor could not accept the last response.", owner: "", deadline: dayOf(row["Due date"]), action: "Open request", weight: 55, audit: true });
  }
  for (const r of parts.exposure.severe.records) {
    const risk = risks.find((k) => str(k.id) === r.id) ?? {};
    const action = actionFor("risk", r.id);
    const treated = !!str(risk.Treatment).trim();
    push({ id: "risk-severe:" + r.id, kind: "risks", recordId: r.id, title: (treated ? "Deliver treatment for " : "Plan treatment for ") + r.title,
      impact: "Residual exposure is " + str(riskBand(levelIndex(risk["Residual likelihood"]) * levelIndex(risk["Residual impact"]))).toLowerCase() + " after current controls.",
      owner: str(risk.Owner).trim(), deadline: action ? dayOf(action["Due date"]) : str(risk["Review date"]), action: "Open risk", weight: 50 });
  }
  for (const r of parts.exposure.review.segments.acceptance.records) {
    const risk = risks.find((k) => str(k.id) === r.id) ?? {};
    push({ id: "risk-acceptance:" + r.id, kind: "risks", recordId: r.id, title: (risk.acceptance === "Expired" ? "Renew expired acceptance: " : "Approve pending acceptance: ") + r.title,
      impact: "An accepted risk is only covered by a current, approved decision.", owner: str(risk.Owner).trim(), deadline: str(risk["Review date"]), action: "Open risk", weight: 40 });
  }
  for (const r of parts.exposure.review.segments.missing.records) {
    const risk = risks.find((k) => str(k.id) === r.id) ?? {};
    push({ id: "risk-undated:" + r.id, kind: "risks", recordId: r.id, title: "Set a review date: " + r.title,
      impact: "Automated monitoring flags risks without a current review date.", owner: str(risk.Owner).trim(), deadline: "", action: "Open risk", weight: 20 });
  }
  for (const r of parts.actions.overdue.records)
    push({ id: "action-overdue:" + r.id, kind: "actions", recordId: r.id, title: "Close overdue action: " + r.title,
      impact: "Remediation past its date keeps a gap open.", owner: r.owner, deadline: r.date, action: "Open action", weight: 35 });
  for (const r of [...parts.evidence.segments.Stale.records, ...parts.evidence.segments.Missing.records]) {
    const missing = r.detail.startsWith("No file");
    push({ id: "evidence:" + r.id, kind: "evidence-vault", recordId: r.id, title: (missing ? "Attach evidence: " : "Refresh stale evidence: ") + r.title,
      impact: missing ? "A record without a file cannot support a control." : "Stale evidence stops counting toward readiness.",
      owner: r.owner, deadline: r.date, action: missing ? "Attach file" : "Upload new version", weight: 30, audit: true });
  }
  for (const r of [...parts.operations.segments.retest.records, ...parts.operations.segments.undated.records]) {
    const control = byId.get(r.id) ?? {};
    push({ id: "control-retest:" + r.id, kind: "controls", recordId: r.id, title: "Retest control: " + r.title,
      impact: r.date ? "The last passing test is outside its cadence, so it no longer shows the control works today." : "A passing result with no test date cannot show the control works today.",
      owner: str(control.Owner).trim(), deadline: "", action: "Record a test", weight: 25 + Math.min(reqByControl.get(r.id) ?? 0, 10), audit: true });
  }
  items.sort((a, b) => b.score - a.score || (a.deadline || "9999").localeCompare(b.deadline || "9999") || a.title.localeCompare(b.title));
  return { total: items.length, top: items.slice(0, 3), queue: bucket(items) };
}

/**
 * Builds the full dashboard payload.
 * input: { now, controls, tests, risks, actions, evidence (rows with freshness), mapping,
 *          frameworks (loaded formal packs with requirement statuses), baseline (coverage result),
 *          audits, requests, snapshot, catalog, history }
 * Lists that the caller could not read are passed as undefined and reported as unavailable.
 */
export function buildExecutiveOverview(input) {
  const now = input.now ?? Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const active = (input.controls ?? []).filter((c) => !retired(c.Status));
  const parts = {
    readiness: readiness({ frameworks: input.frameworks ?? [], baseline: input.baseline }),
    operations: operations(active, input.tests ?? [], now),
    exposure: exposure(input.risks ?? [], today),
    evidence: evidence(input.evidence ?? [], active, input.mapping ?? []),
    audit: auditTimeline(input.audits ?? [], input.requests ?? [], today),
    checks: checkOutcomes(input.snapshot, input.catalog ?? []),
    actions: actionState(input.actions ?? [], today),
  };
  const unavailable = ["controls", "risks", "actions", "evidence", "audits"].filter((k) => input[k] === undefined);
  if (unavailable.includes("actions")) parts.actions = { state: "unavailable", open: null, overdue: bucket([]), undated: bucket([]) };
  const result = {
    version: 1,
    generatedAt: new Date(now).toISOString(),
    today,
    ...parts,
    priorities: priorities({ ...input, controls: active }, parts, today),
    velocity: velocity({ tests: input.tests ?? [], files: input.evidence ?? [], now }),
    unavailable,
  };
  result.trend = trend(input.history ?? [], today);
  return result;
}
