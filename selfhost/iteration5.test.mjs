import { it, expect, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { log, open, seal } from "./crypto.mjs";
import { scimGate } from "./scim-gate.mjs";
import { client } from "./scim-fixture.mjs";

it("decrypt with a mismatched version fails", () => {
  const key = randomBytes(32);
  const box = seal(key, ["a","controls","b",1], "test");
  expect(() => open(key, ["a","controls","b",2], box)).toThrow();
});
it("redacts directory payloads and assertions even in free text", () => {
  const sink = vi.fn();
  log("denied", sink, {scim:{id:"private"}, message:"<saml:Assertion>", info:"staff@"+"example.test", detail:"id="+ "a".repeat(80)});
  expect(sink.mock.calls[0][0]).not.toMatch(/@|<saml|a{64}|private/);
});
it("limits provisioning and refuses unknown networks", async () => {
  const db = {put:vi.fn()}, res = {sendStatus:vi.fn()};
  const counts = new Map();
  db.reserveScim = ip => counts.set(ip, (counts.get(ip) || 0) + 1).get(ip);
  expect(await scimGate(undefined,db)("192.0.2.1",res)).toBe(false);
  expect(() => scimGate("0.0.0.0/0",db)).toThrow();
  const admit = scimGate("192.0.2.0/24",db);
  expect(await admit("198.51.100.1",res)).toBe(false);
  expect(res.sendStatus).toHaveBeenCalledWith(403);
  for (let i=0;i<60;i++) expect(await admit("192.0.2.1",res)).toBe(true);
  expect(await admit("192.0.2.1",res)).toBe(false);
  expect(res.sendStatus).toHaveBeenCalledWith(429);
  expect(db.put).toHaveBeenCalledTimes(1);
  const replica = scimGate("192.0.2.0/24",db);
  expect(await replica("192.0.2.1",res)).toBe(false);
  expect(await replica("192.0.2.2",res)).toBe(true);
  counts.clear();
  expect(await admit("192.0.2.1",res)).toBe(true);
});
it("purges directory sessions on deactivation", async () => {
  const {db,call} = client("okta");
  const userName = "staff@"+"example.test";
  const user = await call("POST","Users",{userName,active:true});
  await call("DELETE","Users/"+user.body.id);
  expect(db.purgeSessions).toHaveBeenCalledWith(userName);
});

import { coverage } from "./coverage.mjs";
import { reminders } from "./monitor.mjs";
import { versionsFor, atPeriodEnd, validPeriod } from "./audit-period.mjs";
const file={id:"file",object:"new",uploadedAt:"2026-12-02"};
const history=[{kind:"evidence-vault",previous:{id:"file",object:"old",updated:"2026-12-01"}}];
it("re-upload creates version 2 and keeps version 1",()=>{
  expect(versionsFor(file,history).map(v=>[v.Version,v.Object])).toEqual([[1,"old"],[2,"new"]]);
});
it("pack uses version in force at period end",()=>{
  expect(atPeriodEnd(file,history,"2026-12-01").object).toBe("old");
  expect(atPeriodEnd(file,history,"2026-11-30").object).toBeUndefined();
  expect(validPeriod({"Period start":"2026-02-30","Period end":"2026-03-01"})).toBe(false);
});
it("approved exception yields Partial, expired yields Missing",()=>{
  const state=now=>coverage({controls:[{id:"a","Test result":"Failed"}],requirements:["r"],
    crosswalk:[{Control:"a",Requirement:"r"}],exceptions:[{Control:"a",State:"Approved",Expires:"2026-12-01"}],now:Date.parse(now)}).rows[0].status;
  expect(state("2026-12-01")).toBe("Partial");
  expect(state("2026-12-02")).toBe("Gap");
});
it("overdue tier review raises one action",()=>{
  const vendors=[{id:"1",Tier:"Critical",reviewedAt:"2026-01-01"}];
  const check=actions=>reminders(vendors,[],[],actions,Date.parse("2026-07-01"));
  expect(check([])).toHaveLength(1);
  expect(check(check([]))).toHaveLength(0);
});
it("acknowledgement count resets on new approval",()=>{
  const check=version=>reminders([],[{id:"p",version,"Review state":"Approved",updated:"2026-01-01"}],
    [{policy:"p",version:1,actor:"reviewer"}],[],Date.parse("2026-02-01"),[{Email:"reviewer"}]);
  expect(check(1)).toHaveLength(0);
  expect(check(2)).toHaveLength(1);
});

import { checks } from "./collectors.mjs";
it("keeps every platform diagnostic out of requirement totals",()=>{
  for (const check of checks.filter(c=>c.collector==="instance")) {
    const measure=result=>coverage({controls:[{id:"c",check:check.id,"Test result":result}],
      evidence:[{id:"e",Control:"c",object:"file",uploadedAt:new Date().toISOString()}],
      requirements:["r"],crosswalk:[{Control:"c",Requirement:"r"}]}).totals;
    expect(measure("Passed")).toEqual(measure("Failed"));
    expect(measure("Passed").Covered).toBe(0);
  }
});
