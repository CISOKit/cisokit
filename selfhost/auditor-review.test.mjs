/**
 * Verify external review and export against mixed engagement fixtures.
 * Exercise authorization and projection without a network or database.
 */
import { it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AuditorShell } from "../src/components/auditor-portal/AuditorShell";
import { adjacent, filterRequests, navigationKey, nextReview, pbcCsv, pbcSummary, reviewCounts } from "../src/lib/auditor-portal/review";
import { csvCell } from "../src/lib/csv-cell";
import { assignedAudit, auditorContext, visibleRows } from "./workflows.mjs";
import { can } from "./policy.mjs";

const audit = {id:"one",title:'Quarter, "A"'};
const rows = [
  {id:"a",Audit:"one",title:"Access",Sample:"Payroll list",Status:"Responded",file:true,evidenceDigest:"abc123",Response:"Private reply",notes:"Private note",comments:[{message:"Private discussion"}]},
  {id:"b",Audit:"one",title:"Change",Status:"Returned",Response:"Earlier response"},
  {id:"c",Audit:"one",title:"Log",Status:"Responded",mode:"requests",file:true},
  {id:"d",Audit:"one",title:"Access log",Status:"Open",Response:"Draft"},
  {id:"e",Audit:"two",title:"Other engagement",Status:"Accepted"},
];

it("matches submitted responses, excludes closed work and searches across fields", () => {
  expect(filterRequests(rows,"Needs my review")).toEqual([rows[0],rows[2]]);
  expect(filterRequests(rows,"Submitted","  PAYroll access ")).toEqual([rows[0]]);
  expect(filterRequests(rows,"All","ABC123")).toEqual([rows[0]]);
  expect(filterRequests(rows,"Returned")).toEqual([rows[1]]);
  expect(filterRequests(rows,"Open")).toEqual([rows[3]]);
  expect(filterRequests(rows,"Accepted")).toEqual([rows[4]]);
  expect(reviewCounts(rows)).toMatchObject({files:1,receipts:1,counts:{Submitted:2,Open:1,Returned:1,Accepted:1}});
  expect(filterRequests([{...rows[0],auditClosed:true}],"Needs my review")).toEqual([]);
});

it("stops at filtered boundaries and advances to another pending review after a decision", () => {
  const list = filterRequests(rows,"All","log");
  expect(adjacent(list,0,-1)).toBeUndefined();
  expect(adjacent(list,1,1)).toBeUndefined();
  expect(adjacent(list,0,1)).toBe(rows[3]);
  expect(adjacent(list,1,-1)).toBe(rows[2]);
  expect(nextReview(rows,0)).toBe(rows[2]);
  expect(nextReview(rows,2)).toBe(rows[0]);
  expect(nextReview(list,0)).toBeUndefined();
});

it("leaves typing, selection and modified shortcuts alone", () => {
  const key = {key:"ArrowRight"};
  expect(navigationKey(key)).toBe(1);
  expect(navigationKey({key:"ArrowLeft"})).toBe(-1);
  for (const field of ["input","textarea","select","[contenteditable]"])
    expect(navigationKey({...key,target:{closest:selector=>selector.split(", ").includes(field)}})).toBeUndefined();
  for (const extra of [{target:{isContentEditable:true}},{shiftKey:true},{metaKey:true},{ctrlKey:true},{altKey:true},{isComposing:true},{defaultPrevented:true}])
    expect(navigationKey({...key,...extra})).toBeUndefined();
});

it("exports only assigned summary fields and escapes spreadsheet input", () => {
  const csv = pbcCsv(audit,rows);
  expect(csv).toContain('"Quarter, ""A"""');
  expect(csv).toContain("Sealed evidence file");
  expect(csv).toContain("Mapping receipt");
  expect(csv).not.toMatch(/Private|Other engagement/);
  expect(pbcSummary(audit,rows)).toHaveLength(4);
  expect(pbcSummary({id:""},[{Audit:""}])).toEqual([]);
  for (const prefix of ["=","+","-","@","\t","\r","\n","  ="," \t","\u200b=","\uff1d","\uff0b","\u0000@"]) {
    const payload = prefix+"x";
    expect(csvCell(payload)).toMatch(/^"?'/);
    expect(pbcCsv(audit,[{...rows[0],title:payload}])).toContain(","+csvCell(payload)+",Submitted,");
  }
  expect(csvCell('a,"b"\r\nc')).toBe('"a,""b""\nc"');
});

it("limits control context and request fields to the assigned audit", () => {
  const user = {role:"auditor",invite:"link",email:"review@example.invalid",audit:"one"};
  const assignment = {"Auditor email":user.email};
  expect(assignedAudit(user,{...assignment,id:"two"})).toBe(false);
  expect(assignedAudit(user,{...assignment,id:"one"})).toBe(true);
  const context = auditorContext({Control:"c",Scope:"Payroll"},[{id:"c",title:"Approval",Owner:"Private"}],
    [{Control:"c",Requirement:"req",Rationale:"Private"},{Control:"d",Requirement:"Other"}],
    [{id:"req",title:"Authorization"},{controls:["c"],title:"Review",notes:"Private"},{controls:["d"],title:"Other"}]);
  expect(context).toEqual({scope:"Payroll",control:"Approval",requirements:["Authorization","Review"]});
  const visible = visibleRows(user,"auditor",rows.map(row=>({...row,...assignment,objectId:"secret",staffNote:"secret",
    comments:[{message:"Shared",staffNote:"secret"},{message:"secret",internalOnly:true},{message:"secret",visibility:"staff"}]})));
  expect(visible.map(r=>r.id)).toEqual(["a","b","c","d"]);
  expect(JSON.stringify(visible)).not.toMatch(/secret|Private note/);
  expect(visible[0].comments).toEqual([expect.objectContaining({message:"Shared"})]);
  for (const kind of ["controls","audits","evidence-vault","audit-samples"]) {
    expect(can("auditor","read",kind)).toBe(false);
    expect(can("auditor","write",kind)).toBe(false);
  }
  expect(can("auditor","write","auditor")).toBe(false);
  expect(can("auditor","admin")).toBe(false);
});

it("renders only external actions and withholds acceptance for receipts and ineligible files", () => {
  const render = props => renderToStaticMarkup(createElement(AuditorShell,{audit,rows,onReview:vi.fn(),onCreate:vi.fn(),onRespond:vi.fn(),...props}));
  const html = render({});
  expect(html).toContain("Accept evidence");
  expect(html).toContain('aria-pressed="true"');
  expect(html).toContain("Preview as text");
  expect(html).toContain("Return with reason");
  expect(html).toContain("1 of 2");
  expect(html).not.toMatch(/Other engagement|New request|Link evidence|Upload evidence|Send response|Unlock|Settings|Edit|Delete/);
  expect(render({rows:[rows[2]]})).not.toContain("Accept evidence");
  expect(render({rows:[{...rows[0],canAccept:false}]})).not.toContain("Accept evidence");
  expect(render({audit:{...audit,closed:true}})).not.toMatch(/Add comment|Return with reason|Accept evidence/);
});

it("prints the entire selected period as escaped text without replies or discussion", () => {
  const period = {...audit,"Period start":"2025-01-01","Period end":"2025-03-31"};
  const mixed = [{...rows[0],title:"<script>alert(1)</script>",comments:[{message:"<img src=x>",at:"2025-01-01"}]}, ...rows.slice(1)];
  const html = renderToStaticMarkup(createElement(AuditorShell,{audit:period,rows:mixed,onReview:vi.fn()}));
  expect(html).toContain("&lt;img src=x&gt;");
  expect(html).not.toMatch(/<script>|<img |Other engagement/);
  const print = html.split('class="hidden print:block"')[1];
  expect(print).toContain("&lt;script&gt;");
  expect(print).toContain("Change");
  expect(print).toContain("Access log");
  expect(print).not.toMatch(/Private|img src|Earlier response|Draft/);
  expect(pbcCsv(period,mixed)).toContain(",2025-01-01,2025-03-31,");
});

it("does not count missing receipts or reopen legacy approvals", () => {
  expect(reviewCounts([{...rows[2],file:false},{...rows[0],Status:"Approved"}])).toMatchObject({
    files:1, receipts:0, counts:{Accepted:1,Submitted:1,"Needs my review":1},
  });
});
