/**
 * Board snapshots: period rules, sealed content, integrity, pagination, movement,
 * decision cards, exports, and the snapshot routes on a loopback Express app with a
 * fixed clock. Records are synthetic and persistence is an in-memory fixture that
 * honors blind index lookups the way the tenant store does.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import { once } from "node:events";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { GRACE_DAYS, METRICS, comparePeriods, formatDelta, parsePeriod, sealWindow, sealablePeriods } from "./uplift/reports/periods.mjs";
import {
  INDEX_KIND, MAX_DECISIONS, OUTCOME_KIND, SNAPSHOT_KIND, buildContent, canonical, decisionCandidates, digestOf, indexRow,
  latestOutcomes, movement, outcomeRequest, page, previousOf, riskRows, sealRequest, snapshotId, verify,
} from "./uplift/reports/snapshots.mjs";
import { reportHtml, reportMarkdown, slidesHtml } from "./uplift/reports/render.mjs";
import { mountBoardReports } from "./uplift/reports/routes.mjs";
import { customRows, moveText, sealBody } from "../src/selfhost/uplift/reports/client.ts";

const overview = (over = {}) => ({
  today: "2026-06-20",
  readiness: { value: 60, source: "frameworks", frameworks: [{ id: "f1", title: "Starter baseline", total: 10, Covered: 6, Partial: 1, Gap: 3, value: 60 }] },
  operations: { value: 70 },
  evidence: { value: 80 },
  exposure: { state: "ok", severe: { count: 2 }, review: { due: 1 } },
  actions: { state: "ok", open: 5, overdue: { count: 2 } },
  checks: { state: "ok", counts: { Passed: 3, Failed: 1, Error: 1, "Not run": 0 } },
  audit: { state: "none", open: 1 },
  priorities: { top: [{ title: "Fix backups", impact: "High", owner: "ops@example.test", deadline: "2026-07-01", action: "Retest" }] },
  ...over,
});
const risks = [
  { id: "r1", title: "Unpatched hosts", Likelihood: "Very High", Impact: "Very High", Owner: "ops@example.test" },
  { id: "r2", title: "Vendor outage", Likelihood: "Medium", Impact: "Medium", Response: "Accept", Owner: "it@example.test",
    "Acceptance rationale": "Low usage", "Acceptance expiry": "2026-06-01", acceptedBy: "admin@example.test" },
  { id: "r3", title: "Closed risk", Likelihood: "High", Impact: "High", closedAt: "2026-01-01" },
];
const actions = [
  { id: "a1", title: "Rotate keys", "Due date": "2026-03-01", Status: "Open", Owner: "sec@example.test" },
  { id: "a2", title: "Recent task", "Due date": "2026-06-18", Status: "Open" },
  { id: "a3", title: "Done task", "Due date": "2026-01-01", Status: "Done" },
];
const period = parsePeriod("2026-06");

describe("reporting periods", () => {
  it("parses exact month and quarter keys and rejects everything else", () => {
    expect(parsePeriod("2026-02")).toEqual({ key: "2026-02", type: "month", label: "February 2026", start: "2026-02-01", end: "2026-02-28" });
    expect(parsePeriod("2028-02").end).toBe("2028-02-29");
    expect(parsePeriod("2026-Q4")).toMatchObject({ type: "quarter", label: "Q4 2026", start: "2026-10-01", end: "2026-12-31" });
    for (const bad of ["2026-13", "2026-Q5", "2026-6", " 2026-06", "2026-06-01", null, 202606]) expect(parsePeriod(bad)).toBeNull();
  });

  it("seals only running periods or ones that ended within the grace window", () => {
    const q2 = parsePeriod("2026-Q2");
    expect(sealWindow(q2, "2026-03-31")).toBe("period-not-started");
    expect(sealWindow(q2, "2026-05-10")).toBeNull();
    expect(sealWindow(q2, "2026-08-14")).toBeNull();
    expect(GRACE_DAYS).toBe(45);
    expect(sealWindow(q2, "2026-08-15")).toBe("period-closed");
    expect(sealWindow(null, "2026-05-10")).toBe("invalid-period");
  });

  it("offers current and just ended periods, newest first, across a year boundary", () => {
    expect(sealablePeriods("2027-01-10").map(p => p.key)).toEqual(["2027-Q1", "2027-01", "2026-Q4", "2026-12"]);
    expect(sealablePeriods("2026-06-20").map(p => p.key)).toEqual(["2026-Q2", "2026-06", "2026-05"]);
    const sorted = ["2026-05", "2026-Q2", "2026-06", "2026-Q1"].map(parsePeriod).sort(comparePeriods).map(p => p.key);
    expect(sorted).toEqual(["2026-Q2", "2026-06", "2026-05", "2026-Q1"]);
  });
});

describe("sealed content and integrity", () => {
  it("derives one stable identifier per period", () => {
    expect(snapshotId("2026-06")).toBe(snapshotId("2026-06"));
    expect(snapshotId("2026-06")).not.toBe(snapshotId("2026-Q2"));
    expect(snapshotId("2026-06")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(() => snapshotId("June")).toThrow();
  });

  it("digests canonical JSON independent of key order", () => {
    expect(canonical({ b: 1, a: [{ d: 2, c: null }] })).toBe('{"a":[{"c":null,"d":2}],"b":1}');
    expect(digestOf({ x: 1, y: 2 })).toBe(digestOf({ y: 2, x: 1 }));
    expect(digestOf({ x: 1 })).not.toBe(digestOf({ x: 2 }));
  });

  it("copies every reported value into the content and keeps unknown measures null", () => {
    const content = buildContent({ period, overview: overview({ actions: { state: "unavailable", open: null, overdue: { count: 0 } } }),
      risks, actions, capturedAt: "2026-06-20T10:00:00.000Z", capturedBy: "admin@example.test", company: "Example Co", summary: "Steady", decisions: [] });
    expect(content.metrics).toEqual({ readiness: 60, operations: 70, evidenceFresh: 80, severeRisks: 2, risksToReview: 1,
      openActions: null, overdueActions: null, failedChecks: 2, openAudits: 1 });
    expect(Object.keys(content.metrics)).toEqual(METRICS.map(m => m.key));
    expect(content.risks.map(r => r.id)).toEqual(["r1", "r2"]);
    expect(content.bands).toEqual({ Low: 0, Medium: 1, High: 0, Critical: 1 });
    expect(content).toMatchObject({ company: "Example Co", asOf: "2026-06-20", summary: "Steady" });
  });

  it("detects a changed payload, a changed index digest and a moved identifier", () => {
    const content = buildContent({ period, overview: overview(), risks, actions, capturedAt: "t", capturedBy: "a", decisions: [] });
    const id = snapshotId("2026-06"), digest = digestOf(content);
    const payload = { id, content, digest }, index = { id, ...indexRow(id, content, digest) };
    expect(verify(index, payload)).toBe("verified");
    expect(verify(index, { ...payload, content: { ...content, summary: "Rewritten" } })).toBe("mismatch");
    expect(verify({ ...index, digest: "0".repeat(64) }, payload)).toBe("mismatch");
    expect(verify(index, { ...payload, id: snapshotId("2026-05") })).toBe("mismatch");
    expect(verify(index, null)).toBe("missing");
  });
});

describe("pagination and history order", () => {
  const keys = ["2026-01", "2026-02", "2026-03", "2026-Q1", "2026-04", "2026-05"];
  const rows = keys.map(k => ({ id: snapshotId(k), period: parsePeriod(k), capturedAt: "x", digest: "d", headline: {}, decisions: 0 }));

  it("pages newest first with a period cursor and reports the total", () => {
    const first = page(rows, { limit: "2" }).value;
    expect(first.items.map(r => r.period.key)).toEqual(["2026-05", "2026-04"]);
    expect(first).toMatchObject({ total: 6, nextCursor: "2026-04" });
    const second = page(rows, { limit: "2", cursor: first.nextCursor }).value;
    expect(second.items.map(r => r.period.key)).toEqual(["2026-Q1", "2026-03"]);
    const last = page(rows, { limit: "5", cursor: second.nextCursor }).value;
    expect(last.items.map(r => r.period.key)).toEqual(["2026-02", "2026-01"]);
    expect(last.nextCursor).toBeNull();
    expect(page(rows, { type: "quarter" }).value.items.map(r => r.period.key)).toEqual(["2026-Q1"]);
  });

  it("rejects bad limits, unknown cursors and forged index rows", () => {
    expect(page(rows, { limit: "0" }).error.code).toBe("invalid-limit");
    expect(page(rows, { limit: "51" }).error.code).toBe("invalid-limit");
    expect(page(rows, { limit: "2.5" }).error.code).toBe("invalid-limit");
    expect(page(rows, { cursor: "2025-01" }).error.code).toBe("invalid-cursor");
    expect(page(rows, { type: "year" }).error.code).toBe("invalid-type");
    expect(page([...rows, { id: randomUUID(), period: parsePeriod("2026-06") }]).value.total).toBe(6);
  });

  it("finds the previous snapshot of the same period type", () => {
    expect(previousOf(rows, "2026-06").period.key).toBe("2026-05");
    expect(previousOf(rows, "2026-Q2").period.key).toBe("2026-Q1");
    expect(previousOf(rows, "2026-Q1")).toBeNull();
  });
});

describe("movement", () => {
  const before = buildContent({ period: parsePeriod("2026-05"), overview: overview(), risks, actions, capturedAt: "t", capturedBy: "a",
    decisions: [{ id: "treatment:r1", type: "treatment", title: "Treat r1" }, { id: "overdue:a9", type: "overdue", title: "Old action" }] });
  const changed = [
    { ...risks[0], "Residual likelihood": "Low", "Residual impact": "Medium" },
    { id: "r4", title: "New supplier", Likelihood: "High", Impact: "High" },
    { ...risks[1], Likelihood: "High", Impact: "Very High" },
  ];
  const after = buildContent({ period, overview: overview({ readiness: { ...overview().readiness, value: 72 }, actions: { state: "ok", open: 7, overdue: { count: 2 } } }),
    risks: changed, actions, capturedAt: "t", capturedBy: "a", decisions: [{ id: "treatment:r1", type: "treatment", title: "Treat r1" }] });

  it("labels each metric better, worse or steady by its own direction", () => {
    const move = movement(after, before);
    const by = Object.fromEntries(move.metrics.map(m => [m.key, m]));
    expect(by.readiness).toMatchObject({ from: 60, to: 72, delta: 12, direction: "better" });
    expect(by.openActions).toMatchObject({ delta: 2, direction: "worse" });
    expect(by.overdueActions.direction).toBe("flat");
    expect(moveText(by.readiness, true)).toBe("+12 pts, better");
    expect(moveText(by.openActions, true)).toBe("+2, worse");
    expect(formatDelta({ delta: null, from: null })).toBe("Not comparable");
  });

  it("tracks new, escalated, improved and removed risks and decisions carried over", () => {
    const move = movement(after, before);
    expect(move.previous).toEqual({ key: "2026-05", label: "May 2026" });
    expect(move.risks.added.map(r => r.id)).toEqual(["r4"]);
    expect(move.risks.improved).toEqual([{ id: "r1", title: "Unpatched hosts", band: "Medium", from: "Critical" }]);
    expect(move.risks.escalated).toEqual([{ id: "r2", title: "Vendor outage", band: "Critical", from: "Medium" }]);
    expect(move.risks.resolved).toEqual([]);
    expect(move.decisions).toEqual({ repeated: ["treatment:r1"], cleared: [{ id: "overdue:a9", title: "Old action" }] });
  });

  it("reports a first snapshot without inventing a baseline", () => {
    const move = movement(after, null);
    expect(move).toMatchObject({ previous: null, risks: null, decisions: null });
    expect(move.metrics.every(m => m.direction === "none" && m.from === undefined)).toBe(true);
    expect(moveText(move.metrics[0], false)).toBe("First snapshot");
  });
});

describe("decision cards", () => {
  it("raises decisions from recorded facts only, most urgent first", () => {
    const cards = decisionCandidates({ overview: overview(), risks, actions, today: "2026-06-20" });
    expect(cards.map(c => c.id)).toEqual(["overdue:a1", "acceptance:r2", "treatment:r1", "coverage:f1"]);
    expect(cards[1]).toMatchObject({ severity: "high", owner: "it@example.test", href: "/risks#r2", options: ["Renew acceptance", "Fund treatment", "Transfer the risk"] });
    expect(cards[2]).toMatchObject({ type: "treatment", recommendation: "Mitigate" });
    expect(cards[0].context).toBe("111 days past the 2026-03-01 due date.");
    expect(cards.some(c => c.id.endsWith("r3") || c.id.endsWith("a2") || c.id.endsWith("a3"))).toBe(false);
  });

  it("adds an audit card when a near engagement still has outstanding requests", () => {
    const audit = { state: "scheduled", open: 1, next: { id: "au1", title: "Annual review", date: "2026-07-10", days: 20 },
      requests: { outstanding: { count: 3 }, late: { count: 1 } } };
    const cards = decisionCandidates({ overview: overview({ audit }), risks: [], actions: [], today: "2026-06-20" });
    expect(cards.find(c => c.type === "audit")).toMatchObject({ id: "audit:au1", severity: "high", dueDate: "2026-07-10" });
  });

  it("validates the seal request against the server candidates", () => {
    const cards = decisionCandidates({ overview: overview(), risks, actions, today: "2026-06-20" });
    expect(sealRequest(null, cards).error.code).toBe("invalid-request");
    const value = sealRequest({ include: ["treatment:r1"], recommendations: { "treatment:r1": "Accept" }, summary: " Quarter on track  ",
      custom: [{ title: "Approve tooling", ask: "Fund a scanner", options: ["Yes", "No"], recommendation: "Yes", dueDate: "2026-07-01" }] }, cards).value;
    expect(value.summary).toBe("Quarter on track");
    expect(value.decisions.map(d => [d.id, d.recommendation])).toEqual([["treatment:r1", "Accept"], ["custom:1", "Yes"]]);
    expect(sealRequest({}, cards).value.decisions).toHaveLength(cards.length);
    expect(sealRequest({ include: ["treatment:forged"] }, cards).error.code).toBe("unknown-decision");
    expect(sealRequest({ recommendations: { "treatment:r1": "Ignore it" } }, cards).error.code).toBe("invalid-recommendation");
    expect(sealRequest({ custom: [{ title: "x" }] }, cards).error.code).toBe("invalid-decision");
    expect(sealRequest({ custom: [{ title: "x", ask: "y", dueDate: "2026-02-30" }] }, cards).error.code).toBe("invalid-decision-date");
    expect(sealRequest({ custom: [{ title: "x".repeat(161), ask: "y" }] }, cards).error.code).toBe("decision-too-long");
    expect(sealRequest({ custom: Array(5).fill({ title: "x", ask: "y" }) }, cards).error.code).toBe("too-many-custom");
    expect(sealRequest({ summary: "s".repeat(2001) }, cards).error.code).toBe("summary-too-long");
    const many = Array.from({ length: 6 }, (_, i) => ({ id: "treatment:x" + i, options: [] }));
    expect(sealRequest({ custom: Array(4).fill({ title: "x", ask: "y" }) }, many).error.code).toBe("too-many-decisions");
    expect(MAX_DECISIONS).toBe(8);
  });

  it("builds the browser seal body from form state and drops blank custom rows", () => {
    const cards = [{ id: "a", options: ["X"] }, { id: "b", options: [] }];
    expect(sealBody("2026-06", " Hi ", cards, new Set(["a"]), { a: "X", b: "" },
      [{ title: " T ", ask: "Ask", context: "", options: "One, Two,", recommendation: "One", owner: "", dueDate: "" },
        { title: "", ask: "", context: "", options: "", recommendation: "", owner: "", dueDate: "" }]))
      .toEqual({ period: "2026-06", summary: "Hi", include: ["a"], recommendations: { a: "X" },
        custom: [{ title: "T", ask: "Ask", context: "", owner: "", dueDate: "", options: ["One", "Two"], recommendation: "One" }] });
    expect(customRows([])).toEqual([]);
  });

  it("accepts only listed board outcomes and keeps every entry as history", () => {
    const content = { decisions: [{ id: "d1" }] };
    expect(outcomeRequest({ outcome: "Approved", note: " ok " }, content, "d1").value).toEqual({ outcome: "Approved", note: "ok" });
    expect(outcomeRequest({ outcome: "Maybe" }, content, "d1").error.code).toBe("invalid-outcome");
    expect(outcomeRequest({ outcome: "Approved" }, content, "d2").error.code).toBe("unknown-decision");
    const rows = [
      { snapshot: "s", decision: "d1", outcome: "Deferred", at: "2026-06-01T00:00:00Z", actor: "a" },
      { snapshot: "s", decision: "d1", outcome: "Approved", at: "2026-06-02T00:00:00Z", actor: "b", note: "Funded" },
      { snapshot: "other", decision: "d1", outcome: "Declined", at: "2026-06-03T00:00:00Z" },
    ];
    expect(latestOutcomes(rows, "s")).toEqual({ d1: { outcome: "Approved", note: "Funded", actor: "b", at: "2026-06-02T00:00:00Z", revisions: 1 } });
  });
});

describe("exports", () => {
  const content = buildContent({ period, overview: overview(), risks: [{ ...risks[0], title: "<script>alert(1)</script>" }], actions,
    capturedAt: "2026-06-20T10:00:00.000Z", capturedBy: "admin@example.test", company: "Example & Co", summary: "Line one\nLine two",
    decisions: decisionCandidates({ overview: overview(), risks, actions, today: "2026-06-20" }) });
  const input = { summary: { capturedAt: content.capturedAt, capturedBy: content.capturedBy, digest: digestOf(content) }, content,
    move: movement(content, null), outcomes: { "treatment:r1": { outcome: "Approved", note: "Funded", at: "2026-06-25T00:00:00Z" } }, state: "verified" };

  it("renders a printable report with decisions, movement, integrity and escaped values", () => {
    const html = reportHtml(input);
    expect(html).toContain("<title>Board report June 2026</title>");
    expect(html).toContain("Example &amp; Co");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain("Board outcome: <strong>Approved</strong>. Funded");
    expect(html).toContain("@media print");
    expect(html).toContain(input.summary.digest);
    expect(html).toContain("Integrity check: verified");
    expect(html).not.toMatch(/[\u2013\u2014]/);
    expect(reportHtml({ ...input, state: "mismatch" })).toContain("FAILED, do not rely on this report");
  });

  it("renders one slide per landscape page with a slide per decision", () => {
    const html = slidesHtml(input);
    expect(html).toContain("@page{size:13.333in 7.5in;margin:0}");
    expect((html.match(/<section class="slide/g) || []).length).toBe(7 + content.decisions.length);
    expect(html).toContain("Decision 1 of " + content.decisions.length);
    expect(html).not.toMatch(/<script/i);
  });

  it("renders Markdown with escaped table cells", () => {
    const md = reportMarkdown({ ...input, content: { ...content, summary: "a | b" } });
    expect(md).toContain("# Board report June 2026");
    expect(md).toContain("a \\| b");
    expect(md).toContain("| Requirement readiness |  | 60% | First snapshot |");
    expect(md).toContain("Board outcome: **Approved**. Funded");
  });
});

// Snapshot routes on loopback with a fixed clock and a header selected role.
const store = new Map();
const reads = [];
const bucket = kind => store.get(kind) ?? store.set(kind, new Map()).get(kind);
const db = {
  list: async (kind, lookup = null) => {
    reads.push([kind, lookup]);
    return [...bucket(kind).values()].filter(r => lookup === null || r.__lookup === lookup).map(({ __lookup, ...r }) => r);
  },
  lockRecord: async (kind, id) => bucket(kind).get(id) ?? null,
  put: async (kind, data, id = randomUUID(), lookup = null) => { bucket(kind).set(id, { ...data, id, __lookup: lookup }); return id; },
  transaction: async work => work(db),
  withCollectionLock: async work => work(db),
};
let clock = Date.parse("2026-06-20T12:00:00Z");
let server, base;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { const role = req.get("x-role"); req.user = role ? { role, email: role + "@example.test" } : {}; next(); });
  mountBoardReports(app, { db, now: () => clock });
  server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + server.address().port + "/api/";
});
afterAll(() => new Promise(resolve => server.close(resolve)));
beforeEach(() => {
  store.clear();
  reads.length = 0;
  clock = Date.parse("2026-06-20T12:00:00Z");
  for (const r of risks) db.put("risks", r, r.id);
  for (const a of actions) db.put("actions", a, a.id);
  db.put("company", { title: "Example Co" }, "c");
});
const call = async (path, { as = "admin", body, status = 200 } = {}) => {
  const response = await fetch(base + path, { method: body === undefined ? "GET" : "POST", headers: { "x-role": as, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });
  expect(response.status, path).toBe(status);
  return (response.headers.get("content-type") || "").includes("json") ? response.json() : response.text();
};

describe("snapshot routes", () => {
  it("lets staff read and only administrators seal or record outcomes", async () => {
    for (const as of ["auditor", "guest", ""]) {
      await call("board-snapshots", { as, status: 403 });
      await call("board-snapshots/draft?period=2026-06", { as, status: 403 });
    }
    expect(reads).toEqual([]);
    for (const as of ["editor", "viewer"]) {
      expect((await call("board-snapshots", { as })).canSeal).toBe(false);
      await call("board-snapshots", { as, body: { period: "2026-06" }, status: 403 });
    }
    const listing = await call("board-snapshots");
    expect(listing).toMatchObject({ total: 0, items: [], canSeal: true, today: "2026-06-20" });
    expect(listing.periods.map(p => p.key)).toEqual(["2026-Q2", "2026-06", "2026-05"]);
  });

  it("previews without saving, seals once and refuses to overwrite", async () => {
    const draft = await call("board-snapshots/draft?period=2026-06", { as: "viewer" });
    expect(draft).toMatchObject({ sealed: false, id: snapshotId("2026-06") });
    expect(draft.candidates.map(c => c.id)).toContain("treatment:r1");
    expect(bucket(SNAPSHOT_KIND).size + bucket(INDEX_KIND).size).toBe(0);
    await call("board-snapshots/draft?period=2026-02", { status: 400 });
    await call("board-snapshots", { body: { period: "2026-07" }, status: 400 });
    await call("board-snapshots", { body: { period: "2026-06", include: ["forged"] }, status: 400 });

    const sealed = await call("board-snapshots", { body: { period: "2026-06", summary: "First board pack", include: ["treatment:r1"] }, status: 201 });
    expect(sealed.id).toBe(snapshotId("2026-06"));
    const events = [...bucket("events").values()];
    expect(events).toEqual([expect.objectContaining({ action: "seal", record: sealed.id, digest: sealed.digest, actor: "admin@example.test" })]);

    const again = await call("board-snapshots", { body: { period: "2026-06", summary: "Rewrite history" }, status: 409 });
    expect(again.code).toBe("period-sealed");
    const opened = await call("board-snapshots/" + sealed.id, { as: "viewer" });
    expect(opened).toMatchObject({ integrity: "verified", canRecord: false, previousId: null });
    expect(opened.content.summary).toBe("First board pack");
    expect(opened.content.decisions.map(d => d.id)).toEqual(["treatment:r1"]);
  });

  it("keeps the sealed values when live records change and shows movement against the previous period", async () => {
    const may = await call("board-snapshots", { body: { period: "2026-05" }, status: 201 });
    db.put("risks", { id: "r5", title: "New exposure", Likelihood: "High", Impact: "Very High" }, "r5");
    db.put("actions", { ...actions[0], Status: "Done" }, "a1");
    const june = await call("board-snapshots", { body: { period: "2026-06" }, status: 201 });
    db.put("risks", { id: "r6", title: "Added after sealing", Likelihood: "Low", Impact: "Low" }, "r6");

    const opened = await call("board-snapshots/" + june.id);
    expect(opened.previousId).toBe(may.id);
    expect(opened.movement.previous.label).toBe("May 2026");
    expect(opened.movement.risks.added.map(r => r.id)).toEqual(["r5"]);
    expect(opened.content.risks.some(r => r.id === "r6")).toBe(false);
    expect(opened.movement.decisions.cleared.map(d => d.id)).toContain("overdue:a1");
    const history = await call("board-snapshots?limit=1");
    expect(history.items.map(i => i.period.key)).toEqual(["2026-06"]);
    expect(history.nextCursor).toBe("2026-06");
    expect((await call("board-snapshots?limit=1&cursor=2026-06")).items.map(i => i.period.key)).toEqual(["2026-05"]);
    await call("board-snapshots?limit=500", { status: 400 });

    // Payloads are read by identifier only, never as a whole collection.
    expect(reads.filter(([kind, lookup]) => kind === SNAPSHOT_KIND && lookup === null)).toEqual([]);
  });

  it("flags tampering, blocks outcomes on a damaged snapshot and appends outcomes otherwise", async () => {
    const { id } = await call("board-snapshots", { body: { period: "2026-06" }, status: 201 });
    const decision = (await call("board-snapshots/" + id)).content.decisions[0].id;
    await call(`board-snapshots/${id}/decisions/${encodeURIComponent(decision)}/outcome`, { as: "editor", body: { outcome: "Approved" }, status: 403 });
    await call(`board-snapshots/${id}/decisions/${encodeURIComponent(decision)}/outcome`, { body: { outcome: "Later" }, status: 400 });
    await call(`board-snapshots/${id}/decisions/${encodeURIComponent(decision)}/outcome`, { body: { outcome: "Deferred" }, status: 201 });
    clock += 60000;
    await call(`board-snapshots/${id}/decisions/${encodeURIComponent(decision)}/outcome`, { body: { outcome: "Approved", note: "Funded" }, status: 201 });
    expect(bucket(OUTCOME_KIND).size).toBe(2);
    expect((await call("board-snapshots/" + id)).outcomes[decision]).toMatchObject({ outcome: "Approved", note: "Funded", revisions: 1 });

    const row = bucket(SNAPSHOT_KIND).get(id);
    row.content = { ...row.content, summary: "Edited outside the routes" };
    expect((await call("board-snapshots/" + id)).integrity).toBe("mismatch");
    await call(`board-snapshots/${id}/decisions/${encodeURIComponent(decision)}/outcome`, { body: { outcome: "Noted" }, status: 409 });
    const response = await fetch(base + `board-snapshots/${id}/export?format=report`, { headers: { "x-role": "viewer" } });
    expect(response.headers.get("x-snapshot-integrity")).toBe("mismatch");
    expect(await response.text()).toContain("FAILED");
  });

  it("serves each export format with safe headers", async () => {
    const { id } = await call("board-snapshots", { body: { period: "2026-Q2" }, status: 201 });
    const get = (q, as = "viewer") => fetch(base + `board-snapshots/${id}/export${q}`, { headers: { "x-role": as } });
    const report = await get("?format=report");
    expect(report.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(report.headers.get("content-disposition")).toBeNull();
    expect(await report.text()).toContain("Board report Q2 2026");
    expect((await get("?format=slides&download=1")).headers.get("content-disposition")).toBe('attachment; filename="board-report-2026-q2-slides.html"');
    const md = await get("?format=markdown");
    expect(md.headers.get("content-type")).toContain("text/markdown");
    expect(md.headers.get("content-disposition")).toContain("board-report-2026-q2.md");
    const json = await (await get("?format=json")).json();
    expect(json).toMatchObject({ integrity: "verified", digest: digestOf(json.content) });
    expect((await get("?format=pdf")).status).toBe(400);
    expect((await get("?format=report", "auditor")).status).toBe(403);
    expect((await fetch(base + "board-snapshots/not-a-snapshot", { headers: { "x-role": "admin" } })).status).toBe(404);
    expect((await fetch(base + "board-snapshots/" + snapshotId("2026-01"), { headers: { "x-role": "admin" } })).status).toBe(404);
  });

  it("refuses to seal a period after its grace window from a later clock", async () => {
    clock = Date.parse("2026-08-20T00:00:00Z");
    const result = await call("board-snapshots", { body: { period: "2026-06" }, status: 400 });
    expect(result.code).toBe("period-closed");
    expect(riskRows(risks, actions, "2026-06-20")).toHaveLength(2);
  });
});
