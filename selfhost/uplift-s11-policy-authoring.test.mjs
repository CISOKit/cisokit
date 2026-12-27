/**
 * Policy authoring in the browser: the Markdown reader used by the editor
 * preview and published views, and the helpers that decide which actions show.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { outline, parseInline, parseMarkdown, safeHref } from "../src/selfhost/uplift/policies/markdown-model.ts";
import { nextActions, stageBadge, stageCounts } from "../src/selfhost/uplift/policies/client.ts";

describe("policy Markdown", () => {
  it("reads headings, lists, quotes, code and rules", () => {
    const blocks = parseMarkdown([
      "# Purpose", "", "This policy covers **all staff**", "and contractors.", "",
      "- Lock devices", "- Report *lost* devices", "", "1. Triage", "2) Contain", "",
      "> Ask the security lead.", "", "```", "<b>kept as text</b>", "```", "---",
    ].join("\n"));
    expect(blocks.map(b => b.type)).toEqual(["heading", "paragraph", "list", "list", "quote", "code", "rule"]);
    expect(blocks[1]).toEqual({ type: "paragraph", children: [{ type: "text", text: "This policy covers " },
      { type: "strong", children: [{ type: "text", text: "all staff" }] }, { type: "text", text: " and contractors." }] });
    expect(blocks[2]).toMatchObject({ ordered: false, items: [[{ text: "Lock devices" }], [{ text: "Report " }, { type: "em" }, { text: " devices" }]] });
    expect(blocks[3]).toMatchObject({ ordered: true });
    expect(blocks[3].items).toHaveLength(2);
    expect(blocks[5]).toEqual({ type: "code", text: "<b>kept as text</b>" });
    expect(outline("# One\n\ntext\n\n## Two `x`")).toEqual(["One", "Two x"]);
  });

  it("keeps HTML as text and drops unsafe link targets", () => {
    expect(parseInline("<script>alert(1)</script>")).toEqual([{ type: "text", text: "<script>alert(1)</script>" }]);
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "//evil.test", "vbscript:x", "/\\evil"]) expect(safeHref(bad)).toBeNull();
    for (const good of ["https://example.org/a", "mailto:team", "/policies", "#scope"]) expect(safeHref(good)).toBe(good);
    expect(parseInline("[Open](javascript:void)")).toEqual([{ type: "text", text: "Open" }]);
    expect(parseInline("[Open](javascript:alert(1))").some(node => node.type === "link")).toBe(false);
    expect(parseInline("See [guide](/help/policies).")).toEqual([{ type: "text", text: "See " },
      { type: "link", href: "/help/policies", children: [{ type: "text", text: "guide" }] }, { type: "text", text: "." }]);
    expect(parseMarkdown("")).toEqual([]);
  });

  it("renders without raw HTML injection anywhere in the policy interface", () => {
    const dir = new URL("../src/selfhost/uplift/policies/", import.meta.url);
    for (const file of readdirSync(dir)) {
      const source = readFileSync(new URL(file, dir), "utf8");
      expect(source, file).not.toContain("dangerously" + "SetInnerHTML");
      expect(source, file).not.toMatch(new RegExp("[\\u2013\\u2014]"));
      expect(source, file).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
    }
  });
});

describe("policy actions", () => {
  const base = { id: "p", title: "T", stage: "Draft", requirements: [], acknowledged: 0, versionCount: 0, campaigns: 0, published: null, campaign: null };

  it("matches the server's role and independence checks", () => {
    const draft = { ...base, "Review state": "Draft", editedBy: "author" };
    expect(nextActions(draft, "editor", "author")).toMatchObject({ edit: true, submit: true, approve: false, renew: false });
    expect(nextActions(draft, "viewer", "viewer")).toMatchObject({ edit: false, submit: false });
    const review = { ...draft, "Review state": "In review" };
    expect(nextActions(review, "admin", "author").approveBlocked).toMatch(/Another administrator/);
    expect(nextActions(review, "admin", "Operator").approveBlocked).toBe("");
    expect(nextActions({ ...review, approvals: [{ actor: "Boss", at: "" }] }, "admin", "boss")).toMatchObject({ approve: false, approveBlocked: "You already approved this version." });
    expect(nextActions(review, "admin", "boss")).toMatchObject({ approve: true, returnToDraft: true });
    const published = { ...base, "Review state": "Approved", published: { version: 1 }, campaign: { status: "Open" } };
    expect(nextActions(published, "admin", "boss")).toMatchObject({ renew: true, campaign: false, closeCampaign: true });
    expect(nextActions({ ...published, campaign: null }, "editor", "e")).toMatchObject({ renew: false, campaign: true });
  });

  it("counts stages in board order and maps stages to badge variants", () => {
    const counts = stageCounts([{ ...base, stage: "Published" }, { ...base, stage: "Published" }, { ...base, stage: "Renewal overdue" }]);
    expect(counts).toEqual([["Draft", 0], ["In review", 0], ["Renewal overdue", 1], ["Published", 2]]);
    expect(stageBadge("Published")).toBe("success");
    expect(stageBadge("Renewal overdue")).toBe("destructive");
    expect(stageBadge("Renewal due")).toBe("warning");
    expect(stageBadge("Revision in review")).toBe("info");
    expect(stageBadge("Draft")).toBe("muted");
  });
});
