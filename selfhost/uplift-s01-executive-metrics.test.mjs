/**
 * Executive overview measures: missing data versus zero, test recency, risk review
 * agreement with automated monitoring, audit countdown, priorities, stored trend
 * history and the rendered loading, error, empty and populated states.
 * Synthetic records only.
 */
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildExecutiveOverview, observation, trend, riskBand, DRILL_LIMIT } from "./uplift/executive-overview/metrics.mjs";
import { observationId, readHistory, recordObservation, HISTORY_KIND } from "./uplift/executive-overview/history.mjs";
import { checks } from "./collectors.mjs";
import { risksToReview, overviewKpis } from "../src/components/overview/KpiStrip";
import { normalizeLayout, WIDGET_IDS } from "../src/lib/dashboard-layout";
import { ExecutiveDashboardView } from "../src/selfhost/uplift/executive-overview/ExecutiveDashboard";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const TODAY = "2026-12-26";
const ago = (days) => new Date(NOW - days * 86400000).toISOString();
const day = (offset) => new Date(NOW + offset * 86400000).toISOString().slice(0, 10);

const controls = [
  { id: "c-current", title: "Laptop encryption", Owner: "Operations", "Test result": "Passed", "Cadence days": "90", Status: "Active" },
  { id: "c-stale", title: "Backup restore", Owner: "Engineering", "Test result": "Passed", "Cadence days": "30", Status: "Active" },
  { id: "c-undated", title: "Access review", Owner: "Security", "Test result": "Passed", "Cadence days": "90", Status: "Active" },
  { id: "c-failed", title: "Patch window", Owner: "Engineering", "Test result": "Failed", "Cadence days": "30", Status: "Active" },
  { id: "c-new", title: "Vendor review", Owner: "", "Test result": "Not run", "Cadence days": "365", Status: "Active" },
  { id: "c-retired", title: "Old fax policy", Owner: "Operations", "Test result": "Passed", Status: "Retired" },
];
const tests = [
  { id: "t1", control: "c-current", result: "Passed", recordedAt: ago(10) },
  { id: "t2", control: "c-stale", result: "Passed", recordedAt: ago(45) },
  { id: "t3", control: "c-failed", result: "Failed", recordedAt: ago(2) },
  // A scheduled assignment is not a completed result.
  { id: "t4", control: "c-new", result: "Not run", source: "assigned", at: ago(1) },
];
const risks = [
  { id: "r-crit", title: "Customer data export", Owner: "Security", Likelihood: "Very High", Impact: "Very High", "Residual likelihood": "High", "Residual impact": "Very High", "Review date": day(20), Treatment: "Limit exports" },
  { id: "r-low", title: "Printer outage", Owner: "Operations", Likelihood: "Low", Impact: "Low", "Residual likelihood": "Very Low", "Residual impact": "Low", "Review date": day(40) },
  { id: "r-nodate", title: "Supplier outage", Owner: "Operations", Likelihood: "Medium", Impact: "High" },
  { id: "r-past", title: "Late certificate", Owner: "Engineering", Likelihood: "High", Impact: "Medium", "Residual likelihood": "Low", "Residual impact": "Medium", "Review date": day(-3) },
  { id: "r-accept", title: "Legacy system", Owner: "Engineering", Likelihood: "Medium", Impact: "Medium", "Residual likelihood": "Medium", "Residual impact": "Medium", "Review date": day(10), acceptance: "Pending" },
];
const actions = [
  { id: "a-late", title: "Apply patches", Owner: "Engineering", Status: "Open", "Due date": day(-5), control: "c-failed" },
  { id: "a-open", title: "Rotate keys", Owner: "Security", Status: "Open", "Due date": day(9) },
  { id: "a-done", title: "Close old ticket", Owner: "Security", Status: "Done", "Due date": day(-30) },
];
const evidence = [
  { id: "e-fresh", title: "Encryption report", Owner: "Operations", Control: "c-current", freshness: "Fresh", uploadedAt: ago(10), object: true },
  { id: "e-stale", title: "Restore log", Owner: "Engineering", Control: "c-stale", freshness: "Stale", uploadedAt: ago(70), object: true },
  { id: "e-missing", title: "Access review export", Owner: "Security", Control: "c-undated", freshness: "Missing" },
  { id: "e-archived", title: "Archived", Control: "c-current", freshness: "Fresh", archivedAt: ago(1), object: true },
];
const mapping = [{ id: "m1", Evidence: "e-fresh", Control: "c-new" }];
const frameworks = [{
  id: "pack-a", shortName: "Pack A", category: "Security",
  requirements: [
    { code: "A.1", title: "Encrypt devices", status: "Covered", controls: ["c-current"] },
    { code: "A.2", title: "Patch systems", status: "Partial", controls: ["c-failed"] },
    { code: "A.3", title: "Test restores", status: "Partial", controls: ["c-stale", "c-failed"] },
    { code: "A.4", title: "Review suppliers", status: "Gap", controls: [] },
  ],
}];
const audits = [
  { id: "au-next", title: "Annual review", "Period start": day(-60), "Period end": day(14), "Due date": day(30), Scope: "Core" },
  { id: "au-closed", title: "Closed review", "Due date": day(2), closedAt: ago(5) },
  { id: "au-later", title: "Supplier audit", "Due date": day(90) },
];
const requests = [
  { id: "q-late", Audit: "au-next", title: "Access list", Status: "Open", "Due date": day(-1) },
  { id: "q-returned", Audit: "au-next", title: "Patch evidence", Status: "Returned", "Due date": day(5) },
  { id: "q-done", Audit: "au-next", title: "Policy set", Status: "Accepted", "Due date": day(-10) },
];
const snapshot = { updated: ago(0.1), checks: { "a-check": { result: "Passed", detail: "" }, "b-check": { result: "Failed", detail: "Drift" } } };
const catalog = [{ id: "a-check", label: "Check A" }, { id: "b-check", label: "Check B" }, { id: "c-check", label: "Check C" }];
const full = (extra = {}) => buildExecutiveOverview({ now: NOW, controls, tests, risks, actions, evidence, mapping, frameworks, audits, requests, snapshot, catalog, ...extra });

describe("missing data is never shown as zero", () => {
  it("reports no-data with null values for an empty workspace", () => {
    const o = buildExecutiveOverview({ now: NOW, controls: [], tests: [], risks: [], actions: [], evidence: [], audits: [], requests: [] });
    for (const key of ["readiness", "operations", "exposure", "evidence"]) {
      expect(o[key].state, key).toBe("no-data");
      expect(o[key].value, key).toBeNull();
    }
    expect(o.audit.state).toBe("none");
    expect(o.checks.state).toBe("no-data");
    expect(o.checks.allClear).toBe(false);
    expect(o.trend.state).toBe("no-data");
    expect(o.trend.points).toEqual([]);
    expect(o.priorities.top).toEqual([]);
    const values = observation(o);
    expect(values.readiness).toBeNull();
    expect(values.operations).toBeNull();
    expect(values.severeRisks).toBeNull();
  });
  it("marks lists the caller could not read as unavailable", () => {
    const o = buildExecutiveOverview({ now: NOW, controls: [] });
    expect(o.unavailable).toEqual(["risks", "actions", "evidence", "audits"]);
    expect(o.actions.state).toBe("unavailable");
    expect(observation(o).openActions).toBeNull();
  });
});

describe("operational health", () => {
  it("counts only dated passing tests inside cadence as healthy", () => {
    const { operations } = full();
    expect(operations.total).toBe(5);
    const ids = (k) => operations.segments[k].records.map((r) => r.id);
    expect(ids("current")).toEqual(["c-current"]);
    expect(ids("retest")).toEqual(["c-stale"]);
    expect(ids("undated")).toEqual(["c-undated"]);
    expect(ids("failed")).toEqual(["c-failed"]);
    expect(ids("untested")).toEqual(["c-new"]);
    expect(operations.value).toBe(20);
  });
  it("keeps readiness and operations as separate measures", () => {
    const o = full();
    expect(o.readiness.value).toBe(25);
    expect(o.readiness.frameworks[0]).toMatchObject({ id: "pack-a", Covered: 1, Partial: 2, Gap: 1, value: 25 });
    expect(o).not.toHaveProperty("score");
    expect(o).not.toHaveProperty("breachProbability");
  });
});

describe("risk review agrees with monitoring and the KPI strip", () => {
  it("counts missing review dates in every surface", async () => {
    const o = full();
    expect(o.exposure.review.segments.missing.records.map((r) => r.id)).toEqual(["r-nodate"]);
    expect(o.exposure.review.segments.past.records.map((r) => r.id)).toEqual(["r-past"]);
    expect(o.exposure.review.segments.acceptance.records.map((r) => r.id)).toEqual(["r-accept"]);
    const kpi = risksToReview(risks, TODAY).map((r) => r.id).sort();
    expect(kpi).toEqual(["r-accept", "r-nodate", "r-past"]);
    const strip = overviewKpis({ risks, today: TODAY }, () => "#").find((k) => k.id === "risks");
    expect(strip.value).toBe(o.exposure.review.due);
    // The automated check flags missing and past dates (acceptance state is separate).
    const check = checks.find((c) => c.id === "risks-reviewed");
    const result = await check.run({ now: NOW, list: async () => risks });
    expect(result.result).toBe("Failed");
    expect(result.detail).toMatch(/^2 risks/);
    expect(o.exposure.review.segments.missing.count + o.exposure.review.segments.past.count).toBe(2);
  });
});

describe("risk exposure matrix", () => {
  it("places assessed risks and lists unassessed ones instead of calling them low", () => {
    const { exposure } = full();
    expect(exposure.residual.cells).toHaveLength(25);
    const crit = exposure.residual.cells.find((c) => c.likelihood === "High" && c.impact === "Very High");
    expect(crit).toMatchObject({ count: 1, band: "Critical", score: 20 });
    expect(crit.records[0].id).toBe("r-crit");
    expect(exposure.residual.unplaced.records.map((r) => r.id)).toEqual(["r-nodate"]);
    expect(exposure.inherent.unplaced.count).toBe(0);
    expect(exposure.assessed).toBe(4);
    expect(exposure.severe.records.map((r) => r.id)).toEqual(["r-crit"]);
    expect(exposure.value).toBe(25);
    expect(riskBand(12)).toBe("High");
    expect(riskBand(0)).toBeNull();
  });
});

describe("evidence health", () => {
  it("separates missing attachments from stale files and ignores archived ones", () => {
    const { evidence: ev } = full();
    expect(ev.total).toBe(3);
    expect(ev.segments.Fresh.count).toBe(1);
    expect(ev.segments.Stale.count).toBe(1);
    expect(ev.segments.Missing.count).toBe(1);
    expect(ev.value).toBe(33);
    // c-new is covered through a mapping; c-undated only has a record with no attachment.
    expect(ev.coverage.covered.records.map((r) => r.id).sort()).toEqual(["c-current", "c-new", "c-stale"]);
    expect(ev.coverage.missing.records.map((r) => r.id).sort()).toEqual(["c-failed", "c-undated"]);
  });
});

describe("audit countdown", () => {
  it("picks the nearest open audit, skips closed ones and builds the milestone strip", () => {
    const { audit } = full();
    expect(audit.state).toBe("scheduled");
    expect(audit.next).toMatchObject({ id: "au-next", days: 30, overdue: false });
    expect(audit.requests.late.records.map((r) => r.id)).toEqual(["q-late"]);
    expect(audit.requests.returned.records.map((r) => r.id)).toEqual(["q-returned"]);
    expect(audit.requests.accepted.count).toBe(1);
    expect(audit.milestones.map((m) => m.label)).toEqual(["Period start", "Requests due", "Requests due", "Period end", "Audit due"]);
    expect(audit.milestones[0].state).toBe("past");
    expect(audit.later.map((a) => a.id)).toEqual(["au-later"]);
  });
  it("reports an overdue audit as overdue and undated audits without a countdown", () => {
    const late = buildExecutiveOverview({ now: NOW, audits: [{ id: "x", title: "Late", "Due date": day(-4) }] });
    expect(late.audit.next).toMatchObject({ overdue: true, days: -4 });
    const undated = buildExecutiveOverview({ now: NOW, audits: [{ id: "y", title: "Someday" }] });
    expect(undated.audit.state).toBe("undated");
    expect(undated.audit.undated.count).toBe(1);
  });
});

describe("automated checks", () => {
  it("never reports an all clear while a check has not run", () => {
    const { checks: c } = full();
    expect(c.counts).toEqual({ Passed: 1, Failed: 1, Error: 0, "Not run": 1 });
    expect(c.allClear).toBe(false);
    const onlyPass = buildExecutiveOverview({ now: NOW, snapshot: { updated: ago(0), checks: { a: { result: "Passed" } } }, catalog: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
    expect(onlyPass.checks.allClear).toBe(false);
    const all = buildExecutiveOverview({ now: NOW, snapshot: { updated: ago(0), checks: { a: { result: "Passed" } } }, catalog: [{ id: "a", label: "A" }] });
    expect(all.checks.allClear).toBe(true);
  });
});

describe("priorities", () => {
  it("ranks three items with impact, owner, a record deadline and a direct action", () => {
    const { priorities } = full();
    expect(priorities.top).toHaveLength(3);
    expect(priorities.total).toBeGreaterThan(3);
    // An overdue request on an audit 30 days out outranks everything else.
    expect(priorities.top[0]).toMatchObject({ kind: "auditor", recordId: "q-late", deadline: day(-1), deadlineState: "overdue", action: "Open request" });
    const control = priorities.top.find((p) => p.recordId === "c-failed");
    expect(control).toMatchObject({ kind: "controls", owner: "Engineering", deadline: day(-5), deadlineState: "overdue", action: "Open control" });
    expect(control.impact).toMatch(/2 requirements/);
    for (const p of priorities.top) {
      expect(p.impact.length).toBeGreaterThan(10);
      expect(p.action).toBeTruthy();
    }
    const undated = priorities.queue.records.find((p) => p.id === "risk-undated:r-nodate");
    expect(undated).toMatchObject({ deadline: "", deadlineState: "none" });
    const scores = priorities.queue.records.map((p) => p.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });
});

describe("trend history", () => {
  it("never invents observations and needs two days for a trend", () => {
    expect(trend([], TODAY).state).toBe("no-data");
    const one = trend([{ date: day(-1), values: { readiness: 40 } }], TODAY);
    expect(one).toMatchObject({ state: "insufficient", since: day(-1) });
    expect(one.change.readiness).toBeNull();
    const history = [
      { date: day(-9), values: { readiness: 30, operations: 50, severeRisks: 3 } },
      { date: day(-2), values: { readiness: 45, operations: null, severeRisks: 1 } },
      { date: day(3), values: { readiness: 99 } },
    ];
    const t = trend(history, TODAY);
    expect(t.state).toBe("ok");
    expect(t.points.map((p) => p.date)).toEqual([day(-9), day(-2)]);
    expect(t.points[1].operations).toBeNull();
    expect(t.change).toMatchObject({ readiness: 15, operations: null, severeRisks: -2 });
  });
  it("uses stable daily identifiers and rejects rows whose identifier does not match", async () => {
    const id = observationId("2026-12-26");
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(observationId("2026-12-26")).toBe(id);
    expect(observationId("2026-12-27")).not.toBe(id);
    expect(() => observationId("not a date")).toThrow();
    const rows = new Map();
    const store = { put: async (kind, data, rid) => { expect(kind).toBe(HISTORY_KIND); rows.set(rid, { ...data, id: rid }); return rid; } };
    await recordObservation(store, "2026-12-26", { readiness: 10, injected: 5 }, NOW);
    await recordObservation(store, "2026-12-26", { readiness: 12 }, NOW + 1000);
    expect(rows.size).toBe(1);
    const read = readHistory([...rows.values(), { id: observationId("2026-12-01"), date: "2026-12-02", values: { readiness: 1 } }]);
    expect(read).toEqual([{ date: "2026-12-26", values: expect.objectContaining({ readiness: 12, operations: null }), recordedAt: new Date(NOW + 1000).toISOString() }]);
    expect(read[0].values).not.toHaveProperty("injected");
  });
});

describe("drilldowns", () => {
  it("lists the contributing records for every count and caps long lists without changing the count", () => {
    const o = full();
    for (const seg of Object.values(o.operations.segments)) expect(seg.records.length).toBe(seg.count);
    expect(Object.values(o.readiness.segments).reduce((n, s) => n + s.count, 0)).toBe(o.readiness.total);
    const many = Array.from({ length: DRILL_LIMIT + 5 }, (_, i) => ({ id: "x" + i, title: "Control " + i, "Test result": "Not run" }));
    const big = buildExecutiveOverview({ now: NOW, controls: many });
    expect(big.operations.segments.untested).toMatchObject({ count: DRILL_LIMIT + 5, truncated: true });
    expect(big.operations.segments.untested.records).toHaveLength(DRILL_LIMIT);
  });
});

describe("rendered dashboard", () => {
  const props = { sample: false, admin: true, href: (k) => "/" + k, link: (k, p = {}, h) => "/" + k + (Object.keys(p).length ? "?" + new URLSearchParams(p) : "") + (h ? "#" + h : "") };
  const render = (state) => renderToStaticMarkup(createElement(ExecutiveDashboardView, { ...props, state }));
  it("shows loading and error states", () => {
    expect(render({ status: "loading" })).toContain('aria-busy="true"');
    const error = render({ status: "error", retry: () => {} });
    expect(error).toContain('role="alert"');
    expect(error).toContain("Try again");
  });
  it("shows explicit empty states instead of zero percentages", () => {
    const data = buildExecutiveOverview({ now: NOW, controls: [], tests: [], risks: [], actions: [], evidence: [], audits: [], requests: [] });
    const html = render({ status: "ready", data, refreshing: false });
    expect(html).toContain("No requirements mapped yet");
    expect(html).toContain("No controls yet");
    expect(html).toContain("No risks recorded yet");
    expect(html).toContain("No open audit is scheduled");
    expect(html).toContain("No readings saved yet");
    expect(html).not.toMatch(/>0%</);
  });
  it("renders the seven elements with accessible names and record links", () => {
    const data = full({ history: [{ date: day(-3), values: { readiness: 20, operations: 10, evidenceFresh: 30 } }, { date: TODAY, values: { readiness: 25, operations: 20, evidenceFresh: 33 } }] });
    const html = render({ status: "ready", data, refreshing: false });
    for (const panel of ["exo-health", "exo-readiness", "exo-audit", "exo-priorities", "exo-risk", "exo-evidence", "exo-trend"])
      expect(html, panel).toContain('data-exo-panel="' + panel + '"');
    expect(html).toContain("Readiness: 25 percent");
    expect(html).toContain("Operational health: 20 percent");
    expect(html).toContain("High likelihood, Very High impact, Critical band: 1 risk");
    expect(html).toContain('data-risk-review="3"');
    expect(html).toContain('href="/controls#c-failed"');
    expect(html).toContain("Overdue since");
    expect(html.match(/class="exo-priority"/g)).toHaveLength(3);
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("does not estimate breach likelihood");
    // No en or em dashes in UI copy.
    expect([8211, 8212].some((code) => html.includes(String.fromCharCode(code)))).toBe(false);
  });
});

describe("customization", () => {
  it("adds the dashboard to a saved layout without losing the person's order or hidden widgets", () => {
    expect(WIDGET_IDS[0]).toBe("executive");
    const saved = { version: 1, widgets: [{ id: "readiness", visible: true }, { id: "kpis", visible: false }] };
    const layout = normalizeLayout(saved);
    expect(layout.widgets[0]).toEqual({ id: "executive", visible: true });
    const order = layout.widgets.map((w) => w.id);
    expect(order.indexOf("readiness")).toBeLessThan(order.indexOf("kpis"));
    expect(layout.widgets.find((w) => w.id === "kpis").visible).toBe(false);
    const hidden = normalizeLayout({ version: 1, widgets: [{ id: "executive", visible: false }, { id: "kpis", visible: true }] });
    expect(hidden.widgets[0]).toEqual({ id: "executive", visible: false });
  });
});
