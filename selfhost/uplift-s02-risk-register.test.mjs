/**
 * Enterprise Risk Register: lifecycle rules, export, timeline and the real
 * Express routes. Persistence, identity and storage are synthetic fixtures.
 */
import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { seal, open } from "./crypto.mjs";
import { testAddress } from "./test-address.mjs";
import { sections, choices, optionalChoices, levels } from "./model.mjs";
import {
  acceptanceStatus, carryLifecycle, closureBlockers, completionBlockers, lifecycleStatus, nextReviewDate, remediationDeadline,
  reviewState, riskAssessment, stampActionLifecycle, validateRisk, verificationState,
} from "./risk-register.mjs";
import { csvCell, csvDocument, exportRows, riskTimeline, EXPORT_COLUMNS } from "./uplift/risk-register/routes.mjs";
import {
  formProblem, parentOptions, remediationQueue, riskStatusLabel, residualOf, queueCounts,
} from "../src/selfhost/uplift/risk-register/register.ts";

const base = {title:"Synthetic outage", Owner:"Platform", Likelihood:"High", Impact:"Medium"};

describe("model", () => {
  it("adds enterprise fields after the existing keys without renaming any", () => {
    expect(sections.risks.slice(0,10)).toEqual(["Risk register","Owner","Treatment","Response","Likelihood","Impact",
      "Residual likelihood","Residual impact","Review date","Mitigating controls"]);
    for (const field of ["Description","Category","Risk tier","Parent risk","Priority","Risk source","Treatment owner",
      "Remediation due date","Review frequency","Acceptance rationale","Acceptance expiry","Transferred to","Linked evidence"])
      expect(sections.risks).toContain(field);
    expect(sections.actions.slice(0,4)).toEqual(["Remediation","Owner","Due date","Status"]);
    expect(sections.actions).toContain("Verification");
    for (const field of ["Category","Risk tier","Priority","Risk source","Review frequency"]) {
      expect(choices[field].length).toBeGreaterThan(2);
      expect(optionalChoices).toContain(field);
    }
  });
});

describe("assessment", () => {
  it("leaves a missing or unknown residual dimension unassessed instead of using a middle value", () => {
    for (const residual of [{}, {"Residual likelihood":"Low"}, {"Residual impact":"High"}, {"Residual likelihood":"Somewhat","Residual impact":"Low"}]) {
      const a = riskAssessment({...base, ...residual});
      expect(a).toMatchObject({inherentScore:12, inherentLevel:"High", residualScore:null, residualLevel:null, residualAssessed:false});
      expect(residualOf({...base, ...residual})).toBeNull();
    }
    expect(riskAssessment({...base, Likelihood:"Unknown"}).inherentScore).toBeNull();
    expect(riskAssessment({...base,"Residual likelihood":"Low","Residual impact":"Low"})).toMatchObject({residualScore:4, residualLevel:"Low"});
  });

  it("uses the dedicated acceptance fields and falls back to Treatment and the review date for older records", () => {
    const accept = {...base, Response:"Accept", "Acceptance rationale":"Compensating monitoring", "Acceptance expiry":"2027-01-31", "Review date":"2026-06-01"};
    expect(acceptanceStatus(accept, "2026-12-31")).toBe("Pending");
    expect(acceptanceStatus({...accept, acceptedBy:"Approver"}, "2027-01-31")).toBe("Approved");
    expect(acceptanceStatus({...accept, acceptedBy:"Approver"}, "2027-02-01")).toBe("Expired");
    expect(acceptanceStatus({...accept, "Acceptance rationale":"", Treatment:""})).toBe("Incomplete");
    expect(acceptanceStatus({...base, Response:"Accept", Treatment:"Legacy", "Review date":"2099-01-01"})).toBe("Pending");
  });

  it("derives one lifecycle state from recorded decisions", () => {
    const id = "r1";
    expect(lifecycleStatus({id, ...base})).toBe("Identified");
    expect(lifecycleStatus({id, ...base, Response:"Mitigate"}, [])).toBe("In treatment");
    expect(lifecycleStatus({id, ...base, Response:"Mitigate"}, [{risk:id, Status:"Open"}])).toBe("In treatment");
    expect(lifecycleStatus({id, ...base, Response:"Mitigate"}, [{risk:id, Status:"Done"}, {risk:"other", Status:"Open"}])).toBe("Treatment complete");
    expect(lifecycleStatus({id, ...base, Response:"Transfer"})).toBe("Transfer in progress");
    expect(lifecycleStatus({id, ...base, Response:"Transfer", completedAt:"2026-01-01"})).toBe("Transferred");
    expect(lifecycleStatus({id, ...base, Response:"Avoid", completedAt:"2026-01-01"})).toBe("Avoided");
    expect(lifecycleStatus({id, ...base, Response:"Avoid", closedAt:"2026-01-02"})).toBe("Closed");
  });

  it("schedules recurring reviews and clamps to the end of shorter months", () => {
    expect(nextReviewDate("2026-01-31","Monthly")).toBe("2026-02-28");
    expect(nextReviewDate("2026-11-30","Quarterly")).toBe("2027-02-28");
    expect(nextReviewDate("2028-08-31","Semiannual")).toBe("2029-02-28");
    expect(nextReviewDate("2026-02-29","Annual")).toBeNull();
    expect(nextReviewDate("2026-05-10","Weekly")).toBeNull();
    expect(reviewState({"Review date":"2026-05-01"},"2026-05-02")).toBe("Overdue");
    expect(reviewState({"Review date":"2026-05-20"},"2026-05-02")).toBe("Due soon");
    expect(reviewState({"Review date":"2026-09-20"},"2026-05-02")).toBe("Scheduled");
    expect(reviewState({},"2026-05-02")).toBe("Not scheduled");
    expect(reviewState({closedAt:"x","Review date":"2000-01-01"})).toBeNull();
  });

  it("keeps the remediation deadline independent of the review date", () => {
    expect(remediationDeadline({"Review date":"2027-01-01","Remediation due date":"2026-03-01"})).toBe("2026-03-01");
    expect(remediationDeadline({"Review date":"2027-01-01"})).toBe("2027-01-01");
  });
});

describe("validation and carry", () => {
  const risks = [
    {id:"top", title:"Business", "Risk tier":"Business risk"},
    {id:"theme", title:"Theme", "Risk tier":"Theme", "Parent risk":"top"},
    {id:"finding", title:"Finding", "Risk tier":"Finding", "Parent risk":"theme"},
  ];
  it("rejects self parents, loops, unknown parents and parents on the same or a narrower tier", () => {
    expect(validateRisk({"Parent risk":"top","Risk tier":"Theme"},{id:"new",risks})).toBeNull();
    expect(validateRisk({"Parent risk":"top"},{id:"top",risks}).code).toBe("invalid-parent");
    expect(validateRisk({"Parent risk":"finding"},{id:"top",risks}).message).toMatch(/loop/);
    expect(validateRisk({"Parent risk":randomUUID()},{risks}).code).toBe("invalid-parent");
    expect(validateRisk({"Parent risk":"theme","Risk tier":"Theme"},{id:"x",risks}).message).toMatch(/broader tier/);
    expect(validateRisk({"Remediation due date":"2026-02-30"},{risks}).code).toBe("invalid-date");
  });
  it("normalizes linked evidence and rejects archived or replaced files", () => {
    const evidence = [{id:"a"},{id:"b"},{id:"old",supersededBy:"b"},{id:"gone",archivedAt:"2026-01-01"}];
    const data = {"Linked evidence":" a , b, a"};
    expect(validateRisk(data,{evidence})).toBeNull();
    expect(data["Linked evidence"]).toBe("a, b");
    for (const id of ["old","gone","missing"]) expect(validateRisk({"Linked evidence":id},{evidence}).code).toBe("invalid-evidence");
  });
  it("carries reviews always and completion only while the decision is unchanged", () => {
    const previous = {Response:"Transfer","Transferred to":"Insurer",reviews:[{note:"ok"}],completedAt:"t",completedBy:"p",completionNote:"n"};
    expect(carryLifecycle({Response:"Transfer","Transferred to":"Insurer"},previous)).toMatchObject({reviews:[{note:"ok"}],completedAt:"t"});
    const changed = carryLifecycle({Response:"Transfer","Transferred to":"Other carrier"},previous);
    expect(changed.reviews).toHaveLength(1);
    expect(changed.completedAt).toBeUndefined();
  });
  it("stamps closure on generic action edits and clears it on reopening", () => {
    const closed = stampActionLifecycle({Status:"Done"},{Status:"Open",createdBy:"a"},"closer","2026-01-01T00:00:00Z");
    expect(closed).toMatchObject({closedAt:"2026-01-01T00:00:00Z",closedBy:"closer",createdBy:"a"});
    expect(verificationState(closed)).toBe("Awaiting verification");
    const reopened = stampActionLifecycle({Status:"Open"},{...closed,verifiedAt:"x"},"someone");
    expect(reopened.closedAt).toBeUndefined();
    expect(reopened.verifiedAt).toBeUndefined();
  });
  it("lists every closure blocker", () => {
    const risk = {id:"r",Response:"Mitigate"};
    const blockers = closureBlockers(risk,{actions:[{risk:"r",Status:"Open"},{risk:"r",Status:"Done"}],risks:[{id:"c","Parent risk":"r"}]});
    expect(blockers).toHaveLength(4);
    expect(closureBlockers({id:"r",Response:"Transfer"})).toEqual(["Record completion of the transfer first."]);
    expect(closureBlockers({id:"r",Response:"Accept"})).toEqual([]);
    expect(completionBlockers({Response:"Transfer",Treatment:"Cover"})[0]).toMatch(/transferred to/);
    expect(completionBlockers({Response:"Mitigate"})[0]).toMatch(/Only a transfer/);
    expect(completionBlockers({Response:"Avoid",Treatment:"Retire the service"})).toEqual([]);
  });
});

describe("export and timeline", () => {
  it("neutralizes spreadsheet formulas and exports unassessed residuals as text", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("\"'=HYPERLINK(1)\"");
    expect(csvCell(" @SUM")).toBe("\"' @SUM\"");
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    const control = {id:"c1",title:"MFA"};
    const risks = [{id:"r1",...base,title:"-Leading dash","Mitigating controls":"c1, gone",Response:"Mitigate"}];
    const rows = exportRows(risks,{actions:[{risk:"r1",Status:"Open","Due date":"2000-01-01"}],controls:[control]},"2026-06-01");
    expect(rows[0]).toEqual(EXPORT_COLUMNS);
    const row = Object.fromEntries(EXPORT_COLUMNS.map((c,i)=>[c,rows[1][i]]));
    expect(row).toMatchObject({"Inherent score":12,"Residual score":"Unassessed","Residual level":"Unassessed",
      "Mitigating controls":"MFA; Missing record","Open actions":1,"Overdue actions":1,Lifecycle:"In treatment"});
    const doc = csvDocument(rows);
    expect(doc.startsWith("﻿")).toBe(true);
    expect(doc).toContain("\"'-Leading dash\"");
  });
  it("pairs each update event with its snapshot and skips events without one", () => {
    const at = i => new Date(Date.UTC(2026,0,1,0,0,i));
    const v1 = {id:"r",title:"One",Owner:"A"}, v2 = {id:"r",title:"Two",Owner:"A"}, v3 = {id:"r",title:"Two",Owner:"B",closedAt:"x"};
    const events = [
      {kind:"risks",record:"r",action:"create",actor:"a",updated:at(1)},
      {kind:"risks",record:"r",action:"update",actor:"a",updated:at(2)},
      {kind:"risks",record:"r",action:"remediation-added",actor:"a",detail:"Patch",updated:at(3)},
      {kind:"risks",record:"r",action:"close",actor:"b",note:"Done",updated:at(4)},
      {kind:"risks",record:"other",action:"update",updated:at(5)},
    ];
    const history = [{kind:"risks",previous:v1,updated:at(2)},{kind:"risks",previous:v2,updated:at(4)}];
    const timeline = riskTimeline("r",{current:v3,events,history});
    expect(timeline.map(e=>e.action)).toEqual(["close","remediation-added","update","create"]);
    expect(timeline[0]).toMatchObject({note:"Done",changes:[{field:"Owner",from:"A",to:"B"}]});
    expect(timeline[1]).toMatchObject({detail:"Patch",changes:[]});
    expect(timeline[2].changes).toEqual([{field:"title",from:"One",to:"Two"}]);
  });
});

describe("browser helpers", () => {
  it("checks the form like the API", () => {
    const form = {title:"T",Likelihood:"High",Impact:"Low"};
    expect(formProblem(form)).toBeNull();
    expect(formProblem({...form,"Residual likelihood":"Low"})).toMatch(/both residual/);
    expect(formProblem({...form,Response:"Mitigate"})).toMatch(/mitigation plan/);
    expect(formProblem({...form,Response:"Transfer",Treatment:"Cover"})).toMatch(/transferred to/);
    expect(formProblem({...form,Response:"Accept"})).toMatch(/Acceptance rationale/);
    expect(formProblem({...form,"Acceptance expiry":"2026-13-01"})).toMatch(/valid date/);
  });
  it("offers only parents that keep the hierarchy valid", () => {
    const risks = [{id:"a","Risk tier":"Business risk"},{id:"b","Risk tier":"Theme","Parent risk":"a"},{id:"c","Parent risk":"b"},{id:"d",closedAt:"x"}];
    expect(parentOptions({id:"a"},"",risks).map(r=>r.id)).toEqual([]);
    expect(parentOptions({id:"b"},"Theme",risks).map(r=>r.id)).toEqual(["a"]);
    expect(parentOptions({},"Finding",risks).map(r=>r.id)).toEqual(["a","b","c"]);
  });
  it("orders the remediation queue overdue first and keeps the earlier status labels", () => {
    const actions = [{id:"v",title:"V",Status:"Done",verifiedAt:"x"},{id:"o",title:"O",Status:"Open","Due date":"2000-01-01",risk:"r"},
      {id:"w",title:"W",Status:"Done",access:"a"},{id:"n",title:"N",Status:"Open"}];
    const queue = remediationQueue(actions,[{id:"r",title:"Risk"}],"2026-01-01");
    expect(queue.map(r=>[r.id,r.state,r.source])).toEqual([["o","Overdue","Risk treatment"],["w","Awaiting verification","Access review"],
      ["n","Open","Manual"],["v","Verified","Manual"]]);
    expect(queue[0].risk?.title).toBe("Risk");
    expect(queueCounts(queue)).toEqual({open:2,overdue:1,awaiting:1,verified:1});
    expect(riskStatusLabel({acceptance:"Pending"},"2026-01-01")).toBe("Pending");
    expect(riskStatusLabel({"Review date":"2025-01-01",Response:"Mitigate"},"2026-01-01")).toBe("Review overdue");
    expect(riskStatusLabel({Response:"Mitigate"},"2026-01-01")).toBe("Mitigate");
    expect(riskStatusLabel({},"2026-01-01")).toBe("Open");
    expect(riskStatusLabel({closedAt:"x",acceptance:"Approved"})).toBe("Closed");
    expect(riskStatusLabel({Response:"Avoid",lifecycle:"Avoided"},"2026-01-01")).toBe("Avoided");
  });
});

// Real Express routes on loopback. Persistence, storage and collectors are fixtures.
const tenant=randomUUID(), key=randomBytes(32), objects=new Map(), rows=new Map(), sessions=new Map();
const bucket=kind=>rows.get(kind) ?? rows.set(kind,new Map()).get(kind);
const db={
  reserveLogin:async()=>true,
  resetLogin:async()=>{},
  list:async kind=>[...bucket(kind).values()],
  lockRecord:async (kind,id)=>bucket(kind).get(id) ?? null,
  put:async (kind,data,id=randomUUID())=>{ bucket(kind).set(id,{...data,id,updated:new Date()}); return id; },
  removeRecord:async (kind,id)=>bucket(kind).delete(id),
  transaction:async work=>work(db),
  withCollectionLock:async work=>work(db),
  remember:async (kind,id,value)=>sessions.set(kind+id,value),
  recall:async (kind,id,consume)=>{
    const value=sessions.get(kind+id);
    if (consume) sessions.delete(kind+id);
    return value && {...value};
  },
};
vi.mock("./db.mjs",()=>({
  tenant,secret:()=>randomUUID(),
  initialize:async()=>({version:1,key,keys:new Map([[1,key]])}),repository:()=>db,
  tx:async work=>work({query:async (sql,args)=>({rows:[await db.lockRecord(...args)]})}),
}));
vi.mock("./runtime.mjs",()=>({collectorContext:()=>({})}));
vi.mock("./monitor.mjs",()=>({collect:async()=>{}}));
vi.mock("./storage.mjs",()=>({
  check:async()=>{},inspect:async()=>null,
  upload:async (ring,id,bytes)=>objects.set(id,seal(key,[tenant,"objects",id,1],bytes)),
  download:async (ring,id)=>open(key,[tenant,"objects",id,1],objects.get(id)),
}));
// Directory roles come from the synthetic address local part.
vi.mock("./auth.mjs",async original=>({...await original(), roleFor:async (env,store,email)=>email.split("@")[0]}));

let server, app, apiBase, origin;
const roles=["operator","admin","editor","viewer","auditor"];
const sid=Object.fromEntries(roles.map(r=>[r,randomUUID()]));
beforeAll(async()=>{
  server=createServer((req,res)=>app(req,res)).listen(0,"127.0.0.1");
  await once(server,"listening");
  origin="http://127.0.0.1:"+server.address().port;
  apiBase=origin+"/api/";
  vi.stubEnv("PUBLIC_ORIGIN",origin);
  vi.stubEnv("SAMPLE_WORKSPACE","off");
  vi.stubEnv("TRUST_CRM_URL","");
  vi.stubEnv("SSO_PROVIDER","local");
  vi.stubEnv("ADMIN_HASH",["s1",randomBytes(16).toString("hex"),randomBytes(32).toString("hex")].join(":"));
});
beforeEach(async()=>{
  const {createApi}=await import("./api.mjs");
  app=await createApi();
  rows.clear(); objects.clear(); sessions.clear();
  await db.remember("session",sid.operator,{local:true});
  for (const role of ["admin","editor","viewer","auditor"]) await db.remember("session",sid[role],{email:testAddress(role)});
});
afterAll(async()=>{
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve=>server.close(resolve));
});
async function call(path,{body,as="operator",status=200}={}) {
  const response=await fetch(apiBase+path,{method:body===undefined?"GET":"POST",
    headers:{origin,cookie:"sid="+sid[as],"content-type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
  expect(response.status,path).toBe(status);
  const type=response.headers.get("content-type")||"";
  return type.includes("json") ? response.json() : type.includes("csv") ? response.text() : null;
}
const risk=async id=>(await call("data/risks")).find(r=>r.id===id);
const saveRisk=async (body,as="operator")=>(await call("data/risks",{body,as})).id;

describe("risk register routes", () => {
  it("names a role check on every route and mounts after the session gate", () => {
    const api=readFileSync(new URL("./api.mjs",import.meta.url),"utf8").replace(/\r/g,"");
    const gate=api.indexOf("app.use((req, res, next) => (req.user ? next() : res.sendStatus(401)))");
    expect(api.indexOf("mountRiskRegister(app")).toBeGreaterThan(gate);
    const source=readFileSync(new URL("./uplift/risk-register/routes.mjs",import.meta.url),"utf8").replace(/\r/g,"");
    const found=[...source.matchAll(/app\.(get|post|put|patch|delete|all)\(\s*"([^"]+)"/g)];
    expect(found.map(m=>m[1]+" "+m[2]).sort()).toEqual(["get /api/risks/:id/timeline","get /api/risks/export.csv",
      "post /api/remediation/:id/close","post /api/remediation/:id/verify","post /api/risks/:id/actions","post /api/risks/:id/close",
      "post /api/risks/:id/complete","post /api/risks/:id/reopen","post /api/risks/:id/review"]);
    for (const m of found) expect(source.slice(m.index,m.index+120),m[2]).toMatch(/staffOnly|writer\(/);
  });

  it("saves structured fields and rejects invalid hierarchy and evidence links with a reason", async () => {
    const top=await saveRisk({...base,title:"Service continuity","Risk tier":"Business risk",Category:"Operational"});
    const evidence=await db.put("evidence-vault",{title:"Recovery report"});
    const archived=await db.put("evidence-vault",{title:"Old report",archivedAt:"2026-01-01"});
    const id=await saveRisk({...base,Description:"Primary region failure","Risk tier":"Theme","Parent risk":top,Priority:"High",
      "Risk source":"Audit finding","Linked evidence":evidence,"Review frequency":"Quarterly"});
    expect(await risk(id)).toMatchObject({Description:"Primary region failure","Parent risk":top,"Linked evidence":evidence,
      lifecycle:"Identified",residualScore:null,residualAssessed:false,reviewState:"Not scheduled"});
    expect(await call("data/risks",{body:{...base,"Parent risk":top,"Risk tier":"Business risk"},status:400})).toMatchObject({code:"invalid-parent"});
    expect(await call("data/risks",{body:{...base,id:top,"Parent risk":id},status:400})).toMatchObject({code:"invalid-parent"});
    expect(await call("data/risks",{body:{...base,"Linked evidence":archived},status:400})).toMatchObject({code:"invalid-evidence"});
    await call("data/risks",{body:{...base,Category:"Not a category"},status:400});
    await call("data/risks",{body:base,as:"viewer",status:403});
  });

  it("runs mitigation through independent remediation verification and governed closure", async () => {
    const id=await saveRisk({...base,Response:"Mitigate",Treatment:"Add a standby region","Treatment owner":"Infrastructure",
      "Review date":"2099-06-01","Remediation due date":"2098-03-01"});
    const [plan]=await call("data/actions");
    expect(plan).toMatchObject({risk:id,Owner:"Infrastructure","Due date":"2098-03-01",Status:"Open"});
    let current=await risk(id);
    expect(current).toMatchObject({lifecycle:"In treatment",remediation:{total:1,open:1}});
    const extra=(await call("risks/"+id+"/actions",{as:"editor",body:{title:"Run failover drill",Owner:"SRE","Due date":"2098-04-01",
      Verification:"Drill report attached"}})).id;
    await call("risks/"+id+"/actions",{as:"viewer",body:{title:"Nope"},status:403});
    const blocked=await call("risks/"+id+"/close",{body:{revision:current.revision,reason:"Done"},status:409});
    expect(blocked.code).toBe("closure-blocked");
    expect(blocked.blockers.join(" ")).toMatch(/2 open remediation actions.*residual assessment/);
    await call("remediation/"+plan.id+"/close",{as:"editor",body:{note:"Standby region live"}});
    await call("remediation/"+plan.id+"/close",{as:"editor",body:{note:"Again"},status:409});
    expect(await call("remediation/"+plan.id+"/verify",{as:"editor",body:{outcome:"verified",note:"Self check"},status:403}))
      .toMatchObject({code:"verifier-is-closer"});
    await call("remediation/"+plan.id+"/verify",{as:"admin",body:{outcome:"verified",note:"Reviewed failover logs"}});
    await call("remediation/"+extra+"/close",{as:"editor",body:{note:"Drill run"}});
    await call("remediation/"+extra+"/verify",{as:"admin",body:{outcome:"rejected",note:"Report missing"}});
    expect(bucket("actions").get(extra)).toMatchObject({Status:"Open",verificationLog:[{outcome:"rejected",by:testAddress("admin")}]});
    expect(bucket("actions").get(extra).closedAt).toBeUndefined();
    await call("remediation/"+extra+"/close",{as:"editor",body:{note:"Report attached"}});
    await call("remediation/"+extra+"/verify",{as:"admin",body:{outcome:"verified",note:"Report reviewed"}});
    current=await risk(id);
    expect(current.lifecycle).toBe("Treatment complete");
    expect((await call("risks/"+id+"/close",{body:{revision:current.revision,reason:"Done"},status:409})).blockers)
      .toEqual(["Record the residual assessment before closing a mitigated risk."]);
    await saveRisk({...base,id,Response:"Mitigate",Treatment:"Add a standby region","Residual likelihood":"Low","Residual impact":"Low",
      "Treatment owner":"Infrastructure","Review date":"2099-06-01","Remediation due date":"2098-03-01",expectedRevision:current.revision});
    expect(await call("data/actions")).toHaveLength(2);
    current=await risk(id);
    await call("risks/"+id+"/close",{body:{revision:"stale",reason:"Done"},status:409});
    await call("risks/"+id+"/close",{as:"viewer",body:{revision:current.revision,reason:"Done"},status:403});
    await call("risks/"+id+"/close",{as:"editor",body:{revision:current.revision,reason:"Residual risk is low and verified"}});
    current=await risk(id);
    expect(current).toMatchObject({lifecycle:"Closed",closedBy:testAddress("editor"),reviewState:null});
    expect(await call("data/risks",{body:{...base,id,expectedRevision:current.revision},status:409})).toMatchObject({code:"closed-risk"});
    await call("risks/"+id+"/actions",{body:{title:"Late"},status:409});
    await call("risks/"+id+"/reopen",{as:"editor",body:{revision:current.revision,reason:"New finding"}});
    current=await risk(id);
    expect(current.closedAt).toBeUndefined();
    expect(current.closures).toMatchObject([{reason:"Residual risk is low and verified",reopenReason:"New finding"}]);
    const timeline=await call("risks/"+id+"/timeline",{as:"viewer"});
    expect(timeline[0]).toMatchObject({action:"reopen",note:"New finding"});
    expect(timeline.find(e=>e.action==="update").changes.map(c=>c.field)).toEqual(["Residual likelihood","Residual impact"]);
    expect(timeline.map(e=>e.action)).toEqual(expect.arrayContaining(["close","remediation-verified","remediation-rejected","remediation-added","create"]));
  });

  it("records recurring reviews and resets an acceptance that expires on the review date", async () => {
    const id=await saveRisk({...base,Response:"Accept",Treatment:"Low exposure","Review date":"2099-01-01","Review frequency":"Quarterly"});
    let current=await risk(id);
    await call("risks/"+id+"/accept",{body:{revision:current.revision}});
    current=await risk(id);
    expect(current.acceptance).toBe("Approved");
    await call("risks/"+id+"/review",{as:"editor",body:{revision:current.revision,note:""},status:400});
    await call("risks/"+id+"/review",{as:"viewer",body:{revision:current.revision,note:"x"},status:403});
    await call("risks/"+id+"/review",{as:"editor",body:{revision:current.revision,note:"Still low"}});
    current=await risk(id);
    expect(current["Review date"]).toBe(nextReviewDate(new Date().toISOString().slice(0,10),"Quarterly"));
    expect(current).toMatchObject({acceptance:"Pending",lastReviewedBy:testAddress("editor"),reviews:[{note:"Still low",inherentScore:12,residualScore:null}]});
    const dedicated=await saveRisk({...base,Response:"Accept","Acceptance rationale":"Monitored","Acceptance expiry":"2099-01-01"});
    current=await risk(dedicated);
    await call("risks/"+dedicated+"/review",{body:{revision:current.revision,note:"No change"},status:400});
    await call("risks/"+dedicated+"/review",{body:{revision:current.revision,note:"No change",nextReview:"2001-01-01"},status:400});
    await call("risks/"+dedicated+"/accept",{body:{revision:current.revision}});
    current=await risk(dedicated);
    await call("risks/"+dedicated+"/review",{body:{revision:current.revision,note:"No change",nextReview:"2098-01-01"}});
    expect(await risk(dedicated)).toMatchObject({acceptance:"Approved","Review date":"2098-01-01"});
  });

  it("blocks the risk owner from approving their own acceptance", async () => {
    const id=await saveRisk({...base,Owner:testAddress("admin"),Response:"Accept",Treatment:"Exception","Review date":"2099-01-01"});
    const {revision}=await risk(id);
    await call("risks/"+id+"/accept",{as:"admin",body:{revision},status:403});
    await call("risks/"+id+"/accept",{as:"editor",body:{revision},status:403});
    await call("risks/"+id+"/accept",{body:{revision}});
    expect((await risk(id)).acceptance).toBe("Approved");
  });

  it("completes transfers and avoidance before closure and resets completion when the decision changes", async () => {
    const id=await saveRisk({...base,Response:"Transfer",Treatment:"Cyber insurance policy"});
    let current=await risk(id);
    expect(current.lifecycle).toBe("Transfer in progress");
    expect(await call("risks/"+id+"/complete",{body:{revision:current.revision,note:"Bound"},status:409})).toMatchObject({code:"completion-blocked"});
    await saveRisk({...base,id,Response:"Transfer",Treatment:"Cyber insurance policy","Transferred to":"Synthetic Insurer",expectedRevision:current.revision});
    current=await risk(id);
    await call("risks/"+id+"/complete",{as:"editor",body:{revision:current.revision,note:"Policy bound"}});
    current=await risk(id);
    expect(current).toMatchObject({lifecycle:"Transferred",completedBy:testAddress("editor"),completionNote:"Policy bound"});
    await saveRisk({...base,id,Response:"Transfer",Treatment:"Cyber insurance policy","Transferred to":"Synthetic Insurer",Description:"Edited",expectedRevision:current.revision});
    current=await risk(id);
    expect(current.lifecycle).toBe("Transferred");
    await saveRisk({...base,id,Response:"Avoid",Treatment:"Retire the legacy portal",expectedRevision:current.revision});
    current=await risk(id);
    expect(current.lifecycle).toBe("Avoidance in progress");
    await call("risks/"+id+"/close",{body:{revision:current.revision,reason:"Gone"},status:409});
    await call("risks/"+id+"/complete",{body:{revision:current.revision,note:"Portal decommissioned"}});
    current=await risk(id);
    await call("risks/"+id+"/close",{body:{revision:current.revision,reason:"Activity stopped"}});
    expect((await risk(id)).lifecycle).toBe("Closed");
  });

  it("exports the register as CSV for staff only", async () => {
    const control=(await call("data/controls",{body:{title:"Synthetic MFA control",Owner:"Team","Test result":"Not run",Status:"Open","Cadence days":"30"}})).id;
    const a=await saveRisk({...base,title:"=cmd risk","Mitigating controls":control});
    const b=await saveRisk({...base,title:"Second risk","Residual likelihood":"Low","Residual impact":"Low"});
    const csv=await call("risks/export.csv",{as:"viewer"});
    expect(csv.split("\r\n")[0]).toContain('"Residual score"');
    expect(csv).toContain("\"'=cmd risk\"");
    expect(csv).toContain('"Unassessed"');
    expect(csv).toContain('"Synthetic MFA control"');
    const one=await call("risks/export.csv?ids="+b);
    expect(one).toContain('"Second risk"');
    expect(one).not.toContain("cmd risk");
    await call("risks/export.csv",{as:"auditor",status:403});
    await call("risks/"+a+"/timeline",{as:"auditor",status:403});
    await call("risks/"+randomUUID()+"/timeline",{status:404});
  });

  it("keeps older risk writes and POAM synchronization working", async () => {
    const id=await saveRisk({...base,Response:"Mitigate",Treatment:"Patch","Review date":"2099-01-01"});
    const [action]=await call("data/actions");
    expect(action["Due date"]).toBe("2099-01-01");
    await call("data/actions",{body:{...action,Status:"Closed"}});
    expect(bucket("actions").get(action.id)).toMatchObject({Status:"Closed",closedBy:"Operator"});
    expect((await risk(id)).remediation).toMatchObject({total:1,open:0,awaitingVerification:1});
    for (const level of levels) expect(riskAssessment({Likelihood:level,Impact:level}).inherentScore).toBeGreaterThan(0);
  });
});

describe("register components", () => {
  it("render the form, lifecycle, remediation, hierarchy and evidence panels without a browser", async () => {
    const { createElement: h } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { RiskFormDialog } = await import("../src/components/risk-register/RiskFormDialog.tsx");
    const { RiskLifecycle } = await import("../src/components/risk-register/RiskLifecycle.tsx");
    const { RiskRemediation, RemediationQueue } = await import("../src/components/risk-register/RiskRemediation.tsx");
    const { RiskHierarchy, LinkedEvidence } = await import("../src/components/risk-register/RiskHierarchy.tsx");
    const parent = {id:"p",title:"Service continuity","Risk tier":"Business risk"};
    const risk = {id:"r",...base,Response:"Transfer","Transferred to":"Synthetic Insurer","Parent risk":"p","Risk tier":"Theme",
      "Linked evidence":"e",lifecycle:"Transfer in progress",reviewState:"Overdue","Review date":"2000-01-01",revision:"1",
      reviews:[{at:"2026-01-01T00:00:00Z",by:"Reviewer",note:"Checked",inherentScore:12,residualScore:null}]};
    const actions = [{id:"a",risk:"r",title:"Bind policy",Owner:"Finance",Status:"Done",closedAt:"2026-01-02",closedBy:"Finance",Verification:"Certificate"}];
    const noop = async () => {};
    const form = renderToStaticMarkup(h(RiskFormDialog,{risk,risks:[parent,risk],controls:[{id:"c",title:"MFA"}],evidence:[{id:"e",title:"Report"}],onSave:noop,onClose:()=>{}}));
    for (const name of ["title","Description","Category","Risk tier","Parent risk","Priority","Risk source","Likelihood","Impact",
      "Residual likelihood","Residual impact","Response","Treatment owner","Treatment","Transferred to","Remediation due date",
      "Review date","Review frequency","Mitigating controls","Linked evidence"])
      expect(form).toContain('name="'+name+'"');
    expect(form).toContain("Unassessed");
    expect(form).toContain("Save record");
    const lifecycle = renderToStaticMarkup(h(RiskLifecycle,{risk,writable:true,onChanged:()=>{}}));
    expect(lifecycle).toContain("Record transfer complete");
    expect(lifecycle).toContain("Review history (1)");
    expect(renderToStaticMarkup(h(RiskLifecycle,{risk:{...risk,closedAt:"2026-01-03",closedBy:"x"},writable:true}))).toContain("Reopen risk");
    expect(renderToStaticMarkup(h(RiskLifecycle,{risk,writable:false}))).not.toContain("Record review");
    const remediation = renderToStaticMarkup(h(RiskRemediation,{risk,actions,writable:true,onChanged:()=>{}}));
    expect(remediation).toContain("Awaiting verification");
    expect(remediation).toContain(">Verify<");
    const queue = renderToStaticMarkup(h(RemediationQueue,{actions,risks:[risk],writable:true,openRisk:()=>{},onChanged:()=>{}}));
    expect(queue).toContain("Remediation queue");
    expect(queue).toContain("Risk treatment");
    expect(renderToStaticMarkup(h(RiskHierarchy,{risk,risks:[parent,risk],open:()=>{}}))).toContain("Service continuity");
    expect(renderToStaticMarkup(h(LinkedEvidence,{risk,evidence:[{id:"e",title:"Report"}]}))).toContain("Report");
  });
});
