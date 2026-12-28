import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium } from "playwright";
import { build } from "esbuild";
import { resolve } from "node:path";
import { awsControls } from "./aws-checks.mjs";
import { githubControls } from "./github-checks.mjs";
import { idpControls } from "./idp-checks.mjs";
import { projectFrameworks } from "./framework-state.mjs";
import { sharedControls } from "./catalog.mjs";
import { controlDomain, controlOrder, controlReadiness } from "../src/selfhost/components/control-order";
import { groupRecords } from "../src/components/ui/RecordOrder";

it("uses every catalog domain, with key fallback and a separate unknown category", () => {
  for (const c of sharedControls) {
    expect(controlDomain(c)).toBe(c.domain);
    expect(controlDomain({ key: c.key })).toBe(c.domain);
  }
  expect(controlDomain({ key: "CTL-ACC-2", domain: "Custom" })).toBe("Custom");
  for (const c of [...awsControls, ...githubControls, ...idpControls]) expect(controlDomain(c)).not.toBe("Other");
  const custom = projectFrameworks([], [{ id: "custom", Category: "Review" }], { controls: [] });
  expect(controlDomain(custom.controls[0])).toBe("Review");
  expect(controlDomain({})).toBe("Other");
  expect([{ ready: true }, { testResult: "Passed" }, { testResult: "Error" }, { testResult: "Failed" },
    { testResult: "Not run" }, { status: "Not applicable" }].map(controlReadiness))
    .toEqual(["Ready", "Needs attention", "Failed", "Failed", "Test required", "Not applicable"]);
});

it("orders domain groups alphabetically with Other last and readiness groups by status order", () => {
  const order = controlOrder(c => c);
  const rows = [{ key: "x-1" }, { key: "CTL-PRV-01" }, { key: "CTL-ACC-01", ready: true }, { key: "CTL-DAT-01", testResult: "Failed" }];
  const headings = group => [...groupRecords(rows, order.groups.find(g => g.label === group)).headings.values()];
  expect(headings("Domain / Category")).toEqual(["Access (1)", "Data (1)", "Privacy (1)", "Other (1)"]);
  expect(headings("Readiness status")).toEqual(["Ready (1)", "Failed (1)", "Test required (2)"]);
});

const controls = [
  ["CTL-ACC-10", "Alpha", ["a"], "Failed"],
  ["CTL-ACC-2", "Zulu", ["a", "b"], "Passed"],
  ["CTL-DAT-1", "Bravo", ["b"], "Not run"],
].map(([key, title, frameworks, testResult]) => ({
  key, id: key, title, frameworks, testResult, ready: testResult === "Passed",
  requirements: frameworks.map(frameworkId => ({ frameworkId, frameworkName: frameworkId,
    requirementCode: "R1", requirementTitle: "Review" })),
}));
const loadedFrameworks = ["a", "b"].map(id => ({
  id, name: id, shortName: id, controlCount: 2, requirementCount: 1, domains: [],
  totals: { Covered: 1, Partial: 0, Gap: 0 }, readiness: 100, mappedRequirements: 1,
  requirements: [{ code: "R1", title: "Review", status: "Covered",
    controls: controls.filter(c => c.frameworks.includes(id)).map(c => c.id) }],
}));
const state = { controls, loadedFrameworks, totals: { controls: 3, requirements: 2 }, frameworkCatalog: [] };

let browser, bundle;
// Bundle and launch once in a setup hook, like the other browser suites, so the
// shared setup budget absorbs a slow machine instead of the test's own budget.
beforeAll(async () => {
  bundle = await build({
    bundle: true, write: false, outfile: "fixture.js", jsx: "automatic", alias: { "@": resolve("src") },
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { FrameworkCrosswalk, ControlsFrameworkBar } from "@/selfhost/components/FrameworkViews";
      import { RecordTable } from "@/components/ui/empty-state";
      import { controlOrder } from "@/selfhost/components/control-order";
      const rows = window.fixture.controls;
      createRoot(document.querySelector("main")).render(location.pathname === "/controls" ? <>
        <ControlsFrameworkBar enabled total={rows.length} />
        <RecordTable label="Control" exportName="controls" rows={rows} status={r => r.testResult} renderTitle={r => r.title}
          order={controlOrder(r => r)} filters={[{ label: "Framework", plural: "frameworks", values: r => r.frameworks }]} />
      </> : <FrameworkCrosswalk enabled canLoad={false} />);
    ` },
  });
  browser = await chromium.launch({ headless: true });
}, 120000);
afterAll(async () => browser?.close(), 30000);

it("combines framework history, search, group counts and all four sorts in the workspace", async () => {
  const page = await browser.newPage();
  try {
    page.setDefaultTimeout(4000);
    await page.route("**/*", route => route.fulfill(route.request().url().includes("/api/")
      ? { json: state } : { contentType: "text/html", body: "<main></main>" }));
    const visit = async path => {
      await page.goto("http://localhost" + path);
      await page.evaluate(data => { window.fixture = data; }, state);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await page.waitForSelector("[data-framework-pills]");
    };
    await visit("/control-crosswalk?pack=a");
    const pill = id => page.locator(".fw-pill[data-framework='" + id + "']");
    const titles = () => page.locator(".fw-control-link").allTextContents();
    const group = page.getByLabel("Group by", { exact: true });
    const sort = page.getByLabel("Sort by", { exact: true });
    expect(await pill("a").getAttribute("aria-pressed")).toBe("true");
    expect(await pill("a").getAttribute("title")).toBe("a: 2 controls");
    expect(await titles()).toEqual(["Zulu", "Alpha"]);
    expect(await page.locator(".fw-overlap").allTextContents()).toEqual(["Mapped to 2 frameworks", "Mapped to 1 framework"]);
    await group.selectOption("Domain / Category");
    expect(await page.locator("th[colspan]").textContent()).toBe("Access (2)");
    await sort.selectOption("Title");
    expect(await titles()).toEqual(["Alpha", "Zulu"]);
    await sort.selectOption("Control ID");
    expect(await titles()).toEqual(["Zulu", "Alpha"]);
    await page.getByRole("searchbox").fill("Zulu");
    await pill("b").click();
    expect(await titles()).toEqual(["Zulu"]);
    expect(page.url()).toContain("#pack=b");
    await page.getByRole("searchbox").fill("");
    await page.locator(".fw-pill").first().click();
    expect(await titles()).toHaveLength(3);
    expect(page.url()).not.toContain("pack=");
    await group.selectOption("Readiness status");
    expect(await page.locator("th[colspan]").allTextContents()).toEqual(["Ready (1)", "Failed (1)", "Test required (1)"]);
    await group.selectOption("");
    await sort.selectOption("Readiness");
    expect(await titles()).toEqual(["Zulu", "Alpha", "Bravo"]);
    await page.goBack();
    await page.waitForSelector('.fw-pill[data-framework="b"][aria-pressed="true"]');
    expect(await titles()).toEqual(["Zulu", "Bravo"]);
    await page.getByTitle("Show requirements", { exact: true }).click();
    await page.waitForSelector('[data-framework-view="b"]');
    await visit("/control-crosswalk#pack=a&detail=requirements");
    await page.waitForSelector('[data-framework-view="a"]');
    await pill("b").click();
    expect(await titles()).toEqual(["Zulu", "Bravo"]);
    await page.goBack();
    await page.waitForSelector('[data-framework-view="a"]');
    await visit("/controls");
    await pill("a").click();
    await group.selectOption("Domain / Category");
    await sort.selectOption("Control ID");
    expect(await page.locator("tbody[data-record]").evaluateAll(rows => rows.map(r => r.dataset.record)))
      .toEqual(["CTL-ACC-2", "CTL-ACC-10"]);
    expect(await page.locator("[data-group]").textContent()).toBe("Access (2)");
    await page.evaluate(() => {
      URL.createObjectURL = blob => { window.exported = blob.text(); return "blob:fixture"; };
      HTMLAnchorElement.prototype.click = () => {};
    });
    await page.getByRole("button", { name: "Export JSON" }).click();
    const exported = JSON.parse(await page.evaluate(() => window.exported));
    expect(exported.map(row => row.Control)).toEqual(["Zulu", "Alpha"]);
  } finally {
    await page.close();
  }
}, 60000);
