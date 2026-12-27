import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { deflateSync } from "node:zlib";
import { testAddress } from "./test-address.mjs";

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
beforeAll(async () => {
  server = createServer((req,res) => app(req,res)).listen(0,"127.0.0.1");
  await once(server,"listening");
  origin = "http://127.0.0.1:" + server.address().port;
  vi.stubEnv("PUBLIC_ORIGIN",origin);
  vi.stubEnv("SSO_PROVIDER","local");
  vi.stubEnv("SAMPLE_WORKSPACE","off");
  vi.stubEnv("ADMIN_HASH",["s1",randomBytes(16).toString("hex"),randomBytes(32).toString("hex")].join(":"));
  for (const role of ["admin","auditor","editor","viewer","guest"]) {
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
beforeEach(() => {
  records.clear();
  objects.clear();
});

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
async function call(role,url,body,status=200) {
  const response = await fetch(origin+"/api/"+url,{
    method:body ? "POST" : "GET", headers:{origin,cookie:cookies[role],"content-type":"application/json"},
    body:JSON.stringify(body),
  });
  expect(response.status,url).toBe(status);
  return response;
}
async function preview(role,id,status=200,query="",header=true) {
  const response = await fetch(origin+"/api/evidence/"+id+"/preview"+query,{
    headers:{origin,cookie:cookies[role],...(header ? {"x-cisokit-preview":"1"} : {})},
  });
  expect(response.status,"preview "+id+query).toBe(status);
  return response;
}
async function upload(bytes, fields={}, target="data/evidence-vault", role="editor") {
  const meta = {title:"Synthetic report",filename:"report.pdf",mimeType:"application/pdf",
    size:bytes.length,sha256:hash(bytes),...fields};
  const result = await fetch(origin+"/api/"+target,{method:"POST",
    headers:{origin,cookie:cookies[role],"content-type":"application/octet-stream"},
    body:Buffer.concat([Buffer.from(JSON.stringify(meta)+"\n"),bytes])});
  expect(result.status,target).toBe(200);
  return result.json();
}
const list = async () => (await (await call("viewer","data/evidence-vault")).json());

/** Synthetic PDF built from object bodies. Buffers are appended raw. */
function pdf(parts, trailer = "<< /Root 1 0 R >>") {
  const chunks = [Buffer.from("%PDF-1.7\n")];
  parts.forEach((part,i) => chunks.push(Buffer.from((i+1)+" 0 obj\n"),
    ...(Array.isArray(part) ? part.map(p => Buffer.isBuffer(p) ? p : Buffer.from(p,"latin1")) : [Buffer.from(part)]),
    Buffer.from("\nendobj\n")));
  chunks.push(Buffer.from("trailer\n"+trailer+"\n%%EOF\n"));
  return Buffer.concat(chunks);
}
const base = ["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>"];
const cleanPdf = (label = "A") => pdf([...base, "<< /Producer ("+label+") >>"]);
const hiddenScript = () => {
  const body = deflateSync(Buffer.from("5 0 << /OpenAction << /S /J#61vaScript /J#53 (app.alert(1)) >> >>"));
  return pdf([...base, ["<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length "+body.length+" >>\nstream\n", body, "\nendstream"]]);
};
const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082","hex");

it("serves screened images and PDFs to staff only, with fixed headers and fingerprint checks",async()=>{
  const image = await upload(png,{filename:"pixel.png",mimeType:"image/png",title:"Badge photo"});
  const doc = await upload(cleanPdf(),{title:"Policy scan"});
  const rows = await list();
  expect(rows.find(r => r.id === image.id)).toMatchObject({previewKind:"image",reviewState:"Unreviewed"});
  expect(rows.find(r => r.id === doc.id)).toMatchObject({previewKind:"pdf"});

  await preview("editor",image.id,400,"",false);
  for (const role of ["auditor","guest"]) await preview(role,image.id,403);
  await preview("viewer","not-an-id",400);
  await preview("viewer",randomUUID(),404);

  const res = await preview("viewer",image.id);
  expect(res.headers.get("content-type")).toBe("image/png");
  expect(res.headers.get("x-preview-kind")).toBe("image");
  expect(res.headers.get("x-preview-width")).toBe("1");
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("content-security-policy")).toContain("sandbox");
  expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
  expect(Buffer.from(await res.arrayBuffer())).toEqual(png);

  const pdfRes = await preview("editor",doc.id);
  expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
  expect(pdfRes.headers.get("x-preview-pages")).toBe("1");

  // Changed bytes in storage never render.
  const stored = records.get("evidence-vault").get(image.id);
  objects.set(stored.object,Buffer.from(png).fill(0,40,44));
  await preview("viewer",image.id,409);
});

it("keeps active, encrypted, uninspectable and unsupported files out of inline rendering",async()=>{
  const script = await upload(hiddenScript(),{title:"Interactive form"});
  const encrypted = await upload(pdf(base,"<< /Root 1 0 R /Encrypt 9 0 R >>"),{title:"Locked scan"});
  const text = await upload(Buffer.from("synthetic log line\n"),{filename:"system.log",mimeType:"text/plain",title:"System log"});
  for (const [id,reason] of [[script.id,"active-content"],[encrypted.id,"encrypted"],[text.id,"unsupported"]]) {
    const res = await preview("editor",id,415);
    expect(await res.json()).toMatchObject({reason});
  }
  expect((await list()).find(r => r.id === text.id).previewKind).toBeNull();
  // The download path stays available as the fallback.
  await call("viewer","file/"+script.id);
});

it("unifies freshness basis, lineage and durable decisions across versions",async()=>{
  const control = await db.put("controls",{title:"Backup restore test","Cadence days":"30"});
  const first = await upload(cleanPdf("one"),{title:"Restore evidence",Control:control});
  let [row] = await list();
  expect(row).toMatchObject({freshness:"Fresh",cadenceDays:30,freshnessBasis:"control",basisControl:control});
  expect(Date.parse(row.expiresAt) - Date.parse(row.freshnessStart)).toBe(30 * 86400000);

  await call("admin","evidence/"+first.id+"/review",{decision:"Adequate",note:"Covers the quarter",
    revision:row.revision,updated:row.updated,reviewId:""});
  [row] = await list();
  expect(row).toMatchObject({decision:"Adequate",reviewState:"Adequate"});

  const second = await upload(cleanPdf("two"),{title:"Restore evidence"},"evidence/"+first.id+"/version");
  [row] = await list();
  expect(row.id).toBe(second.id);
  expect(row).toMatchObject({reviewState:"Review outdated",previewKind:"pdf"});
  expect(row.decision).toBeUndefined();

  let lineage = await (await call("viewer","evidence/"+second.id+"/lineage")).json();
  expect(lineage.records).toEqual([first.id,second.id]);
  expect(lineage.versions.map(v => [v.version,v.current,v.digest])).toEqual([[1,false,first.digest],[2,true,second.digest]]);
  expect(lineage.reviews).toEqual([expect.objectContaining({decision:"Adequate",version:1,current:false,reviewer:testAddress("admin")})]);
  expect(lineage.freshness).toMatchObject({basis:"control",cadenceDays:30,control:{id:control,title:"Backup restore test"}});
  await call("auditor","evidence/"+second.id+"/lineage",undefined,403);

  // Earlier versions remain viewable for comparison and are fingerprint checked.
  const old = await preview("viewer",second.id,200,"?version=1");
  expect(hash(Buffer.from(await old.arrayBuffer()))).toBe(first.digest);
  await preview("viewer",second.id,404,"?version=9");
  await preview("viewer",second.id,400,"?version=abc");

  await call("admin","evidence/"+second.id+"/review",{decision:"Needs changes",note:"Add the restore timestamp",
    revision:row.revision,updated:row.updated,reviewId:""});
  [row] = await list();
  expect(row.reviewState).toBe("Needs changes");
  lineage = await (await call("viewer","evidence/"+second.id+"/lineage")).json();
  expect(lineage.reviews.map(r => [r.decision,r.version,r.current])).toEqual([["Adequate",1,false],["Needs changes",2,true]]);
  expect(lineage.versions[1].reviews).toEqual([lineage.reviews[1].reviewId]);
});

it("treats an evidence cadence shorter than the control as the validity basis",async()=>{
  const control = await db.put("controls",{title:"Quarterly scan","Cadence days":"90"});
  await upload(cleanPdf(),{title:"Scan output",Control:control,"Cadence days":"10"});
  const [row] = await list();
  expect(row).toMatchObject({cadenceDays:10,freshnessBasis:"evidence",basisControl:null});
  expect(Date.parse(row.expiresAt) - Date.parse(row.freshnessStart)).toBe(10 * 86400000);
});
