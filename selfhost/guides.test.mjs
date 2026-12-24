import { expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { routes } from "./model.mjs";
import { helpFor } from "../src/selfhost/help-links.ts";

it("renders untrusted guide markup as text and only links to known guides", async () => {
  vi.stubGlobal("location", { pathname: "/help" });
  vi.stubGlobal("__GUIDES__", [{
    slug: "workspace", file: "WORKSPACE.md", title: "Guide", group: "Help",
    blocks: ["<script>alert(1)</script>", "<img src=x>", "[bad](javascript:alert)", "[safe](WORKSPACE.md)"],
  }]);
  try {
    const { Guides } = await import("../src/selfhost/Guides.tsx");
    const html = renderToStaticMarkup(createElement(Guides));
    expect(html).not.toMatch(/<script|<img|javascript:/);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('href="/help">safe</a>');
  } finally {
    vi.unstubAllGlobals();
  }
});

it("resolves contextual help against shipped headings", () => {
  const manifest = JSON.parse(readFileSync("docs/manifest.json", "utf8"));
  const allow = readFileSync(".dockerignore", "utf8").split(/\r?\n/);
  for (const { file } of manifest)
    if (!file.startsWith("../")) expect(allow).toContain("!docs/" + file);
  for (const route of routes) {
    const [slug, anchor] = helpFor(route).slice(6).split("#");
    const guide = manifest.find(entry => entry.slug === slug);
    expect(guide, route).toBeDefined();
    const text = readFileSync("docs/" + guide.file, "utf8");
    if (anchor) expect(text.split(/\r?\n/).filter(line => line.startsWith("## "))
      .map(line => line.slice(3).toLowerCase().replace(/[^a-z0-9]+/g, "-"))).toContain(anchor);
  }
});
