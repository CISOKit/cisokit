import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { testAddress } from "./test-address.mjs";
import { MAX_FILE_BYTES, attachmentProblem } from "./attachment.mjs";

const records = new Map(), objects = new Map(), sessions = new Map();
const db = {
  async list(kind) { return [...(records.get(kind)?.values() || [])]; },
  async lockRecord(kind,id) { return records.get(kind)?.get(id); },
  async put(kind,data,id=randomUUID()) {
    if (!records.has(kind)) records.set(kind,new Map());
    records.get(kind).set(id,{...data,id,updated:new Date()});
    return id;
  },
  async removeRecord(kind,id) { records.get(kind)?.delete(id); },
  async recall(kind,id) { if (kind === "session") return sessions.get(id); },
  transaction: work => work(db),
};
vi.mock("./db.mjs", () => ({
  tenant:randomUUID(), initialize:async () => ({}), repository:() => db,
  secret:() => randomUUID(), tx:work => work({query:async (_,args)=>({rows:[await db.lockRecord(...args)]})}),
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

let app, origin, server;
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
});
async function call(role,url,body,status=200) {
  const response = await fetch(origin+"/api/"+url,{
    method:body ? "POST" : "GET", headers:{origin,cookie:cookies[role],"content-type":"application/json"},
    body:JSON.stringify(body),
  });
  expect(response.status,url).toBe(status);
  return response;
}

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const vault = "data/evidence-vault";
async function binary(bytes, fields={}, status=200, role="editor", target=vault) {
  const meta = {title:"System report",filename:"report.txt",mimeType:"text/plain",
    size:bytes.length,sha256:hash(bytes),...fields};
  const result = await fetch(origin+"/api/"+target,{method:"POST",
    headers:{origin,cookie:cookies[role],"content-type":"application/octet-stream"},
    body:Buffer.concat([Buffer.from(JSON.stringify(meta)+"\n"),bytes])});
  expect(result.status).toBe(status);
  if (status === 200) return result.json();
}

it("accepts exactly 25 MiB, stores only metadata and verifies downloads against the sealed fingerprint",async()=>{
  const bytes = Buffer.alloc(MAX_FILE_BYTES,65);
  expect(attachmentProblem("report.txt",bytes.length)).toBe("");
  const forged = randomUUID();
  const {id,digest} = await binary(bytes,{object:forged,uploadedBy:"someone"});
  const row = await db.lockRecord("evidence-vault",id);
  expect(row.object).not.toBe(forged);
  expect(row.uploadedBy).toBe(testAddress("editor"));
  expect(row.fileBytes).toBe(bytes.length);
  expect(JSON.stringify(row).length).toBeLessThan(1500);
  expect(hash(objects.get(row.object))).toBe(digest);
  expect(hash(Buffer.from(await (await call("viewer","file/"+id)).arrayBuffer()))).toBe(digest);
  await call("auditor","file/"+id,undefined,403);
  objects.set(row.object,Buffer.from("changed"));
  await call("viewer","file/"+id,undefined,409);
},20000);

it("rejects oversize restores and uploads and rejects false type, hash, size and unauthorized writes",async()=>{
  const bytes = Buffer.from("plain text");
  for (const fields of [{filename:"fake.png"},{mimeType:"application/pdf"},{size:5},{sha256:hash("other")},{filename:"../report.txt"}])
    await binary(bytes,fields,400);
  await binary(bytes,{},403,"viewer");
  const over = Buffer.alloc(MAX_FILE_BYTES+1,65);
  expect(attachmentProblem("file.txt",over.length)).toMatch(/25 MiB/);
  await binary(over,{},413);
  // Local archive restores pass decoded attachments through the real storage writer.
  const storage = await vi.importActual("./storage.mjs");
  const { S3Client } = await import("@aws-sdk/client-s3");
  const send = vi.spyOn(S3Client.prototype,"send").mockResolvedValue({});
  try {
    const ring = {key:randomBytes(32),version:1};
    await expect(storage.upload(ring,randomUUID(),over)).rejects.toThrow("Invalid object size");
    await expect(storage.upload(ring,randomUUID(),Buffer.alloc(0))).rejects.toThrow("Invalid object size");
    expect(send).not.toHaveBeenCalled();
    await storage.upload(ring,randomUUID(),bytes);
    expect(send).toHaveBeenCalledOnce();
  } finally { send.mockRestore(); }
  expect(objects.size).toBe(0);
},20000);

it("preserves inline input, records an independent decision durably and invalidates it on revision",async()=>{
  const {id} = await (await call("editor",vault,{title:"Report",file:Buffer.from("legacy").toString("base64")})).json();
  const route = "evidence/"+id+"/review";
  const list = async () => (await (await call("viewer",vault)).json())[0];
  const {updated,revision} = await list();
  const payload = {decision:"Adequate",note:"Covers the requested period",updated,revision,reviewId:""};
  await call("viewer",route,payload,403);
  await call("editor",route,payload,403);
  const object = (await db.lockRecord("evidence-vault",id)).object;
  const original = objects.get(object);
  objects.set(object,Buffer.from("corrupt"));
  await call("admin",route,payload,409);
  objects.set(object,original);
  await call("admin",route,payload);
  app = await (await import("./api.mjs")).createApi();
  const reviewed = await list();
  expect(reviewed).toMatchObject({decision:"Adequate",reviewer:testAddress("admin"),revision,updated});
  await call("admin",route,payload,409);
  const clear = {...payload,decision:"Clear",reviewId:reviewed.reviewId};
  await call("editor",route,clear,403);
  await call("admin",route,clear);
  expect((await list()).decision).toBeUndefined();
  await call("editor",route,{...payload,decision:"Reviewed"});
  await call("editor",vault,{id,title:"Edited",expectedRevision:revision});
  expect((await list()).decision).toBeUndefined();
  await call("admin",route,payload,409);
  expect((await db.list("events")).filter(event=>event.action==="review")).toHaveLength(3);
  const version = await binary(Buffer.from("replacement"),{},200,"editor","evidence/"+id+"/version");
  expect(version.version).toBe(2);
  expect((await list()).decision).toBeUndefined();
});

it("cancels active and waiting files and retries without resending saved files",async()=>{
  const {runQueue} = await import("../src/selfhost/uplift/evidence-storage/upload.ts");
  const {queueFiles} = await import("../src/lib/evidence-upload.ts");
  const items = queueFiles(["first","second","third"].map(name=>new File([name],name+".txt")));
  const pending = new Map();
  const update = (id,patch)=>Object.assign(items.find(item=>item.id===id),patch);
  let sent = 0;
  class Transfer {
    upload = {};
    open() {}
    abort() { this.onabort(); this.onloadend(); }
    async send(blob) {
      sent++;
      this.upload.onprogress({loaded:blob.size/2});
      if (sent === 1) {
        pending.get(items[1].id).abort();
        update(items[1].id,{status:"cancelled"});
        pending.get(items[0].id).abort();
        return;
      }
      this.upload.onload();
      this.response = {id:randomUUID(),digest:JSON.parse((await blob.text()).split("\n")[0]).sha256};
      this.status = 200;
      this.onload();
      this.onloadend();
    }
  }
  vi.stubGlobal("XMLHttpRequest",Transfer);
  try {
    await runQueue(items,new FormData(),pending,update);
    expect(items.map(x=>x.status)).toEqual(["cancelled","cancelled","saved"]);
    expect(items[0].progress).toBe(50);
    items[0].status="queued";
    await runQueue(items,new FormData(),pending,update);
    expect(sent).toBe(3);
    expect(items[0].status).toBe("saved");
  } finally { vi.unstubAllGlobals(); }
});

it("serves inline history without exposing base64 in the inventory and upgrades on edit",async()=>{
  const bytes = Buffer.from("old report");
  const id = await db.put("evidence-vault",{title:"Legacy",file:bytes.toString("base64"),digest:hash(bytes)});
  const [row] = await (await call("viewer",vault)).json();
  expect(row.inline).toBe(true);
  expect(row.file).toBeUndefined();
  expect(await (await call("viewer","file/"+id)).text()).toBe("old report");
  await call("viewer","file/"+id+"?preview=1",undefined,415);
  await call("editor",vault,{id,title:"Updated"});
  const stored = await db.lockRecord("evidence-vault",id);
  expect(stored.file).toBeUndefined();
  expect(objects.get(stored.object)).toEqual(bytes);
  expect(new Date(stored.uploadedAt).toISOString()).toBe(row.updated);
});

it("previews only verified raster bytes and creates no object for a stale edit",async()=>{
  const bytes = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082","hex");
  const {id} = await binary(bytes,{filename:"pixel.png",mimeType:"image/png"});
  const res = await call("editor","file/"+id+"?preview=1");
  expect(res.headers.get("content-type")).toBe("image/png");
  expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes);
  await binary(Buffer.from("changed"),{id,expectedRevision:"stale"},409);
  expect(objects.size).toBe(1);
});

it("renders the durable decision to readers and restricts editing and rule linking to writers",async()=>{
  const {createElement} = await import("react");
  const {renderToStaticMarkup} = await import("react-dom/server");
  const {EvidenceVault} = await import("../src/selfhost/pages/Evidence");
  const rows = [{id:randomUUID(),title:"Review sample",Tags:"Quarterly",decision:"Needs changes",
    reviewer:"Reviewer",reviewedAt:new Date().toISOString(),reviewId:randomUUID()}];
  const render = writable => renderToStaticMarkup(createElement(EvidenceVault,{
    rows,controls:[{id:randomUUID(),title:"Access"}],versions:[],audits:[],writable,
  }));
  const reader = render(false), writer = render(true);
  expect(reader).toContain("Needs changes");
  expect(reader).toContain("Reviewer");
  for (const label of ["Edit review","Link by rule","25 MiB"]) {
    expect(writer).toContain(label);
    expect(reader).not.toContain(label);
  }
});
