/**
 * Verify assignment defaults using role-visible rows.
 * Browser filters control presentation only.
 */
import { it, expect, vi } from "vitest";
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

it("shows a single action without empty scope or digest controls for an empty team",()=>{
  const html = renderToStaticMarkup(createElement(MyItems,{lists:{},today:"2026-01-01"}));
  expect(html).toContain("Open Controls");
  expect(html).not.toContain("Assignment scope");
  expect(html).not.toContain("data-owner-digest");
});

it("renders the active scope, team counts and unmatched explanation", () => {
  const lists = {actions:rows.map((row,i) => ({...row, id:String(i), title:"Task " + i, Status:"Open"}))};
  const render = email => renderToStaticMarkup(createElement(MyItems, {email, lists, people:args[2], today:"2026-01-01"}));
  expect(render(args[1])).toContain('aria-pressed="true">My items (2)');
  expect(render(args[1])).toContain('aria-pressed="false">All team items (3)');
  expect(render("missing")).toContain("No open assignments matched your account.");
});

it("does not claim another person's assignments by a shared display name",()=>{
  const people = [...args[2],{Email:"other@example.invalid",title:"sam lee"}];
  expect(itemScope(rows,args[1],people).items).toEqual([rows[1]]);
  expect(itemScope([rows[0]],args[1],people).scope).toBe("team");
});

it("renders a saved owner view over the full team queue",()=>{
  const lists = {actions:rows.map((row,i) => ({...row,id:String(i),title:"Task "+i,Status:"Open"}))};
  vi.stubGlobal("location",{search:"?view=Later",hash:""});
  vi.stubGlobal("localStorage",{getItem:key=>key==="cisokit.views.my-items.v1"
    ? JSON.stringify([{name:"Later",search:"?f.Owner=Someone+else"}]) : null});
  try {
    const html = renderToStaticMarkup(createElement(MyItems,{email:args[1],lists,people:args[2],today:"2026-01-01"}));
    expect(html).toContain('aria-pressed="true">All team items (3)');
    const queue = html.match(/<table[\s\S]*?<\/table>/)?.[0];
    expect(queue).toContain("Task 2");
    expect(queue).not.toContain("Task 0");
    expect(html.indexOf("<table")).toBeLessThan(html.indexOf("data-owner-digest"));
  } finally { vi.unstubAllGlobals(); }
});
