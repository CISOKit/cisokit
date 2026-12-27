import { beforeAll, beforeEach, afterAll, it, expect, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { testAddress } from "./test-address.mjs";
import { reassessment } from "../src/selfhost/uplift/supplier-questionnaires/Reassessment.tsx";

const rows = new Map(), sessions = new Map(), key = randomBytes(32);
const bucket = kind => rows.get(kind) ?? rows.set(kind, new Map()).get(kind);
const db = {
  list: async kind => [...bucket(kind).values()],
  lockRecord: async (kind, id) => structuredClone(bucket(kind).get(id)),
  put: async (kind, data, id = randomUUID()) => {
    bucket(kind).set(id, { ...data, id, updated: new Date() });
    return id;
  },
  transaction: async work => work(db),
  recall: async (_, sid) => sessions.get(sid),
};
vi.mock("./db.mjs", () => ({
  tenant: randomUUID(), secret: () => randomUUID(),
  initialize: async () => ({ version: 1, key, keys: new Map([[1, key]]) }), repository: () => db,
  tx: async work => work({ query: async (_,args) => ({ rows: [bucket("vendors").get(args?.[0])] }) }),
  auditDelivery: () => ({ failed: 0, dropped: 0 }), emitInstanceAudit: () => {},
}));
vi.mock("./runtime.mjs", () => ({ collectorContext: () => ({}) }));
vi.mock("./monitor.mjs", () => ({ collect: async () => {} }));
vi.mock("./storage.mjs", () => ({
  check: async () => {}, inspect: async () => null, upload: vi.fn(), download: vi.fn(),
}));
vi.mock("./auth.mjs", async original => ({
  ...await original(), roleFor: async (_, __, email) => email.split("@")[0],
}));

let server, app, origin;
beforeAll(async () => {
  server = createServer((req, res) => app(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  vi.stubEnv("PUBLIC_ORIGIN", origin);
  vi.stubEnv("SAMPLE_WORKSPACE", "off");
  vi.stubEnv("SSO_PROVIDER", "local");
  vi.stubEnv("ADMIN_HASH", ["s1", randomBytes(16).toString("hex"), randomBytes(32).toString("hex")].join(":"));
  for (const role of ["auditor", "guest", "editor", "viewer"]) sessions.set(role, { email: testAddress(role) });
  sessions.set("admin", { local: true });
  app = await (await import("./api.mjs")).createApi();
});
beforeEach(async () => {
  rows.clear();
  await db.put("controls", { title: "Private title", Owner: "Private owner", "Test result": "Failed" });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise(resolve => server.close(resolve));
});

const call = (route, body, role = "admin", source = origin) => fetch(origin + "/api/" + route, {
  method: body ? "POST" : "GET", body: JSON.stringify(body),
  headers: { origin: source, "content-type": "application/json", cookie: "sid=" + role },
});

async function json(route,body,role) {
  const response = await call(route,body,role);
  expect(response.status).toBe(200);
  return response.json();
}

it("keeps assignment and discussion internal and removes library membership on edit",async()=>{
  const run = await json("questionnaires",{title:"Winter review",csv:"Question\nHow are changes logged?"});
  const path = "questionnaires/"+run.id;
  const collaborate = body=>json(path+"/collaborate",{index:0,...body},"editor");
  for (const role of ["viewer","guest","auditor"]) {
    expect((await call("answer-library",undefined,role)).status).toBe(403);
    expect((await call(path+"/collaborate",{},role)).status).toBe(403);
  }
  const pin = {action:"library",library:true,index:0,revision:1};
  expect((await call(path+"/collaborate",pin)).status).toBe(400);
  const assign = {index:0,action:"assign",revision:1,assignee:"Reviewer",due:"2027-02-29"};
  expect((await call(path+"/collaborate",assign)).status).toBe(400);
  await collaborate({...assign,due:"2027-02-28"});
  expect((await call(path+"/collaborate",pin)).status).toBe(409);
  expect((await json("questionnaires")).runs[0]).toMatchObject({title:"Winter review",owners:["Reviewer"],due:"2027-02-28",approved:0});
  const discussed = await collaborate({action:"comment",note:"Internal only",actor:"forged",revision:2});
  expect(discussed.rows[0].notes[0].actor).toBe(testAddress("editor"));
  await json(path+"/approve",{revision:3,index:0});
  await collaborate({...pin,revision:4});
  expect(await json("answer-library?q=winter")).toMatchObject([{id:run.id,reply:run.rows[0].reply}]);
  expect(await json("answer-library?q=absent")).toEqual([]);
  expect(await (await call(path+"/export/csv")).text()).not.toContain("Internal only");
  const edited = await json(path+"/edit",{revision:5,index:0,reply:"New wording",state:"Approved"});
  expect(edited.rows[0].state).toBe("Drafted");
  expect(edited.rows[0].approvedAt).toBeUndefined();
  expect(await json("answer-library")).toEqual([]);
  await json(path+"/approve",{revision:6,index:0});
  expect(await json("answer-library")).toEqual([]);
});

async function supplier() {
  const id = await db.put("vendors",{title:"Private vendor",rounds:[{number:1,items:[
    {question:"Accepted question",answer:"Earlier",status:"Accepted"},
    {question:"Describe recovery",answer:"Old",comment:"Internal",reviewer:"Private",evidence:"Private",status:"Follow up"}
  ]}]});
  const path = "vendors/"+id+"/supplier-link";
  const updated = bucket("vendors").get(id).updated.toISOString();
  const body = {action:"issue",message:"Please clarify",updated};
  const issue = async()=>new URL((await json(path,body,"editor")).url).hash.slice(1);
  return {id,path,updated,body,issue};
}
const respond = (token,answers)=>call("public/supplier-response",{token,action:answers?"submit":"read",answers},"anonymous");

it("checks the next review against tier cadence, current findings and open follow-ups",()=>{
  const now = Date.parse("2027-06-01");
  const vendor = {Tier:"Critical",reviewedAt:"2027-01-01","Review date":"2028-01-01"};
  expect(reassessment(vendor,now)).toMatchObject({due:"2027-06-30",reasons:["Due within 30 days"]});
  expect(reassessment({...vendor,Tier:"Low"},now).reasons).toEqual([]);
  expect(reassessment({...vendor,"Review date":"2027-05-01"},now).reasons).toEqual(["Overdue"]);
  const active = {rounds:[{items:[{status:"Follow up"}]}],findings:[{status:"Remediating",severity:"High"}]};
  expect(reassessment(active,now)).toMatchObject({active:true,urgent:true,reasons:["High or critical finding","Follow-up needed"]});
  expect(reassessment({},now).reasons).toEqual(["No review scheduled"]);
});

it("imports assignments without importing approvals and rejects incomplete dates atomically",async()=>{
  const csv = "Question,Owner,Due,State\nHow are changes tracked?,Operations,2028-02-29,Approved";
  const run = await json("questionnaires",{csv});
  expect(run.rows[0]).toMatchObject({assignee:"Operations",due:"2028-02-29",state:"Drafted"});
  for (const extra of ["Next,,2028-04-01,", "Next,Operations,2027-02-29,"]) {
    expect((await call("questionnaires",{csv:csv+"\n"+extra})).status).toBe(400);
  }
  expect((await json("questionnaires")).runs).toHaveLength(1);
});

it("pages through approved library matches and keeps reused text subject to approval",async()=>{
  const rows = Array.from({length:52},(_,i)=>({question:"Question "+i,reply:"Response "+i,state:"Approved",library:true}));
  await db.put("questionnaire-runs",{title:"Archive",rows});
  const page = await json("answer-library?offset=50");
  expect(page.map(r=>r.index)).toEqual([50,51]);
  expect((await call("answer-library?offset=-1")).status).toBe(400);
  const run = await json("questionnaires",{csv:"Question\nHow are changes reviewed?"});
  const path = "questionnaires/"+run.id;
  await json(path+"/approve",{revision:1,index:0});
  const copied = await json(path+"/edit",{revision:2,index:0,reply:page[0].reply});
  expect(copied.rows[0]).toMatchObject({reply:"Response 50",state:"Drafted"});
  expect(await (await call(path+"/export/md")).text()).not.toContain("Response 50");
});

it("limits activity checks to staff and returns only record versions",async()=>{
  const {id,updated} = await supplier();
  const path = "vendors/reassessment-versions";
  expect(await json(path,undefined,"viewer")).toEqual([{id,updated}]);
  expect((await call(path,undefined,"guest")).status).toBe(403);
});

it("exposes only pending questions and accepts one response without review authority",async()=>{
  const {id,path,body,issue} = await supplier();
  expect((await call(path,body,"viewer")).status).toBe(403);
  expect((await call(path,body,"anonymous")).status).toBe(401);
  const token = await issue();
  expect(JSON.stringify(bucket("supplier-links").get(id))).not.toContain(token);
  expect(await (await respond(token)).json()).toEqual({questions:["Describe recovery"],message:"Please clarify",expires:expect.any(String)});
  expect((await respond(token,[" "])).status).toBe(400);
  expect((await respond(token,["Tested"])).status).toBe(200);
  expect((await respond(token,["Again"])).status).toBe(404);
  const vendor = bucket("vendors").get(id);
  expect(vendor.rounds[0].items[0].status).toBe("Accepted");
  expect(vendor.rounds[0].items[1]).toMatchObject({status:"Answered",answer:"Tested",evidence:"",comment:"Internal"});
  expect(vendor.rounds[0].submissions[0].message).toBe("Please clarify");
  expect(vendor["Questionnaire status"]).toBe("Responded");
  expect(bucket("history").size).toBe(1);
});

it("rejects replaced, revoked, expired and stale links",async()=>{
  const {id,path,updated,issue} = await supplier();
  const first = await issue(), second = await issue();
  expect((await respond(first)).status).toBe(404);
  await json(path,{action:"revoke",updated});
  expect((await respond(second)).status).toBe(404);
  const expired = await issue();
  bucket("supplier-links").get(id).expires = "2020-01-01";
  expect((await respond(expired)).status).toBe(404);
  const superseded = await issue();
  bucket("vendors").get(id).vendorRevision = randomUUID();
  expect((await respond(superseded)).status).toBe(404);
  const stale = await issue();
  bucket("vendors").get(id).updated = new Date(Date.parse(updated)+1000);
  expect((await respond(stale,["Late"])).status).toBe(404);
  expect((await call(path,{action:"issue",updated,message:""})).status).toBe(409);
});

it("preserves a prior decision while opening a fresh assessment",async()=>{
  const {id,updated} = await supplier();
  const vendor = bucket("vendors").get(id);
  vendor.Decision = "Approved";
  await json("vendors/"+id+"/questionnaire",{action:"open",updated});
  const next = bucket("vendors").get(id);
  expect(next.Decision).toBe("Pending");
  expect(next.rounds[0].decision).toBe("Approved");
  expect(next.rounds[1].items.every(item=>item.status==="Open")).toBe(true);
});
