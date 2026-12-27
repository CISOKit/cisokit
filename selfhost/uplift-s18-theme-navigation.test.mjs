import { describe, expect, it, vi } from "vitest";
import { createTheme } from "../src/selfhost/uplift/theme-navigation/Appearance";
import { clearTableFilters, createRecordLinks, fragmentId, hasTableFilters, recordUrl } from "../src/selfhost/uplift/theme-navigation/records";
import { tableSearch, readTableState } from "../src/lib/table-state";

function browser(initial) {
  const media = Object.assign(new EventTarget(), { matches: true });
  const classes = new Set();
  const root = { dataset: {}, classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name) } };
  const storage = { getItem: () => initial, setItem: vi.fn() };
  const host = Object.assign(new EventTarget(), {
    matchMedia: () => media, document: { documentElement: root }, localStorage: storage,
  });
  return { host, media, classes, root, storage };
}

describe("workspace appearance", () => {
  it("follows the system until overridden and handles another tab clearing preferences", () => {
    const { host, media, classes, root, storage } = browser("invalid");
    const theme = createTheme(host);
    expect(theme.get()).toBe("system");
    expect(classes.has("dark")).toBe(true);
    media.matches = false;
    media.dispatchEvent(new Event("change"));
    expect(root.dataset.theme).toBe("light");
    theme.set("dark");
    expect(storage.setItem).toHaveBeenCalledWith("cisokit.selfhost.theme", "dark");
    media.dispatchEvent(new Event("change"));
    expect(root.dataset.theme).toBe("dark");
    host.dispatchEvent(Object.assign(new Event("storage"), { key: null, newValue: null }));
    expect(theme.get()).toBe("system");
    expect(classes.has("dark")).toBe(false);
    theme.dispose();
  });

  it("uses a saved preference on first render and works without storage access", () => {
    const { host, root } = browser("light");
    createTheme(host).dispose();
    expect(root.dataset.theme).toBe("light");
    Object.defineProperty(host, "localStorage", { get() { throw Error("Disabled"); } });
    const theme = createTheme(host);
    expect(root.dataset.theme).toBe("dark");
    theme.set("light");
    expect(root.dataset.theme).toBe("light");
    theme.dispose();
  });
});

describe("record navigation", () => {
  it("keeps route, filters, drawer selection and section through open, filtering and close", () => {
    const href = "https://workspace.test/sample/actions?risk=r1&q=review&f.Owner=Team#records";
    const url = recordUrl(href, "item / +&?=");
    expect(url.searchParams.get("record")).toBe("item / +&?=");
    url.search = tableSearch({ ...readTableState(url.search), q: "new" }, url.search);
    expect(url.searchParams.get("record")).toBe("item / +&?=");
    const closed = recordUrl(url.href, "", "item / +&?=");
    expect(closed.pathname).toBe("/sample/actions");
    expect(closed.hash).toBe("#records");
    expect(Object.fromEntries(closed.searchParams)).toEqual({ risk: "r1", q: "new", "f.Owner": "Team" });
  });

  it("handles legacy links without intercepting framework fragments or crashing on bad escapes", () => {
    expect(fragmentId("#item%201")).toBe("item 1");
    expect(fragmentId("#%zz")).toBe("");
    expect(fragmentId("#pack=one")).toBe("");
    expect(recordUrl("https://workspace.test/actions#item%201", "", "item 1").hash).toBe("");
  });
});

function workspace(href, ids) {
  const entries = [new URL(href)];
  let index = 0;
  const location = { get href() { return entries[index].href; }, get search() { return entries[index].search; }, get hash() { return entries[index].hash; } };
  const history = {
    state: null,
    pushState: (_s, _u, url) => { entries.splice(index + 1, Infinity, new URL(url)); index++; },
    replaceState: (_s, _u, url) => { entries[index] = new URL(url); },
  };
  const open = new Set();
  const rendered = new Set(ids);
  let links;
  const find = id => rendered.has(id) ? {
    open: open.has(id),
    // A real toggle is a click, so the controller sees its own presses too.
    toggle: () => { links.clicked(id, open.has(id)); open.has(id) ? open.delete(id) : open.add(id); },
    reveal: vi.fn(),
  } : undefined;
  const notices = [];
  links = createRecordLinks({ location, history }, find, state => notices.push(state));
  const user = id => { links.clicked(id, open.has(id)); open.has(id) ? open.delete(id) : open.add(id); };
  const go = step => { index += step; links.navigated(); };
  return { links, open, rendered, notices, user, go, url: () => entries[index], length: () => entries.length };
}

describe("record link controller", () => {
  it("opens the linked row once rows render and keeps history in step with the expanded row", () => {
    const page = workspace("https://workspace.test/actions?q=Review&sort=Due", []);
    page.links.sync(false);
    page.user("a");
    expect(page.url().search).toBe("?q=Review&sort=Due&record=a");
    page.user("b");
    expect(page.url().searchParams.get("record")).toBe("b");
    expect(page.length()).toBe(3);
    page.rendered.add("a"); page.rendered.add("b");
    page.go(-1);
    expect([...page.open]).toEqual(["a"]);
    page.go(1);
    expect(page.open.has("b")).toBe(true);
    page.user("b");
    expect(page.url().search).toBe("?q=Review&sort=Due");
    expect(page.length()).toBe(3);
  });

  it("reopens a shared link after load without adding history and reports unavailable records", () => {
    const page = workspace("https://workspace.test/risks?record=r%201", []);
    page.links.sync(false);
    expect(page.notices.at(-1)?.missing).toBe(false);
    page.links.sync(true);
    expect(page.notices.at(-1)).toEqual({ target: "r 1", missing: true, filtered: false });
    page.rendered.add("r 1");
    page.links.sync();
    expect(page.open.has("r 1")).toBe(true);
    expect(page.length()).toBe(1);
    expect(page.notices.at(-1)?.missing).toBe(false);
    page.links.sync();
    expect(page.open.has("r 1")).toBe(true);
  });

  it("offers to clear only filters that can hide a record and keeps the record and sort", () => {
    const page = workspace("https://workspace.test/actions?q=none&record=a", []);
    page.links.sync(true);
    expect(page.notices.at(-1)?.filtered).toBe(true);
    expect(hasTableFilters("?sort=Due&dir=desc&record=a")).toBe(false);
    expect(hasTableFilters("?f.Owner=Team")).toBe(true);
    const cleared = clearTableFilters("https://workspace.test/actions?q=x&status=Open&f.Owner=Team&ids=a,b&view=Mine&sort=Due&dir=desc&record=a&risk=r1#records");
    expect(Object.fromEntries(cleared.searchParams)).toEqual({ sort: "Due", dir: "desc", record: "a", risk: "r1" });
    expect(cleared.hash).toBe("#records");
  });
});

if (process.env.CISOKIT_BROWSER_TEST === "on") it("restores records and theme across mobile navigation and reload", async () => {
  const { build } = await import("vite");
  const { chromium } = await import("playwright");
  const { output } = await build({ configFile: "selfhost/vite.config.mjs", build: { write: false }, logLevel: "error" });
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage({ colorScheme: "dark" });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith("/api/")) return route.fulfill({ json: path === "/api/config"
        ? { role: "viewer", setup: true, company: "Sample" }
        : path === "/api/data/actions" ? [{ id: "row 1", title: "Review queue", Status: "Open" }] : [] });
      const file = output.find(asset => asset.fileName === (path === "/actions" ? "index.html" : path.slice(1)));
      if (!file) return route.abort();
      return route.fulfill({ contentType: file.type === "chunk" ? "application/javascript" :
        path.endsWith(".css") ? "text/css" : "text/html", body: file.code ?? file.source });
    });
    await page.goto("http://localhost/actions?q=Review");
    const button = page.locator("tbody[data-record] button[aria-expanded]").first();
    await button.waitFor();
    expect(await page.locator("html").getAttribute("data-theme")).toBe("dark");
    for (const width of [1280, 800, 390, 320]) {
      await page.setViewportSize({ width, height: 650 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    const menu = page.locator(".workspace-menu");
    await menu.click();
    await page.locator(".appearance select").selectOption("light");
    await page.keyboard.press("Escape");
    expect(await menu.getAttribute("aria-expanded")).toBe("false");
    expect(await menu.evaluate(el => el === document.activeElement)).toBe(true);
    await button.click();
    expect(new URL(page.url()).searchParams.get("record")).toBe("row 1");
    await page.goBack();
    await page.locator(".record-detail").waitFor({ state: "hidden" });
    await page.goForward();
    await page.locator(".record-detail").waitFor();
    await page.reload();
    await page.locator(".record-detail").waitFor();
    expect(await page.locator("html").getAttribute("data-theme")).toBe("light");
    await button.click();
    expect(new URL(page.url()).search).toBe("?q=Review");
    await page.goto("http://localhost/actions?q=unmatched&record=row+1");
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.locator(".record-detail").waitFor();
    await page.goto("http://localhost/actions?record=missing");
    await page.getByText("The linked record is unavailable in this view.").waitFor();
    expect(await page.locator(".record-detail").count()).toBe(0);
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
}, 90000);
