/**
 * Grouped sidebar navigation: section order, headings, RBAC-driven hiding of empty
 * sections, the Trust Center key swap and the catch-all last section.
 * Mirrors the route visibility rule in src/selfhost/main.tsx. Synthetic roles only.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { NAV_GROUPS, NAV_KEYS, groupNavigation } from "../src/selfhost/uplift/theme-navigation/nav-groups";

// Routes the live (non sample) workspace defines, as in the pages map in main.tsx.
const PAGES = [
  "overview", "my-items", "board-reports", "tabletop", "setup", "controls", "control-crosswalk", "evidence-vault",
  "evidence-mapping", "policies", "risks", "vendors", "actions", "audits", "auditor", "access", "assets", "people",
  "integrations", "trust", "trust-requests", "public", "system", "hosting", "help", "invite",
];

/** Same rule as visible() in main.tsx for a signed-in role outside the sample workspace. */
function visibleFor(role) {
  const admin = role === "admin";
  const staff = ["admin", "editor", "viewer"].includes(role);
  const outsider = ["auditor", "guest"].includes(role);
  return (k) => admin || (staff && !["setup", "system"].includes(k)) || (k === "help" && outsider) ||
    ["public", "hosting", "invite"].includes(k) || (outsider && k === "trust") || (role === "auditor" && k === "auditor");
}

function sidebar(role) {
  const visible = visibleFor(role);
  const trustNav = visible("trust") ? "trust" : visible("public") ? "public" : null;
  const navKey = (k) => (k === "trust" ? (trustNav ? [trustNav] : []) : PAGES.includes(k) && visible(k) ? [k] : []);
  return groupNavigation(navKey).map(({ group, items }) => ({ label: group.label, id: group.id, items }));
}

describe("grouped navigation", () => {
  it("uses the five executive sections in order with stable heading ids", () => {
    expect(NAV_GROUPS.map((g) => g.label)).toEqual(["Workspace", "Compliance", "Risk & Audits", "Reporting & Trust", "Settings & Tools"]);
    expect(NAV_GROUPS.map((g) => g.id)).toEqual(["nav-workspace", "nav-compliance", "nav-risk-audits", "nav-reporting-trust", "nav-settings-tools"]);
    // Every id is a valid, unique HTML id for aria-labelledby.
    expect(new Set(NAV_GROUPS.map((g) => g.id)).size).toBe(NAV_GROUPS.length);
    for (const g of NAV_GROUPS) expect(g.id).toMatch(/^[a-z][a-z-]*$/);
  });

  it("places every route that had a sidebar link before the regrouping, each exactly once", () => {
    const previous = ["sample", "overview", "my-items", "board-reports", "setup", "controls", "control-crosswalk", "evidence-vault",
      "evidence-mapping", "policies", "risks", "vendors", "actions", "tabletop", "audits", "auditor", "access", "assets", "people",
      "integrations", "trust", "help", "system"];
    const all = NAV_GROUPS.flatMap((g) => g.keys);
    expect(new Set(all).size).toBe(all.length);
    for (const key of previous) expect(NAV_KEYS.has(key), key).toBe(true);
  });

  it("shows every section to administrators", () => {
    const groups = sidebar("admin");
    expect(groups.map((g) => g.label)).toEqual(NAV_GROUPS.map((g) => g.label));
    expect(groups.find((g) => g.id === "nav-workspace").items).toEqual(["overview", "my-items", "setup"]);
    expect(groups.find((g) => g.id === "nav-risk-audits").items).toEqual(["risks", "vendors", "actions", "tabletop", "audits", "auditor", "access"]);
    expect(groups.find((g) => g.id === "nav-reporting-trust").items).toEqual(["board-reports", "trust"]);
    expect(groups.find((g) => g.id === "nav-settings-tools").items).toEqual(["assets", "people", "integrations", "help", "system"]);
  });

  it("keeps administrator-only routes out for editors and viewers", () => {
    for (const role of ["editor", "viewer"]) {
      const items = sidebar(role).flatMap((g) => g.items);
      expect(items).not.toContain("setup");
      expect(items).not.toContain("system");
      expect(items).toContain("help");
      expect(sidebar(role).map((g) => g.label)).toHaveLength(5);
    }
  });

  it("hides empty sections, headings included, for outside roles", () => {
    expect(sidebar("guest")).toEqual([
      { label: "Reporting & Trust", id: "nav-reporting-trust", items: ["trust"] },
      { label: "Settings & Tools", id: "nav-settings-tools", items: ["help"] },
    ]);
    const auditor = sidebar("auditor");
    expect(auditor.map((g) => g.label)).toEqual(["Risk & Audits", "Reporting & Trust", "Settings & Tools"]);
    expect(auditor[0].items).toEqual(["auditor"]);
  });

  it("swaps the Trust Center key for the public page when the staff page is hidden", () => {
    const navKey = (k) => (k === "trust" ? ["public"] : []);
    expect(groupNavigation(navKey)).toEqual([{ group: NAV_GROUPS[3], items: ["public"] }]);
  });

  it("files routes that no section names under the last section so nothing drops out", () => {
    const groups = groupNavigation((k) => (k === "overview" ? [k] : []), ["overview", "new-page"]);
    expect(groups.map((g) => g.group.label)).toEqual(["Workspace", "Settings & Tools"]);
    expect(groups[1].items).toEqual(["new-page"]);
  });

  it("renders each section as a labelled group and keeps the mobile menu wiring", () => {
    const source = readFileSync("src/selfhost/main.tsx", "utf8");
    expect(source).toContain("groupNavigation(navKey)");
    expect(source).toMatch(/className="nav-group" role="group" aria-labelledby=\{id\}/);
    expect(source).toMatch(/<span className="nav-heading" id=\{id\}>\{label\}<\/span>/);
    expect(source).toContain('<nav id="workspace-nav" data-open={menuOpen} aria-label="Workspace">');
    expect(source).toContain('aria-controls="workspace-nav"');
    // Help and System health stay out of the read-only sample workspace.
    expect(source).toMatch(/\["help", "system"\]\.includes\(k\) && sample \? \[\]/);
    const css = readFileSync("src/selfhost/style.css", "utf8");
    expect(css).toMatch(/\.review \.nav-heading \{[^}]*text-transform: uppercase;/);
    expect(css).toMatch(/\.review \.nav-heading \{[^}]*color: rgb\(var\(--muted-foreground\)/);
  });
});
