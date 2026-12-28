// Risk, audit, reporting and trust widgets: every metric opens or filters the records behind it.
import { beforeAll, afterAll, beforeEach, expect, test } from "vitest";
import { chromium } from "playwright";
import { build } from "esbuild";
import { resolve } from "node:path";
import { TRACK_FILTERS } from "../src/selfhost/uplift/tabletop/TabletopHub.tsx";

const SNAPSHOT = "11111111-2222-5333-8444-555555555555";
const today = new Date().toISOString().slice(0, 10);
const past = "2020-01-01";

const card = (id, title, extra) => ({
  id, title, request: "Synthetic request", status: "Open", stage: "requested", owner: "Alex", assignee: "", control: "c1",
  controlTitle: "Synthetic control", due: past, daysLeft: -3, overdue: false, dueSoon: false, lastActivity: null, idleDays: null,
  returns: 0, comments: [], receipt: false, hasFile: false, attachmentRevision: "", sampled: null, accepted: null, withdrawn: null, ...extra,
});
const board = {
  audit: { id: "a1", title: "Synthetic audit", scope: "", auditor: "auditor@example.test", periodStart: past, periodEnd: today, due: "", closedAt: null, closedBy: null },
  engagement: { controls: ["c1"], milestones: {}, lead: "", objectives: "", responseDays: 14, revision: null,
    scope: [{ id: "c1", title: "Synthetic control", owner: "Alex", primary: true, requests: 2 }] },
  stages: [
    { key: "requested", label: "Requested", items: [card("q1", "Overdue request", { overdue: true })] },
    { key: "revision", label: "Returned", items: [] },
    { key: "review", label: "In review", items: [] },
    { key: "accepted", label: "Accepted", items: [card("q2", "Accepted request", { stage: "accepted", status: "Accepted", owner: "Sam", daysLeft: 4 })] },
    { key: "withdrawn", label: "Withdrawn", items: [] },
  ],
  counts: { requested: 1, revision: 0, review: 0, accepted: 1, withdrawn: 0, total: 2, overdue: 1, dueSoon: 0 },
  progress: 50,
  deadlines: { overdue: [], dueSoon: [], milestones: { points: [], missing: [], next: null } },
  bottlenecks: [{ owner: "Alex", open: 1, overdue: 1, returned: 0, stale: 0, oldestIdle: 0, reasons: ["Overdue"], requests: ["q1"] }],
  closure: null, closable: { ready: false, blockers: [] }, today,
};
const period = { key: "2026-Q4", type: "quarter", label: "Q4 2026", start: "2026-10-01", end: "2026-12-31" };
const metrics = { readiness: 72, operations: 60, severeRisks: 3, overdueActions: 2 };
const content = { version: 1, period, capturedAt: today, capturedBy: "admin", asOf: today, summary: "", metrics,
  frameworks: [{ id: "f1", title: "ISO 27001", value: 50, total: 4, Covered: 2, Partial: 1, Gap: 1 }], bands: {}, risks: [], priorities: [], decisions: [] };
const movement = { previous: null, metrics: [], decisions: null,
  risks: { added: [{ id: "r1", title: "Synthetic risk", band: "High" }, { id: "r2", title: "Second risk", band: "Low" }], resolved: [], escalated: [], improved: [] } };
const api = {
  "board-snapshots": { items: [], total: 0, nextCursor: null, today, canSeal: false, periods: [{ ...period, id: "p" }] },
  "board-snapshots/draft": { id: "d", sealed: false, content, candidates: [], movement: { ...movement, risks: null } },
  ["board-snapshots/" + SNAPSHOT]: { integrity: "verified", summary: { id: SNAPSHOT, period, capturedAt: today, capturedBy: "admin", digest: "a".repeat(64) },
    content, movement, outcomes: {}, previousId: null, canRecord: false },
  "audits/a1/board": board,
  "collection-playbooks": [],
  "insurer-links": { enabled: true, links: [{ id: "abcd1234-0000", status: "Active", createdAt: Date.now(), expiresAt: Date.now() + 86400000,
    views: 0, summaries: { readiness: 80, operations: 70 }, disclaimer: "Synthetic disclaimer." }] },
  "public/insurer-readiness": { createdAt: Date.now(), expiresAt: Date.now() + 86400000, summaries: { readiness: 80 }, disclaimer: "Synthetic disclaimer." },
};

let browser, page, source;
beforeAll(async () => {
  const result = await build({
    bundle: true, write: false, jsx: "automatic", alias: { "@": resolve("src") }, loader: { ".css": "empty" },
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import {createRoot} from "react-dom/client";
      import {BoardReports} from "@/selfhost/uplift/reports/BoardReports";
      import {EngagementPanel} from "@/selfhost/uplift/audits/EngagementPanel";
      import {ReadinessTiles} from "@/selfhost/pages/Audits";
      import {RiskRegister} from "@/selfhost/pages/RiskRegister";
      import {InsurerLinks, InsurerReport} from "@/selfhost/uplift/insurer-link/InsurerLinks";
      const views = {
        board: () => <BoardReports/>,
        engagement: () => <EngagementPanel auditId="a1" admin={false} controls={[{id:"c1",title:"Synthetic control"}]}/>,
        tiles: () => <ReadinessTiles audit={{id:"a1",title:"Synthetic audit"}} requests={2} control={{id:"c1",title:"Synthetic control","Test result":"Failed"}}
          exceptions={1} expiring={["e1","e2"]}/>,
        "tiles-empty": () => <ReadinessTiles audit={{id:"a1",title:"Synthetic audit"}} requests={0}/>,
        risks: () => <RiskRegister history={false} rows={[
          {id:"r1",title:"Synthetic high",Likelihood:"Very High",Impact:"Very High"},
          {id:"r2",title:"Synthetic low",Likelihood:"Very Low",Impact:"Low"}]}/>,
        insurer: () => <InsurerLinks/>,
        report: () => <InsurerReport token="synthetic"/>,
      };
      const main = document.body.appendChild(document.createElement("main"));
      createRoot(main).render(views[window.view]());
    ` },
  });
  source = result.outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
}, 120000);
afterAll(async () => browser?.close());
beforeEach(async () => {
  page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith("/api/")) return route.fulfill({ contentType: "text/html", body: "<body></body>" });
    const key = url.pathname.slice(5);
    return Object.hasOwn(api, key) ? route.fulfill({ contentType: "application/json", body: JSON.stringify(api[key]) })
      : route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });
  return async () => page.close();
});
async function open(view, path = "/") {
  await page.goto("http://localhost" + path);
  await page.evaluate(v => { window.view = v; }, view);
  await page.addScriptTag({ content: source });
}
const nested = () => page.evaluate(() => document.querySelectorAll("a a, a button, button a, button button, summary button").length);

test("board headline tiles open the current records behind each figure", async () => {
  await open("board", "/board-reports");
  await page.getByRole("button", { name: "Preview draft" }).click();
  const tile = page.locator('[data-drill="board-severeRisks"]');
  await tile.waitFor();
  expect(await tile.getAttribute("href")).toBe("/risks?kpi=high-or-critical");
  expect(await tile.getAttribute("aria-label")).toBe("High and critical risks 3. Open these risks");
  expect(await page.locator('[data-drill="board-overdueActions"]').getAttribute("href")).toBe("/actions?f.Work=Open&due=overdue");
  expect(await page.locator('[data-drill="board-readiness"]').getAttribute("href")).toBe("/control-crosswalk");
  expect(await page.locator('[data-drill="board-operations"]').getAttribute("href")).toBe("/controls");
  expect(await nested()).toBe(0);
});

test("sealed snapshot links risk movement groups and framework rows", async () => {
  await open("board", "/board-reports#" + SNAPSHOT);
  const group = page.getByRole("link", { name: "Show new risks (2) in the register" });
  await group.waitFor();
  expect(await group.getAttribute("href")).toBe("/risks?ids=" + encodeURIComponent("r1,r2"));
  expect(await page.getByRole("link", { name: "ISO 27001" }).getAttribute("href")).toBe("/control-crosswalk?framework=ISO%2027001#baseline");
  expect(await page.locator('[data-drill="board-readiness"]').getAttribute("aria-label")).toContain("(current records)");
  expect(await nested()).toBe(0);
});

test("engagement chips and bottleneck owners filter the request board", async () => {
  await open("engagement", "/audits");
  const overdue = page.getByRole("button", { name: "Show 1 overdue requests on the board" });
  await overdue.click();
  const pressed = page.getByRole("button", { name: "Show every request. Showing overdue requests" });
  expect(await pressed.getAttribute("aria-pressed")).toBe("true");
  const board = page.getByRole("region", { name: "Request stages" });
  expect(await board.getByText("Overdue request").count()).toBe(1);
  expect(await board.getByText("Accepted request").count()).toBe(0);
  expect(await page.getByRole("status").filter({ hasText: "Showing 1 of 2" }).count()).toBe(1);
  await page.getByRole("button", { name: "Show all" }).click();
  expect(await board.getByText("Accepted request").count()).toBe(1);
  // Zero counts stay visible but cannot be pressed.
  expect(await page.getByRole("button", { name: "Show 0 returned requests on the board" }).isDisabled()).toBe(true);
  await page.getByRole("button", { name: "Show the 1 active requests for Alex" }).click();
  expect(await page.getByRole("combobox", { name: "Owner" }).inputValue()).toBe("Alex");
  expect(await board.getByText("Accepted request").count()).toBe(0);
  await page.keyboard.press("Tab");
  expect(await nested()).toBe(0);
});

test("audit readiness tiles link to requests, the control, exceptions and expiring files", async () => {
  await open("tiles", "/audits");
  const href = id => page.locator(`[data-drill="audit-${id}"]`).getAttribute("href");
  expect(await href("requests")).toBe("/auditor?engagement=a1&status=Open");
  expect(await href("test")).toBe("/controls?control=c1");
  expect(await href("exceptions")).toBe("/controls?control=c1");
  expect(await href("expiring")).toBe("/evidence-vault?ids=" + encodeURIComponent("e1,e2"));
  expect(await page.getByRole("link", { name: "Control test Failed. Open Synthetic control" }).count()).toBe(1);
  // Keyboard reaches every tile in order.
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-drill"))).toBe("audit-requests");
});

test("readiness tiles without data stay honest and are not links", async () => {
  await open("tiles-empty", "/audits");
  expect(await page.locator('[data-drill="audit-test"]').evaluate(el => el.tagName)).toBe("DIV");
  expect(await page.locator('[data-drill="audit-expiring"]').innerText()).toContain("Not checked");
  expect(await page.locator('[data-drill="audit-exceptions"]').count()).toBe(0);
  expect(await page.locator('[data-drill="audit-requests"]').getAttribute("data-empty")).toBe("");
});

test("risk register applies ?kpi= deep links once and drops the parameter", async () => {
  await open("risks", "/risks?kpi=high-or-critical");
  await page.waitForFunction(() => new URL(location.href).searchParams.get("ids") === "r1");
  expect(new URL(page.url()).searchParams.has("kpi")).toBe(false);
});

test("risk register ignores unknown deep links", async () => {
  await open("risks", "/risks?kpi=unknown");
  await page.getByText("Illustrative risk matrix").waitFor();
  const url = new URL(page.url());
  expect(url.searchParams.has("ids")).toBe(false);
  expect(url.searchParams.has("kpi")).toBe(false);
});

test("insurer link summaries drill down for staff and never on the public report", async () => {
  await open("insurer", "/trust");
  await page.getByText("Shared summaries").click();
  expect(await page.locator('[data-drill="insurer-readiness"]').getAttribute("href")).toBe("/control-crosswalk");
  expect(await page.locator('[data-drill="insurer-operations"]').getAttribute("href")).toBe("/controls");
  await open("report", "/insurer");
  await page.getByText("Synthetic disclaimer.").waitFor();
  expect(await page.locator("main a").count()).toBe(0);
});

test("tabletop follow up filters match the server tracking counts", () => {
  const rows = [
    { verification: "Open", overdue: true }, { verification: "Open", overdue: false },
    { verification: "Awaiting verification", overdue: false }, { verification: "Verified", overdue: false },
  ];
  const count = key => rows.filter(TRACK_FILTERS[key]).length;
  expect([count("open"), count("overdue"), count("closed"), count("verified")]).toEqual([2, 1, 2, 1]);
});
