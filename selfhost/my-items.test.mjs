/**
 * Verify assignment defaults using role-visible rows.
 * Browser filters control presentation only.
 */
import { it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MyItems, itemScope } from "../src/selfhost/pages/MyItems";
const rows = [{Owner:" Sam  Lee "}, {Owner:"SAM@example.invalid"}, {Owner:"Someone else"}];
const args = [rows, "sam@example.invalid", [{Email:" SAM@example.invalid ", title:"Sam Lee"}]];
it("matches email and People names by default", () => {
  expect(itemScope(...args).items).toEqual(rows.slice(0,2));
});
it("preserves saved views, URL filters and team choice", () => {
  expect(itemScope(...args, "", true).items).toBe(rows);
  for (const search of ["?f.Owner=Someone", "?view=Later", "?ids=a", "?q=test", "?status=Open"])
    expect(itemScope(...args, search).items).toBe(rows);
  expect(itemScope(...args, "", false, "team").items).toBe(rows);
});
it("falls back to the team without a match", () => {
  expect(itemScope(rows, "missing").scope).toBe("team");
  expect(itemScope(rows).items).toBe(rows);
});

it("renders the active scope, team counts and unmatched explanation", () => {
  const lists = {actions:rows.map((row,i) => ({...row, id:String(i), title:"Task " + i, Status:"Open"}))};
  const render = email => renderToStaticMarkup(createElement(MyItems, {email, lists, people:args[2], today:"2026-01-01"}));
  expect(render(args[1])).toContain('aria-pressed="true">My items (2)');
  expect(render(args[1])).toContain('aria-pressed="false">All team items (3)');
  expect(render("missing")).toContain("No open assignments matched your account.");
});
