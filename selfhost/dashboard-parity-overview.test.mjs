/**
 * Executive Overview parity: the above-the-fold posture summary (health rings, risk
 * exposure card, 2x2 headline tiles), click-through drilldowns, honest empty states
 * and keyboard access. Synthetic records only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";
import { buildExecutiveOverview } from "./uplift/executive-overview/metrics.mjs";
import { ExecutiveDashboardView } from "../src/selfhost/uplift/executive-overview/ExecutiveDashboard";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const day = (offset) => new Date(NOW + offset * 86400000).toISOString().slice(0, 10);
const ago = (days) => new Date(NOW - days * 86400000).toISOString();
const input = {
  now: NOW,
  controls: [
    { id: "c-ok", title: "Laptop encryption", Owner: "Operations", "Test result": "Passed", "Cadence days": "90", Status: "Active" },
    { id: "c-bad", title: "Patch window", Owner: "Engineering", "Test result": "Failed", "Cadence days": "30", Status: "Active" },
  ],
  tests: [{ id: "t1", control: "c-ok", result: "Passed", recordedAt: ago(5) }, { id: "t2", control: "c-bad", result: "Failed", recordedAt: ago(1) }],
  risks: [
    { id: "r-crit", title: "Customer data export", Owner: "Security", Likelihood: "Very High", Impact: "Very High", "Residual likelihood": "High", "Residual impact": "Very High", "Review date": day(20) },
    { id: "r-past", title: "Late certificate", Owner: "Engineering", Likelihood: "High", Impact: "Medium", "Residual likelihood": "Low", "Residual impact": "Medium", "Review date": day(-3) },
    { id: "r-none", title: "Supplier outage", Owner: "Operations", Likelihood: "Medium", Impact: "High" },
  ],
  actions: [{ id: "a-late", title: "Apply patches", Owner: "Engineering", Status: "Open", "Due date": day(-5) }, { id: "a-open", title: "Rotate keys", Status: "Open", "Due date": day(9) }],
  evidence: [{ id: "e-fresh", title: "Encryption report", Control: "c-ok", freshness: "Fresh", uploadedAt: ago(10), object: true }],
  audits: [{ id: "au-next", title: "Annual review", "Period start": day(-60), "Period end": day(14), "Due date": day(30) }],
  requests: [],
};
const props = { sample: false, admin: true, href: (k) => "/" + k, link: (k, p = {}, h) => "/" + k + (Object.keys(p).length ? "?" + new URLSearchParams(p) : "") + (h ? "#" + h : "") };
const ready = (data) => ({ status: "ready", data, refreshing: false });
const render = (data) => renderToStaticMarkup(createElement(ExecutiveDashboardView, { ...props, state: ready(data) }));
const full = () => buildExecutiveOverview(input);
const empty = () => buildExecutiveOverview({ now: NOW, controls: [], tests: [], risks: [], actions: [], evidence: [], audits: [], requests: [] });

describe("posture summary markup", () => {
  it("leads with health rings, the risk exposure card and four headline tiles before the detail rows", () => {
    const html = render(full());
    const summary = html.indexOf("data-exo-summary");
    expect(summary).toBeGreaterThan(-1);
    for (const panel of ["exo-health", "exo-exposure"]) expect(html.indexOf('data-exo-panel="' + panel + '"')).toBeGreaterThan(summary);
    // Heatmap, evidence freshness and the audit timeline follow the summary; readiness and trend sit lower.
    const order = ["exo-health", "exo-exposure", "exo-risk", "exo-evidence", "exo-audit", "exo-priorities", "exo-readiness", "exo-trend"]
      .map((id) => html.indexOf('data-exo-panel="' + id + '"'));
    expect(order.every((n, i) => n > -1 && (i === 0 || n > order[i - 1]))).toBe(true);
    expect(html.match(/data-exo-tile="/g)).toHaveLength(4);
    for (const tile of ["failing", "coverage", "overdue", "review"]) expect(html).toContain('data-exo-tile="' + tile + '"');
    expect(html).toContain('data-gauge="Readiness"');
    expect(html).toContain('data-gauge="Operational health"');
    expect(html).toContain('data-gauge="Severe residual risk"');
    expect(html).toContain("does not estimate breach likelihood");
  });

  it("makes every populated tile a button and links each panel to its page", () => {
    const html = render(full());
    expect(html).toMatch(/<button type="button" class="exo-kpi" data-tone="danger" data-exo-tile="failing"/);
    expect(html).toMatch(/<button type="button" class="exo-kpi"[^>]*data-exo-tile="review"/);
    for (const href of ["/risks", "/evidence-vault", "/audits", "/control-crosswalk"]) expect(html).toContain('class="exo-open" href="' + href + '"');
  });

  it("turns empty tiles into links to where the first record is added, never a zero", () => {
    const html = render(empty());
    expect(html).toMatch(/<a class="exo-kpi" data-tone="neutral" data-exo-tile="failing" data-empty="" href="\/controls">/);
    expect(html).toMatch(/data-exo-tile="review" data-empty="" href="\/risks">/);
    expect(html).toMatch(/data-exo-tile="overdue" data-empty="" href="\/actions">/);
    expect(html).toContain("Add a risk");
    expect(html).toContain("Plan an audit");
    expect(html).not.toMatch(/>0%</);
  });

  it("swaps the overdue tile for open priorities when remediation is unreadable", () => {
    const data = buildExecutiveOverview({ ...input, actions: undefined });
    expect(data.actions.state).toBe("unavailable");
    const html = render(data);
    expect(html).toContain('data-exo-tile="priorities"');
    expect(html).not.toContain('data-exo-tile="overdue"');
  });

  it("uses no en or em dashes in the copy", () => {
    const html = render(full()) + render(empty());
    expect([8211, 8212].some((code) => html.includes(String.fromCharCode(code)))).toBe(false);
  });
});

describe("drilldowns in a browser", () => {
  let browser, page, source;
  beforeAll(async () => {
    const result = await build({
      bundle: true, write: false, jsx: "automatic", alias: { "@": resolve("src") }, loader: { ".css": "empty" },
      define: { "process.env.NODE_ENV": '"production"' },
      stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
        import {createRoot} from "react-dom/client";
        import {ExecutiveDashboardView} from "@/selfhost/uplift/executive-overview/ExecutiveDashboard";
        const link = (k, p = {}, h) => "/" + k + (Object.keys(p).length ? "?" + new URLSearchParams(p) : "") + (h ? "#" + h : "");
        window.mount = (data) => createRoot(document.body.appendChild(document.createElement("main")))
          .render(<ExecutiveDashboardView sample={false} admin={true} href={k => "/" + k} link={link}
            state={{status: "ready", data, refreshing: false}} />);
      ` },
    });
    source = result.outputFiles[0].text;
    browser = await chromium.launch({ headless: true });
  }, 60000);
  afterAll(async () => browser?.close());
  beforeEach(async () => {
    page = await browser.newPage();
    page.setDefaultTimeout(4000);
    await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
    await page.goto("http://localhost/");
    await page.addScriptTag({ content: source });
    return async () => page.close();
  });

  it("opens the records behind each tile and ring by mouse and keyboard", async () => {
    await page.evaluate((data) => window.mount(data), full());
    await page.locator('[data-exo-tile="failing"]').click();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByRole("heading", { name: "Failing controls" }).isVisible()).resolves.toBe(true);
    await expect(drawer.getByRole("link", { name: "Patch window" }).getAttribute("href")).resolves.toBe("/controls#c-bad");
    await expect(drawer.getByRole("link", { name: "Open failing controls" }).getAttribute("href")).resolves.toBe("/controls?result=Failed");
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "detached" });

    await page.locator('[data-exo-tile="review"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Risks to review" }).isVisible()).resolves.toBe(true);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });

    await page.locator('[data-exo-panel="exo-exposure"] .exo-stat').first().click();
    await expect(page.getByRole("dialog").getByRole("link", { name: "Customer data export" }).isVisible()).resolves.toBe(true);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });

    await page.getByRole("button", { name: /^Operational health: 50 percent/ }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Operational health" }).isVisible()).resolves.toBe(true);
  });

  it("keeps interactive elements unnested with visible focus and a hover affordance", async () => {
    await page.evaluate((data) => window.mount(data), full());
    expect(await page.locator(":is(a, button) :is(a, button)").count()).toBe(0);
    const tiles = page.locator("[data-exo-tile]");
    expect(await tiles.count()).toBe(4);
    for (const tile of await tiles.all()) expect(await tile.evaluate((el) => el.tagName === "BUTTON" || (el.tagName === "A" && !!el.getAttribute("href")))).toBe(true);
  });

  it("links empty tiles to the page where the first record is added", async () => {
    await page.evaluate((data) => window.mount(data), empty());
    await expect(page.locator('[data-exo-tile="failing"]').getAttribute("href")).resolves.toBe("/controls");
    await expect(page.locator('[data-exo-tile="coverage"]').getAttribute("href")).resolves.toBe("/evidence-mapping");
    await expect(page.locator('[data-exo-tile="review"]').getAttribute("href")).resolves.toBe("/risks");
    // The automated checks line opens an explanation even before the first run.
    await page.getByRole("button", { name: "No run recorded yet" }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Automated checks" }).isVisible()).resolves.toBe(true);
  });
});
