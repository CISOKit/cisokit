import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { testAddress } from "./test-address.mjs";
import { record } from "./collectors.mjs";
import { singleton } from "./model.mjs";

const records = new Map(), objects = new Map(), sessions = new Map();
const db = {
  policies: {lock:async () => {},change:vi.fn(async () => ({ok:true})),evaluate:vi.fn(async rows => rows.map(r => ({policy_key:r.policy_key, control_id:r.control_id,
    decision:r.result === "Passed" ? "pass" : "fail"})))},
  async list(kind) { return [...(records.get(kind)?.values() || [])]; },
  async lockRecord(kind,id) { return structuredClone(records.get(kind)?.get(id)); },
  async put(kind,data,id=randomUUID()) {
    if (!records.has(kind)) records.set(kind,new Map());
    records.get(kind).set(id,{...data,id,updated:new Date()});
    return id;
  },
  async removeRecord(kind,id) { records.get(kind)?.delete(id); },
  async recall(kind,id) { if (kind === "session") return sessions.get(id); },
  transaction: work => work(db),
  withCollectionLock: work => work(db),
};
vi.mock("./db.mjs", () => ({
  tenant:randomUUID(), initialize:async () => ({}), repository:() => db,
  secret:() => randomUUID(), tx:work => work({query:async (_,args)=>({rows:[await db.lockRecord(...args)]})}),
}));
vi.mock("./runtime.mjs", () => ({collectorContext:() => ({
  github:async () => [true,true], canary:async () => true,
})}));
vi.mock("./storage.mjs", () => ({
  check:async () => {}, download:async (_,id) => corrupt ? Buffer.from('invalid') : objects.get(id),
  upload:async (_,id,bytes) => objects.set(id,bytes),
}));
vi.mock("./auth.mjs", async original => ({...await original(),
  roleFor:async (_,store,email) => email.split("@")[0],
}));

let app, origin, server;
const cookies = {};
beforeAll(async () => {
  server = createServer((req,res) => app(req,res)).listen(0,"127.0.0.1");
  await once(server,"listening");
  origin = "http://127.0.0.1:" + server.address().port;
  vi.stubEnv("PUBLIC_ORIGIN",origin);
  vi.stubEnv("SSO_PROVIDER","local");
  vi.stubEnv("SAMPLE_WORKSPACE","off");
  vi.stubEnv("ADMIN_HASH",["s1",randomBytes(16).toString("hex"),randomBytes(32).toString("hex")].join(":"));
  for (const role of ["admin","auditor","editor","viewer"]) {
    const id = randomUUID();
    sessions.set(id,{email:testAddress(role)});
    cookies[role] = "sid=" + id;
  }
  app = await (await import("./api.mjs")).createApi();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise(resolve => server.close(resolve));
});
beforeEach(async () => {
  records.clear();
  objects.clear();
});
async function call(role,url,body,status=200) {
  const response = await fetch(origin+"/api/"+url,{
    method:body ? "POST" : "GET", headers:{origin,cookie:cookies[role],"content-type":"application/json"},
    body:JSON.stringify(body),
  });
  expect(response.status,url).toBe(status);
  return response;
}

const route = "connectors/reviews";
const queue = async () => (await call("admin",route)).json();
const control = randomUUID();
const start = Date.now() - 120000;
let corrupt = false;
beforeEach(async () => {
  corrupt = false;
  await db.put("controls",{title:"Branch approvals",check:"github-review",Owner:"Engineering","Cadence days":"1"},control);
});
async function collect(result="Passed", detail="0 of 2 need review", at=start) {
  const {state} = await record(db,[{id:"github-review",collector:"github",label:"Review",result,detail}],at);
  await db.put("snapshot",{checks:state},singleton);
  return (await queue()).pending[0];
}
const submit = (row,decision="Accept",status=200,extra={}) =>
  call("admin", route+"/"+row.testId,{decision,digest:row.digest,note:"Checked repository scope",...extra},status);

it("reconciles an on-demand run into coverage while excluding platform checks",async () => {
  await db.put("controls",{title:"Local storage",check:"instance-sealed"});
  await db.put("control-crosswalk",{Control:control,Requirement:"Change review"});
  await call("admin","cloud/check",{});
  await call("admin","cloud/check",{});
  expect(db.policies.evaluate).toHaveBeenCalledWith(expect.arrayContaining([
    expect.objectContaining({policy_key:"github-review",control_id:control,result:"Passed"}),
  ]),testAddress("admin"));
  const {pending} = await queue();
  expect(pending).toMatchObject([{control,check:"github-review",result:"Passed",canAccept:true}]);
  const coverage = async () => (await (await call("admin","coverage")).json()).rows
    .find(row => row.requirement === "Change review");
  expect((await coverage()).status).not.toBe("Covered");
  await submit(pending[0]);
  expect((await coverage()).status).toBe("Covered");
});

it("deduplicates repeated collection and binds verified bytes to the original test and vault review", async () => {
  const row = await collect();
  await collect("Passed",row.detail,start+1000);
  expect(await db.list("control-tests")).toHaveLength(1);
  expect(await db.list("evidence-vault")).toHaveLength(0);
  await submit(row,"Accept",200,{control:randomUUID(),result:"Failed",actor:"other"});
  await submit(row,"Accept",409);
  const [file] = await (await call("admin","data/evidence-vault")).json();
  expect(file).toMatchObject({Control:control,decision:"Adequate",reviewer:testAddress("admin"),
    uploadedAt:row.at,source:"connector",digest:row.digest,independent:true});
  const bytes = Buffer.from(await (await call("admin","file/"+file.id)).arrayBuffer());
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(row.digest);
  expect(JSON.parse(bytes)).toMatchObject({control,testId:row.testId,collector:"github",check:"github-review",
    result:"Passed",at:row.at,detail:row.detail});
  expect(await db.list("control-tests")).toMatchObject([{id:row.testId,evidenceId:file.id,result:"Passed"}]);
  expect(await queue()).toMatchObject({pending:[],history:[{review:{decision:"Accept",evidenceId:file.id}}]});
  expect(await db.list("events")).toContainEqual(expect.objectContaining({record:row.testId,action:"Accept"}));
  expect(objects.size).toBe(1);
});

it("rejects obsolete reviews after counts change and preserves a rejection without a file",async () => {
  const old = await collect();
  const row = await collect("Passed","0 of 3 need review",start+1000);
  expect(row.testId).not.toBe(old.testId);
  await submit(old,"Accept",409);
  await submit(row,"Accept",409,{digest:"0".repeat(64)});
  await submit(row,"Reject",400,{note:" "});
  await submit(row,"Reject");
  expect((await queue()).pending).toEqual([]);
  expect(await db.list("control-tests")).toHaveLength(2);
  expect(objects.size).toBe(0);
});

it.each(["Failed","Error","Not run"])("routes %s to a dated exception without changing test status",async result => {
  const row = await collect(result,"Check needs attention");
  await submit(row,"Accept",409);
  await submit(row,"Request exception",400,{expires:"2020-01-01"});
  const expires = new Date(Date.now()+86400000).toISOString().slice(0,10);
  await submit(row,"Request exception",200,{expires});
  expect(await db.list("exceptions")).toMatchObject([{State:"Requested",Control:control,Expires:expires,Approver:"",testId:row.testId}]);
  expect((await db.list("controls"))[0]["Test result"]).toBe(result);
  expect(await db.list("evidence-vault")).toEqual([]);
  const next = await collect(result,"Different count",start+2000);
  await submit(next,"Request exception",409,{expires});
  expect(await db.list("exceptions")).toHaveLength(1);
  const [request] = await db.list("exceptions");
  const endpoint = "connectors/exceptions/"+request.id;
  const decision = result === "Failed" ? "Approved" : "Declined";
  const body = {decision,note:"Reviewed the collection gap"};
  await call("editor",endpoint,body,403);
  await call("admin",endpoint,body);
  await call("admin",endpoint,body,409);
  if (decision === "Approved") expect(db.policies.change).toHaveBeenCalledWith("grant",
    expect.objectContaining({compensating_controls:body.note}),testAddress("admin"),
    expect.objectContaining({control_id:control,policy_key:"github-review"}),request.id);
  expect((await queue()).history[0].review).toMatchObject({state:decision,resolvedBy:testAddress("admin")});
  expect((await db.list("controls"))[0]["Test result"]).toBe(result);
});

it("refreshes results from older snapshots on the first run after upgrade",async () => {
  await db.put("snapshot",{checks:{"github-review":{result:"Passed",detail:"0 of 2 need review",
    at:new Date(start-1000).toISOString()}}},singleton);
  await db.put("controls",{title:"Branches",check:"github-review","Last tested":new Date(start-1000).toISOString(),
    "Test result":"Passed"},control);
  expect(await collect()).toMatchObject({canAccept:true,collector:"github"});
});

it("checks role on reads and decisions and excludes non-collector records",async () => {
  const row = await collect();
  for (const role of ["editor","viewer","auditor"]) {
    await call(role,route,undefined,403);
    await call(role,route+"/"+row.testId,{decision:"Accept",digest:row.digest,note:"Reviewed"},403);
  }
  const test = await db.lockRecord("control-tests",row.testId);
  for (const fields of [{source:"manual"},{practice:true},{collector:"program"},{detail:""},{at:"invalid"}]) {
    await db.put("control-tests",{...test,...fields},row.testId);
    expect((await queue()).pending).toEqual([]);
    await submit(row,"Accept",409);
  }
});

it("blocks stale passes and does not issue a review on a failed read-back",async () => {
  const stale = await collect("Passed","0 of 2 need review",start-2*86400000);
  await submit(stale,"Accept",409);
  const current = await collect();
  corrupt = true;
  await submit(current,"Accept",500);
  expect(await db.list("evidence-vault")).toEqual([]);
  expect(await db.list("evidence-reviews")).toEqual([]);
  expect((await queue()).pending[0].testId).toBe(current.testId);
});
