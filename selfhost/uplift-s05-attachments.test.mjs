import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { testAddress } from "./test-address.mjs";
import { readZip } from "./audit-pack.mjs";

const records = new Map(), objects = new Map(), sessions = new Map();
const db = {
  async list(kind) { return [...(records.get(kind)?.values() || [])]; },
  async lockRecord(kind,id) { return records.get(kind)?.get(id); },
  async put(kind,data,id=randomUUID()) {
    if (!records.has(kind)) records.set(kind,new Map());
    records.get(kind).set(id,{...data,id,updated:new Date()});
    return id;
  },
  async recall(kind,id) { if (kind === "session") return sessions.get(id); },
  transaction: work => work(db),
};
vi.mock("./db.mjs", () => ({
  tenant:randomUUID(), initialize:async () => ({}), repository:() => db,
  secret:randomUUID, tx:work => work({}),
}));
vi.mock("./runtime.mjs", () => ({collectorContext:() => ({})}));
vi.mock("./monitor.mjs", () => ({collect:vi.fn()}));
vi.mock("./storage.mjs", () => ({
  check:async () => {}, download:async (_,id) => objects.get(id),
  upload:async (_,id,bytes) => objects.set(id,bytes),
}));
vi.mock("./auth.mjs", async original => ({...await original(),
  roleFor:async (_,store,email) => email.split("@")[0],
}));

let app, origin, server, audit, request, path;
const cookies = {};
const assignment = {"Auditor email":testAddress("auditor")};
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
  audit = await db.put("audits",{title:"Quarterly review",...assignment});
  request = await db.put("auditor",{title:"Proof",Audit:audit,Status:"Open",...assignment});
  path = "auditor/" + request + "/";
});
async function call(role,url,body,status=200) {
  const response = await fetch(origin+"/api/"+url,{
    method:body ? "POST" : "GET", headers:{origin,cookie:cookies[role],"content-type":"application/json"},
    body:JSON.stringify(body),
  });
  expect(response.status,url).toBe(status);
  return response;
}
async function upload(text) {
  const {id,digest} = await (await call("editor","data/evidence-vault",{
    title:"Review file",filename:"proof.txt",file:Buffer.from(text).toString("base64"),
  })).json();
  const file = await db.lockRecord("evidence-vault",id);
  return {evidenceId:id,objectId:file.object,digest,Response:"Please review",previousAttachment:""};
}
const current = () => db.lockRecord("auditor",request);
const pack = async () => readZip(Buffer.from(await (await call("admin","pack/"+audit+"/zip")).arrayBuffer()));

it("replaces a receipt, rejects stale decisions and exports only accepted pinned bytes", async () => {
  await db.put("auditor",{...await current(),mode:"requests",form:"receipt",sample:randomUUID()},request);
  const first = await upload("first"), second = await upload("second");
  await call("editor",path+"respond",first);
  const [visible] = await (await call("auditor","data/auditor")).json();
  expect(visible).toMatchObject({file:true,canAccept:true,version:1,evidenceDigest:first.digest});
  expect(visible).not.toHaveProperty("attachment");
  expect(visible).not.toHaveProperty("objectId");
  expect(await (await call("auditor",path+"file")).text()).toBe("first");
  await call("editor",path+"respond",second,409);
  await call("editor",path+"respond",{...second,previousAttachment:visible.attachmentRevision});
  await call("auditor",path+"accept",{attachmentRevision:visible.attachmentRevision},409);
  await call("auditor",path+"file?revision="+visible.attachmentRevision,undefined,409);
  expect(Object.keys(await pack()).some(k => k.startsWith("evidence/"))).toBe(false);
  const {attachmentRevision} = await current();
  const source = await db.lockRecord("evidence-vault",second.evidenceId);
  await db.put("evidence-vault",{...source,object:randomUUID(),uploadedBy:testAddress("auditor")},source.id);
  await call("auditor",path+"accept",{attachmentRevision});
  expect((await current()).acceptedDigest).toBe(second.digest);
  const entries = await pack();
  const files = Object.keys(entries).filter(k => k.startsWith("evidence/"));
  expect(files).toHaveLength(1);
  expect(entries[files[0]].toString()).toBe("second");
  expect(entries["SHA256SUMS.txt"].toString()).toContain(second.digest+"  "+files[0]);
  expect(JSON.parse(entries["manifest.json"]).requests[0].acceptedDigest).toBe(second.digest);
  await call("editor",path+"revoke",{previousAttachment:attachmentRevision},409);
  await call("admin",path+"unlock",{reason:"Withdraw file"});
  expect((await current()).acceptedDigest).toBeUndefined();
  await call("admin",path+"revoke",{previousAttachment:(await current()).attachmentRevision});
  expect(Object.keys(await pack()).some(k => k.startsWith("evidence/"))).toBe(false);
  expect((await db.list("history")).some(h => h.previous.evidenceDigest === first.digest)).toBe(true);
});

it("revokes manual response access and rejects out-of-scope downloads and review", async () => {
  const selection = await upload("manual");
  await call("auditor",path+"respond",selection,403);
  await call("viewer",path+"respond",selection,403);
  await call("editor",path+"respond",selection);
  const row = await current();
  const previousAttachment = row.attachmentRevision;
  await call("auditor",path+"revoke",{previousAttachment},403);
  for (const [kind,record] of [["audits",await db.lockRecord("audits",audit)],["auditor",row]]) {
    await db.put(kind,{...record,"Auditor email":testAddress("other")},record.id);
    await call("auditor",path+"file",undefined,404);
    await call("auditor",path+"accept",{attachmentRevision:previousAttachment},404);
    expect(await (await call("auditor","data/auditor")).json()).toEqual([]);
    await db.put(kind,record,record.id);
  }
  await call("editor",path+"revoke",{previousAttachment});
  await call("auditor",path+"file",undefined,404);
  await call("auditor",path+"accept",{attachmentRevision:previousAttachment},409);
  expect((await current()).Status).toBe("Returned");
  expect((await current()).attachment).toBeUndefined();
});

it("checks the vault binding, digest, uploader and closed engagement", async () => {
  const selection = await upload("signed");
  await call("editor",path+"respond",{...selection,objectId:randomUUID()},409);
  await call("editor",path+"respond",{...selection,digest:"0".repeat(64)},409);
  const file = await db.lockRecord("evidence-vault",selection.evidenceId);
  await db.put("evidence-vault",{...file,uploadedBy:testAddress("auditor")},file.id);
  await call("editor",path+"respond",selection);
  const {attachmentRevision} = await current();
  await call("auditor",path+"accept",{attachmentRevision},403);
  objects.set(selection.objectId,Buffer.from("different"));
  await call("auditor",path+"file",undefined,409);
  await call("admin",path+"accept",{attachmentRevision,reason:"Reviewed"},409);
  await db.put("audits",{...assignment,closedAt:new Date()},audit);
  await call("editor",path+"revoke",{previousAttachment:attachmentRevision},409);
  await call("editor",path+"respond",{...selection,previousAttachment:attachmentRevision},409);
});

it("selects a historical seal by its vault record and object, preserving the original uploader", async () => {
  const older = await upload("earlier version");
  const original = await db.lockRecord("evidence-vault",older.evidenceId);
  const newer = await upload("new version");
  await db.put("history",{kind:"evidence-vault",previous:original});
  await db.put("evidence-vault",{...original,object:newer.objectId,digest:newer.digest,
    uploadedAt:"2030-01-01T00:00:00Z",uploadedBy:testAddress("auditor")},original.id);
  await call("editor",path+"respond",{...older,evidenceId:newer.evidenceId},409);
  await call("editor",path+"respond",older);
  const {attachmentRevision} = await current();
  await call("auditor",path+"accept",{attachmentRevision});
  expect(await (await call("auditor",path+"file")).text()).toBe("earlier version");
});
