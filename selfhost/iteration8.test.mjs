import { it, expect } from "vitest";
import { auditPopulation } from "./audit-period.mjs";
import { needsTreatmentAction } from "./risk-register.mjs";

const audit = {Control:"access", "Period end":"2026-12-20"};
const file = {id:"one", Control:"other", object:"new", uploadedAt:"2026-12-21T00:00:00Z"};
const links = [{Control:"access", Evidence:"one"}];

it("distinguishes unmapped, metadata-only and late evidence without substituting a file", () => {
  expect(auditPopulation(audit,[file],[],[])).toMatchObject({code:"mapping",files:[]});
  expect(auditPopulation(audit,[{id:"one"}],links,[])).toMatchObject({code:"upload",files:[]});
  expect(auditPopulation(audit,[file],links,[])).toMatchObject({code:"period",files:[]});
});

it("samples a directly linked or mapped file once and pins the last eligible upload", () => {
  const previous = {...file, object:"old", uploadedAt:"2026-12-20T23:59:59.999Z"};
  const history = [{kind:"evidence-vault", previous}];
  expect(auditPopulation(audit,[file],links,history)).toMatchObject({eligible:1, files:[{object:"old"}]});
  const direct = {...file,Control:"access"};
  expect(auditPopulation({Control:"access"},[direct],links,history)).toEqual({eligible:1, files:[direct]});
});

it("opens a POAM item once per mitigation plan, including a switch back from acceptance", () => {
  const risk = {Response:"Mitigate",Treatment:"Limit access"};
  const accepted = {...risk,Response:"Accept"};
  expect(needsTreatmentAction(risk)).toBe(true);
  expect(needsTreatmentAction({...risk,Impact:"High"},risk)).toBe(false);
  expect(needsTreatmentAction({...risk,Treatment:"Review access"},risk)).toBe(true);
  expect(needsTreatmentAction(accepted,risk)).toBe(false);
  expect(needsTreatmentAction(risk,accepted)).toBe(true);
});

import { redact } from "./crypto.mjs";
it("redacts callback addresses and short recovery codes in nested metadata", () => {
  expect(redact({detail:{callbackUrl:"short",recovery_code:"short",count:2}}))
    .toEqual({detail:{callbackUrl:"[redacted]",recovery_code:"[redacted]",count:2}});
});

import {explainPopulation,reasonCodes} from "./audit-period.mjs";
import {recordIndex} from "./search.mjs";
import {scimGate} from "./scim-gate.mjs";
it("checks the source before token verification or rate accounting",async()=>{
  const gate=scimGate("192.0.2.0/24",{});
  expect(await gate("198.51.100.1",{sendStatus:s=>expect(s).toBe(403)},()=>{throw Error("Unexpected authentication")})).toBe(false);
});
it("explains every blocker without disclosing storage handles",()=>{
  const row = {...audit,id:"test","Period start":"2026-12-01","Auditor email":"assigned"};
  const cases = {
    "no-control":[{Control:""},[]],"no-auditor":[{"Auditor email":""},[]],
    "invalid-period":[{"Period start":""},[]],"no-evidence":[{},[]],
    "no-file":[{},[{id:file.id}]],"after-period":[{},[file]],
  };
  for (const code of Object.keys(reasonCodes)) {
    const [patch,vault]=cases[code];
    const {preview}=explainPopulation({...row,...patch},vault,links,[]);
    expect(preview).toMatchObject({code,ready:false,fix:{href:expect.stringMatching(/^\//)}});
  }
  const history=[{kind:"evidence-vault",previous:{...file,object:"old",uploadedAt:"2026-12-19"}}];
  const {files,preview}=explainPopulation(row,[file],links,history);
  expect(files[0].object).toBe("old");
  expect(preview.population).toEqual([{id:file.id,title:undefined,version:1,uploadedAt:"2026-12-19",form:"file"}]);
});
it("shows audit actions, stale uploads and overdue reviews in staff results",async()=>{
  const db={list:async()=>[],search:async()=>[
    {kind:"audits",id:"a",data:{title:"Quarterly"}},
    {kind:"vendors",id:"v",data:{title:"Quarterly","Review date":"2000-01-01"}},
    {kind:"evidence-vault",id:"e",data:{title:"Quarterly",object:"file",uploadedAt:"2000-01-01"}},
  ]};
  expect((await recordIndex(db,"quarterly")).map(r=>r.status)).toEqual(["Not ready to sample","Review overdue","Stale evidence"]);
  for (const query of ["sample","audit pack"]) expect(await recordIndex(db,query)).toMatchObject([{href:"/audits#a"}]);
});
