import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InventorySummary, inventoryMeasures } from "../src/selfhost/uplift/evidence-preview/InventorySummary";
import { summarizeInventory } from "./uplift/evidence-preview/inventory.mjs";
import { CoverageTable } from "../src/selfhost/pages/Crosswalk";
import { FrameworkNameBadges, MappedBadges } from "../src/selfhost/components/FrameworkViews";
import { AssignedRuns } from "../src/selfhost/pages/Inventory";
import { MyItems } from "../src/selfhost/pages/MyItems";

const render = (component, props) => renderToStaticMarkup(createElement(component, props));

it("drills into every inventory count, including zero, without mixing review with validity", () => {
  const now = Date.UTC(2026, 0, 1);
  const rows = [
    { id: "a", freshness: "Fresh", reviewState: "Needs changes", previewKind: "pdf", expiresAt: "2026-01-31" },
    { id: "b", freshness: "Stale", reviewState: "Review outdated", locked: true, expiresAt: "2026-01-01" },
    { id: "c", reviewState: "Reviewed" },
  ];
  const summary = summarizeInventory(rows, now);
  expect(inventoryMeasures.map(m => m.count(summary))).toEqual([1, 0, 1, 1, 2, 1, 1, 3, 1, 1]);
  for (const measure of inventoryMeasures) {
    expect(rows.filter(r => measure.count(summarizeInventory([r], now)))).toHaveLength(measure.count(summary));
  }
  const html = render(InventorySummary, { rows });
  expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(10);
  expect(html).toContain("Show 0 due soon records");
  expect(render(InventorySummary, { rows, archived: true })).toBe("");
  expect(render(InventorySummary, { rows: [] })).toBe("");
});

it("links baseline chart segments to the matching status and mapping filters", () => {
  const rows = Array.from({length: 5}, (_, i) => ({
    requirement: "Check " + i, status: i ? "Gap" : "Covered",
    controls: i ? [] : [{ id: "control", title: "Access", reason: "Current", ready: true }],
  }));
  const html = render(CoverageTable, { rows, frameworkNames: new Map() });
  for (const filter of ["stage=Mapped", "stage=Unlinked", "status=Met", "status=Gap"]) {
    expect(html).toContain('href="?' + filter + '#coverage-table"');
  }
  expect(html).not.toMatch(/<button[^>]*>[^<]*<span[^>]*tabindex="0"/i);
});

it("keeps mapped codes linked and exposes the full mapping list on a single button", () => {
  const control = { requirements: [{ frameworkId: "pack A", requirementCode: "A1" }] };
  const html = render(MappedBadges, { control, frameworks: [{ id: "pack A", shortName: "Pack" }] });
  expect(html).toContain('href="/control-crosswalk#pack=pack%20A"');
  for (const names of [[], ["One", "Two", "Three"]]) {
    expect(render(FrameworkNameBadges, { names })).toContain('aria-haspopup="dialog"');
  }
});

it("exposes run status and overdue context through the playbook without adding edit rights", () => {
  const html = render(AssignedRuns, { controls: [{}], files: [], writable: false,
    tests: [{id: "t", source: "assigned", control: "a b", title: "Check", status: "Scheduled", dueDate: "2000-01-01"}] });
  expect(html).toMatch(/href="\/controls\?control=a%20b"[^>]*>.*Scheduled.*Overdue.*<\/a>/);
  expect(html).not.toContain("Edit run");
});

it("makes both scoped work totals actionable", () => {
  const html = render(MyItems, { today: "2026-01-01", lists: { actions: [
    { id: "a", title: "Review", Status: "Open", "Due date": "2025-01-01" },
  ] } });
  expect(html).toMatch(/aria-haspopup="dialog">1 open item/);
  expect(html).toMatch(/aria-haspopup="dialog">1 urgent/);
});
