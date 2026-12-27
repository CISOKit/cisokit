import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CoverageTable } from "../src/selfhost/pages/Crosswalk";
import { describe, expect, it } from "vitest";
import { coverage, snapshotResults, summarizeChecks } from "./coverage.mjs";
import { checks, record } from "./collectors.mjs";
import { collect } from "./monitor.mjs";
import { publicTrust } from "./workflows.mjs";
import { risksToReview } from "../src/components/overview/KpiStrip.tsx";
import { dashboardLists } from "../src/selfhost/uplift/readiness-integrity/dashboard";

const now = Date.parse("2026-06-15T12:00:00Z");
const iso = offset => new Date(now + offset).toISOString();
const control = { id: "c", title: "Access review", "Cadence days": "30", "Test result": "Passed" };
const input = {
  now, controls: [control], requirements: ["Access"], crosswalk: [{ Control: "c", Requirement: "Access" }],
  evidence: [{ id: "e", object: "sealed", Control: "c", uploadedAt: iso(-1) }],
};
const statement = [{ Audience: "Public", Control: "c" }];

describe("control effectiveness", () => {
  it("keeps dashboard, readiness and public monitoring aligned without a configured cadence", () => {
    const controls = [{ ...control, "Cadence days": "" }];
    const tests = [{ control: "c", result: "Passed", at: iso(-31 * 86400000) }];
    const dashboard = dashboardLists({ controls, "control-tests": tests }, "2026-06-15", now);
    expect(dashboard.controls[0]["Test result"]).toBe("Test overdue");
    expect(dashboard["control-tests"]).toBeUndefined();
    expect(coverage({ ...input, controls, tests }).totals.Covered).toBe(0);
    expect(publicTrust(statement, controls, tests, now)[0].monitoring.state).toBe("Needs attention");
    tests.push({ control: "c", result: "Passed", at: iso(-1) });
    expect(dashboardLists({ controls, "control-tests": tests }, "2026-06-15", now).controls[0]["Test result"]).toBe("Passed");
  });
  it.each([undefined, "", "bad", "2026-02-30", "2026-06-14T24:00:00Z", iso(1), iso(-30 * 86400000 - 1)])(
    "rejects an undated, invalid, future or expired pass (%s)", at => {
      const controls = [{ ...control, "Last tested": at }];
      const result = coverage({ ...input, controls });
      expect(result.rows[0]).toMatchObject({ status: "Partial", controls: [{ tested: false, ready: false }] });
      expect(publicTrust(statement, controls, [{ control: "c", at, result: "Passed" }], now)[0].monitoring.state)
        .not.toBe("Passing");
    });
  it("includes the exact cadence boundary and requires evidence on the passing control", () => {
    const controls = [{ ...control, "Last tested": iso(-30 * 86400000) }];
    expect(coverage({ ...input, controls }).totals.Covered).toBe(1);
    for (const file of [{ Control: "other" }, { uploadedAt: iso(1) }, { archivedAt: iso(-1) }, { object: "" }])
      expect(coverage({ ...input, controls, evidence: [{ ...input.evidence[0], ...file }] }).controls[0])
        .toMatchObject({ tested: true, ready: false });
    expect(coverage({ ...input, controls: [{ ...controls[0], check: "instance-sealed" }] }).totals.Covered).toBe(0);
  });
  it("resolves newer run history independently of order and ignores pending assignments", () => {
    const controls = [{ ...control, "Last tested": iso(-100) }];
    const tests = [{ control: "c", result: "Failed", at: iso(-1), source: "assigned" },
      { control: "c", result: "Passed", at: iso(-10) },
      { control: "c", source: "assigned", result: "Not run", recordedAt: iso(0) }];
    expect(coverage({ ...input, controls, tests }).controls[0]).toMatchObject({ tested: true, ready: false });
    expect(publicTrust(statement, controls, tests, now)[0].monitoring.state).toBe("Needs attention");
    tests[0].result = "Passed";
    expect(coverage({ ...input, tests }).totals.Covered).toBe(1);
    tests.push({ control: "c", result: "Not run", at: iso(0) });
    expect(coverage({ ...input, controls, tests }).totals.Covered).toBe(0);
    expect(publicTrust(statement, controls, tests, now)[0].monitoring).toEqual({ state: "Not tested", checked: null });
  });
  it("does not turn a mapping or approved exception into verification", () => {
    const result = coverage({ ...input, crosswalk: [...input.crosswalk, ...input.crosswalk],
      exceptions: [{ Control: "c", State: "Approved", Expires: "2026-07-01" }] });
    expect(result.rows[0].controls).toHaveLength(1);
    expect(result.controls[0]).toMatchObject({ requirements: 1, ready: false, tested: false, reason: "Approved exception" });
  });
});

it("renders independent crosswalk counts for mapped, tested and verified requirements", () => {
  const requirements = ["Access", "Backup", "Response", "Training"];
  const controls = [
    { ...control, "Last tested": iso(-1) },
    { ...control, id: "b", "Last tested": iso(-1), "Test result": "Failed" },
    { ...control, id: "r" },
  ];
  const crosswalk = controls.map((c, i) => ({ Control: c.id, Requirement: requirements[i] }));
  const { rows } = coverage({ ...input, requirements, controls, crosswalk });
  const html = renderToStaticMarkup(createElement(CoverageTable, { rows })).replace(/<[^>]+>/g, "");
  expect(html).toContain("Mapped3 of 4 (75%)");
  expect(html).toContain("Tested2 of 4 (50%)");
  expect(html).toContain("Verified1 of 4 (25%)");
});

describe("monitoring integrity", () => {
  it("reserves success for nonempty fully passing runs", () => {
    const pass = { result: "Passed" };
    expect(summarizeChecks([pass]).status).toBe("Operational");
    for (const list of [[], [{ result: "Not run" }], [pass, { result: "Skipped" }], [pass, {}]]) {
      expect(summarizeChecks(list).status).toBe("Unknown");
      expect(summarizeChecks(list).title).not.toMatch(/all automated checks passed/i);
    }
  });
  it("reconciles older snapshots with never-run catalog checks", () => {
    const rows = snapshotResults({ inventory: { result: "Passed" } }, [{ id: "inventory" }, { id: "review" }]);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ id: "review", result: "Not run" });
    expect(summarizeChecks(rows)).toMatchObject({ status: "Unknown", counts: { passed: 1, skipped: 1 } });
  });
  it("records a skipped attempt without stamping a successful test date", async () => {
    const rows = { controls: [{ ...control, check: "review", "Last tested": iso(-1) }], "control-tests": [] };
    const db = {
      list: async kind => rows[kind] ?? [],
      put: async (kind, data, id) => { rows[kind] = [{ ...data, id }]; },
    };
    await record(db, [{ id: "review", result: "Not run", detail: "No records" }], now);
    expect(rows.controls[0]).toMatchObject({ "Last tested": "", "Test result": "Not run" });
    expect(coverage({ ...input, controls: rows.controls, tests: rows["control-tests"] }).totals.Covered).toBe(0);
    expect(publicTrust(statement, rows.controls, rows["control-tests"], now)[0].monitoring.checked).toBeNull();
  });
  it("persists separate outcome counts and never infers storage success", async () => {
    const writes = new Map();
    const db = { list: async () => [], put: async (kind, row) => writes.set(kind, row) };
    const list = ["Passed", "Failed", "Error", "Not run", "Not run"].map((result, i) => ({
      id: i === 4 ? "instance-sealed" : "test-" + i,
      run: async () => {
        if (result === "Error") throw new Error("Unavailable");
        return { result, detail: i === 4 ? "Object store not connected" : "No records" };
      },
    }));
    await collect(db, { now }, list);
    expect(writes.get("snapshot")).toMatchObject({ reachable: false, failing: 2,
      checkCounts: { passed: 1, failed: 1, errored: 1, skipped: 1, unavailable: 1 } });
    expect((await collect(db, { now }, [])).title).toContain("No automated checks ran");
  });
  it("uses the same review-date boundary for the dashboard, drilldown and collector", async () => {
    const risks = [undefined, "", "2026-06-14", "2026-06-15", "2026-06-16", "2026-09-31"]
      .map((date, id) => ({ id, "Review date": date }));
    const dashboard = dashboardLists({ risks }, "2026-06-15", now);
    expect(risksToReview(dashboard.risks, "2026-06-15").map(r => r.id)).toEqual([0, 1, 2, 5]);
    expect(risks[0]["Review date"]).toBeUndefined();
    const check = checks.find(c => c.id === "risks-reviewed");
    expect(await check.run({ now, list: async () => risks })).toMatchObject({ result: "Failed", detail: "4 risks without a current review date" });
    expect((await check.run({ now, list: async () => risks.slice(3, 5) })).result).toBe("Passed");
  });
});
