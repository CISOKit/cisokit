import {it,expect,vi} from "vitest";
import {readFileSync} from "node:fs";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {policyStore,validateWindow} from "./policy-exceptions.mjs";
import {policyFields} from "./policy-fields.mjs";
import {recordReceipts} from "./collectors-receipts.mjs";
import {record} from "./collectors.mjs";
import {singleton} from "./model.mjs";
import {auditCsv,timing} from "../src/selfhost/uplift/policies/exception-model.ts";
import {ExceptionRegister} from "../src/selfhost/uplift/policies/PolicyExceptions.tsx";

const day = 86400000;
const now = Date.parse("2026-12-28T00:00:00Z");
const row = {id:"e",policy_key:"inventory",subject:"program",starts_at:new Date(now).toISOString(),
  expires_at:new Date(now+day).toISOString(),status:"active",owner:"Owner",approver:"Admin",renewals:0};

it("requires a real future expiry after the start with a bounded term and extension",async () => {
  for (const end of [NaN,now,now-1,now+366*day]) expect(validateWindow(now,end,now)).toBeTruthy();
  expect(validateWindow(now+day,now+day,now)).toBeTruthy();
  expect(validateWindow(now,now+day,now,now+day)).toBeTruthy();
  expect(validateWindow(now,now+365*day,now)).toBeUndefined();
  const db = policyStore(fn => fn({query:async () => ({rows:[{now:new Date(now)}]})}),"tenant");
  for (const expires_at of [undefined,null,"","2027-02-30T12:00:00Z"])
    expect(await db.change("grant",{owner:"Owner",rationale:"Test",compensating_controls:"Review",expires_at},"Admin",row))
      .toMatchObject({message:expect.stringMatching(/expiry/)});
});

it("shows live countdowns, pending starts, inclusive expiry and read-only history",() => {
  expect(timing(row,now-1).status).toBe("Pending");
  expect(timing(row,now)).toMatchObject({soon:true,badge:"Active · 1d left"});
  expect(timing(row,now+day).status).toBe("Expired");
  const render = (admin,status) => renderToStaticMarkup(createElement(ExceptionRegister,{
    admin,now,data:{targets:[],exceptions:[{...row,status}]},onEdit:vi.fn(),
  }));
  expect(render(true,"active")).toContain(">Revoke<");
  expect(render(true,"expired")).toContain(">Renew<");
  expect(render(true,"revoked")).not.toContain(">Renew<");
  expect(render(false,"active")).not.toMatch(/<button/);
  for (const file of ["PolicyExceptions.tsx","PolicyAudit.tsx","exception-model.ts"]) {
    const source = readFileSync("src/selfhost/uplift/policies/"+file,"utf8");
    expect(source).not.toContain("dangerously"+"SetInnerHTML");
    expect(source).not.toMatch(/[\u2013\u2014]|\b(?:seamless|effortless|revolutionary|supercharge)\b/i);
  }
});

it("quotes cells and neutralizes formulas after whitespace",() => {
  for (const prefix of ["=","+","-","@"," \t=","\r","\n"]) {
    const csv = auditCsv([{reason:prefix+'x,"y"'}]);
    expect(csv).toContain('"\''+prefix+'x,""y"""');
  }
});

it("preserves encrypted history across key versions and binds fields to their exception",() => {
  const key = Buffer.alloc(32,1);
  const keys = new Map([[1,key],[2,Buffer.alloc(32,2)]]);
  const first = policyFields("tenant",{version:1,key,keys});
  const next = policyFields("tenant",{version:2,key:keys.get(2),keys});
  const sealed = first.encode("one","rationale","Review weekly");
  expect(sealed).not.toContain("Review weekly");
  expect(next.exception({id:"one",rationale:sealed}).rationale).toBe("Review weekly");
  expect(() => next.exception({id:"two",rationale:sealed})).toThrow();
});

it("uses only the audited exception for receipts even with a conflicting historical approval",async () => {
  const db = {list:async k => k === "exceptions" ? [{State:"Approved",Control:"b",Expires:"2027-01-01"}] : [],put:vi.fn()};
  const result = {id:"review",collector:"github",label:"Review",result:"Failed",detail:"One failure"};
  await recordReceipts(db,[result],["a","b"].map(id => ({id,check:"review"})),now,new Map(),[
    {policy_key:"review",control_id:"a",decision:"excepted"},{policy_key:"review",control_id:"b",decision:"fail"},
  ]);
  expect(db.put.mock.calls[0][1].receipts.map(r => r.assertion.result)).toEqual(["Exception","Fail"]);
});

it("requires the audit write, preserves measured failure and resumes drift after expiry",async () => {
  const result = {id:"inventory",collector:"program",result:"Failed",label:"Inventory",detail:"Missing owner"};
  const rows = {controls:[{check:"inventory",id:"c"}],snapshot:[{id:singleton,checks:{inventory:{result:"Passed"}}}]};
  const db = {list:async k => rows[k] ?? [],put:vi.fn(),policies:{evaluate:vi.fn()}};
  db.policies.evaluate.mockRejectedValueOnce(Error("audit unavailable"));
  await expect(record(db,[result],now,"System")).rejects.toThrow("audit unavailable");
  expect(db.put).not.toHaveBeenCalled();
  const decision = {policy_key:"inventory",control_id:"c",decision:"excepted"};
  db.policies.evaluate.mockResolvedValueOnce([decision]).mockResolvedValueOnce([{...decision,decision:"fail"}]);
  const first = await record(db,[result],now);
  expect(first.drift).toBe(0);
  expect(first.state.inventory.result).toBe("Failed");
  rows.snapshot[0].checks = first.state;
  expect((await record(db,[result],now+day)).drift).toBe(1);
});
