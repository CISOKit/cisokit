/**
 * Exercise Express authorization and workflow transitions.
 * Fixtures replace persistence, identity resolution and object storage.
 */
import { beforeAll, beforeEach, afterAll, it, expect, describe, vi } from "vitest";
import { readZip } from "./audit-pack.mjs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { seal, open } from "./crypto.mjs";
import { testAddress } from "./test-address.mjs";
import { sections, optionalChoices } from "./model.mjs";
import { overviewLayout, mitigatingControls, bulkChanges, timelineWindow, preferenceId, playbookSteps, playbookTick, progressId, LAYOUT_LIMIT } from "./interactivity.mjs";

// Real Express routes on loopback. Persistence, storage and collectors are fixtures.
const tenant=randomUUID(), key=randomBytes(32), objects=new Map(), rows=new Map(), sessions=new Map();
const bucket=kind=>rows.get(kind) ?? rows.set(kind,new Map()).get(kind);
const db={
  policies:{evaluate:vi.fn(async ([row])=>[{decision:row.result==="Passed"?"pass":"fail"}])},
  reserveLogin:async()=>true,
  resetLogin:async()=>{},
  list:async kind=>[...bucket(kind).values()],
  lockRecord:async (kind,id)=>bucket(kind).get(id) ?? null,
  put:async (kind,data,id=randomUUID())=>{
    bucket(kind).set(id,{...data,id,updated:new Date()});
    return id;
  },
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
  tx:async work=>work({query:async (sql,args)=>({rows:[await db.lockRecord(
    ...(sql.includes("kind='vendors'") ? ["vendors",args[0]] : args))]})}),
}));
vi.mock("./runtime.mjs",()=>({collectorContext:()=>({})}));
vi.mock("./monitor.mjs",()=>({collect:async()=>{}}));
vi.mock("./storage.mjs",()=>({
  check:async()=>{},inspect:async()=>null,
  upload:async (ring,id,bytes)=>objects.set(id,seal(key,[tenant,"objects",id,1],bytes)),
  download:async (ring,id)=>open(key,[tenant,"objects",id,1],objects.get(id)),
}));
// Directory roles come from the synthetic address local part.
vi.mock("./auth.mjs",async original=>({...await original(),
  roleFor:async (env,store,email)=>email.split("@")[0]}));

let server, app, base, origin;
const sid={auditor:randomUUID(),guest:randomUUID(),admin:randomUUID(),editor:randomUUID(),viewer:randomUUID()};
const as=role=>"sid="+sid[role];
beforeAll(async()=>{
  server=createServer((req,res)=>app(req,res)).listen(0,"127.0.0.1");
  await once(server,"listening");
  origin="http://127.0.0.1:"+server.address().port;
  base=origin+"/api/";
  vi.stubEnv("PUBLIC_ORIGIN",origin);
  vi.stubEnv("SAMPLE_WORKSPACE","off");
  vi.stubEnv("TRUST_CRM_URL","");
  vi.stubEnv("SSO_PROVIDER","local");
  vi.stubEnv("ADMIN_HASH",["s1",randomBytes(16).toString("hex"),randomBytes(32).toString("hex")].join(":"));
});
beforeEach(async()=>{
  const {createApi}=await import("./api.mjs");
  app=await createApi();
  rows.clear();
  objects.clear();
  sessions.clear();
  for (const role of ["auditor","guest"]) await db.remember("session",sid[role],{email:testAddress(role)});
  await db.remember("session",sid.admin,{local:true});
  await db.remember("session",sid.editor,{email:testAddress("editor")});
  await db.remember("session",sid.viewer,{email:testAddress("viewer")});
});
afterAll(async()=>{
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve=>server.close(resolve));
});
async function call(path,{body,method=body===undefined?"GET":"POST",cookie=as("admin"),status=200}={}) {
  const response=await fetch(base+path,{method,headers:{origin,cookie,"content-type":"application/json"},
    body:body===undefined?undefined:JSON.stringify(body)});
  expect(response.status,method+" "+path).toBe(status);
  return response.headers.get("content-type")?.includes("json") ? response.json() : null;
}
const save=async (kind,row)=>(await call("data/"+kind,{body:row})).id;
const control=()=>save("controls",{title:"Synthetic control",Owner:"Team","Test result":"Not run",Status:"Open","Cadence days":"30"});

describe("Evidence Vault", () => {
  const file = Buffer.from("report").toString("base64");
  const vault = "evidence-vault";
  const bulk = body => call("evidence/bulk", {cookie:as("editor"),body});
  it("archives only unlocked records and restores the same versions and links", async () => {
    const id = await save(vault,{title:"Working",file,links:[await control()]});
    const stored = await db.put(vault,{locked:true});
    const accepted = await db.put(vault,{title:"Accepted"});
    await db.put("auditor",{Status:"Accepted",evidenceId:accepted});
    const sampled = await db.put(vault,{title:"Sample"});
    const audit = await db.put("audits",{closedAt:new Date()});
    await db.put("audit-samples",{audit,selected:[sampled]});
    const ids = [id,stored,accepted,sampled];
    const versions = await call("data/evidence-versions"), links = await db.list("evidence-mapping");
    const before = await db.list(vault);
    const {results} = await bulk({action:"archive",ids});
    expect(results.map(r=>r.status)).toEqual(["saved","locked","locked","locked"]);
    expect((await db.list(vault)).slice(1)).toEqual(before.slice(1));
    expect((await call("data/"+vault)).map(r=>r.id)).toEqual(ids.slice(1));
    expect((await call("data/"+vault+"?archived=1")).map(r=>r.id)).toEqual([id]);
    expect(await call("data/evidence-mapping")).toEqual([]);
    expect((await call("data/evidence-mapping?archived=1")).map(r=>r.id)).toEqual(links.map(r=>r.id));
    const events = await db.list("events");
    expect(events).toContainEqual(expect.objectContaining({action:"archive",record:id,actor:testAddress("editor")}));
    expect(events.filter(e=>e.action==="archive-skipped" && e.reason==="locked").map(e=>e.record)).toEqual(ids.slice(1));
    expect((await bulk({action:"unarchive",ids:[id]})).results[0].status).toBe("saved");
    expect(await call("data/"+vault+"?archived=1")).toEqual([]);
    expect(await db.list("events")).toContainEqual(expect.objectContaining({action:"unarchive",record:id,actor:testAddress("editor")}));
    expect(await call("data/evidence-versions")).toEqual(versions);
    expect(await db.list("evidence-mapping")).toEqual(links);
    expect(await db.list("history")).toContainEqual(expect.objectContaining({previous:before[0]}));
  });
  it("preserves prior tests but rejects archived evidence on new manual and assigned tests",async()=>{
    const id = await control(), evidenceId = await save(vault,{title:"Report",file});
    const path = "controls/"+id+"/", body = {result:"Passed",note:"Verified",evidenceId};
    await call(path+"test",{body});
    const before = await db.list("control-tests");
    expect(before[0].evidenceId).toBe(evidenceId);
    expect((await bulk({action:"archive",ids:[evidenceId]})).results[0].status).toBe("saved");
    await call(path+"test",{body,status:400});
    const run = {owner:"Owner",dueDate:"2030-01-01",status:"Scheduled",evidenceId};
    await call(path+"runs",{body:run,status:400});
    expect(await db.list("control-tests")).toEqual(before);
    await bulk({action:"unarchive",ids:[evidenceId]});
    await call(path+"runs",{body:run});
  });
  it("rejects stale selections and never archives a replacement through its prior ID",async()=>{
    const id = await save(vault,{title:"Old",file});
    const before = await db.lockRecord(vault,id);
    const expected = {[id]:{updated:before.updated,revision:"obsolete"}};
    expect((await bulk({action:"archive",ids:[id],expected})).results[0].status).toBe("changed");
    const next = await save(vault,{title:"Current",file});
    await db.put(vault,{...before,supersededBy:next},id);
    expect((await bulk({action:"archive",ids:[id]})).results[0].status).toBe("locked");
    await call("evidence/zip",{body:{ids:[next,id]},status:404});
    expect(await call("data/"+vault+"?archived=1")).toEqual([]);
    expect((await call("data/"+vault)).map(row=>row.id)).toEqual([next]);
  });
  it("rejects outside downloads, unauthorized moves and IDs outside the tenant vault", async () => {
    const id = await save(vault,{title:"Report",file});
    for (const role of ["viewer","guest","auditor"]) {
      for (const action of ["archive","unarchive"])
        await call("evidence/bulk",{cookie:as(role),body:{ids:[id],action},status:403});
      if (role !== "viewer") await call("evidence/zip",{cookie:as(role),body:{ids:[id]},status:403});
    }
    const foreign = randomUUID();
    objects.set(foreign,seal(key,[randomUUID(),"objects",foreign,1],Buffer.from("private")));
    await call("evidence/zip",{body:{ids:[id,foreign]},status:404});
    const wrongTenant = await db.put(vault,{title:"Wrong scope",object:foreign});
    expect(await call("evidence/zip",{body:{ids:[id,wrongTenant]},status:500})).toEqual({error:"Request failed"});
    expect((await bulk({action:"archive",ids:[foreign]})).results[0].status).toBe("missing");
    expect(await db.list("events")).not.toContainEqual(expect.objectContaining({action:"download-zip"}));
  });
  it("packages only requested attachments with unique safe names and verified hashes", async () => {
    const ids = [];
    for (const title of ["First","Second","Excluded"]) ids.push(await save(vault,{title,file}));
    for (const id of ids) bucket(vault).get(id).filename = "../../CON.txt";
    const response = await fetch(base+"evidence/zip",{method:"POST",headers:{origin,cookie:as("viewer"),"content-type":"application/json"},
      body:JSON.stringify({ids:[ids[0],ids[0],ids[1]]})});
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toMatch(/^application\/zip/);
    const bytes = Buffer.from(await response.arrayBuffer());
    const zip = readZip(bytes);
    // Local headers alone do not prove that a ZIP reader can locate all entries.
    const end = bytes.length - 22;
    expect(bytes.readUInt32LE(end)).toBe(0x06054b50);
    expect(bytes.readUInt16LE(end+10)).toBe(3);
    let offset = bytes.readUInt32LE(end+16);
    expect(offset + bytes.readUInt32LE(end+12)).toBe(end);
    for (const name of Object.keys(zip)) {
      expect(bytes.readUInt32LE(offset)).toBe(0x02014b50);
      const local = bytes.readUInt32LE(offset+42);
      expect(bytes.readUInt32LE(local)).toBe(0x04034b50);
      const length = bytes.readUInt16LE(offset+28);
      expect(bytes.subarray(offset+46,offset+46+length).toString()).toBe(name);
      expect(bytes.subarray(local+30,local+30+length).toString()).toBe(name);
      offset += 46 + length + bytes.readUInt16LE(offset+30) + bytes.readUInt16LE(offset+32);
    }
    expect(offset).toBe(end);
    const manifest = JSON.parse(zip["manifest.json"]);
    expect(manifest.map(f=>f.id)).toEqual(ids.slice(0,2));
    expect(Object.keys(zip)).toHaveLength(3);
    for (const entry of manifest) {
      expect(entry.name).not.toMatch(/[/\\]|\.\./);
      expect(zip[entry.name].toString()).toBe("report");
      expect(entry.sha256).toBe(createHash("sha256").update("report").digest("hex"));
    }
    expect(await db.list("events")).toContainEqual(expect.objectContaining({action:"download-zip",records:ids.slice(0,2)}));
    bucket(vault).get(ids[0]).digest = "wrong";
    await call("evidence/zip",{body:{ids},status:409});
    await call("evidence/zip",{body:{ids:Array(501).fill(ids[0])},status:413});
  });
  it("keeps long names safe when truncation lands on a period",async()=>{
    const id = await save(vault,{title:"Long name",file});
    bucket(vault).get(id).filename = "a".repeat(91)+".extra-long-suffix.txt";
    const response = await fetch(base+"evidence/zip",{method:"POST",headers:{origin,cookie:as("admin"),"content-type":"application/json"},
      body:JSON.stringify({ids:[id]})});
    expect(response.status).toBe(200);
    const zip = readZip(Buffer.from(await response.arrayBuffer()));
    expect(Object.keys(zip)).toEqual(["001-"+"a".repeat(91)+".txt","manifest.json"]);
  });
  it("bounds ZIP bytes even with a small selection and refuses empty downloads", async () => {
    const empty = await db.put(vault,{title:"Description"});
    await call("evidence/zip",{body:{ids:[empty]},status:422});
    const object = randomUUID();
    objects.set(object,seal(key,[tenant,"objects",object,1],Buffer.alloc(4000000,65)));
    const ids = await Promise.all(Array.from({length:9}, () => db.put(vault,{title:"Large",object})));
    await call("evidence/zip",{body:{ids},status:413});
    expect(await db.list("events")).toEqual([]);
  });
  it("checks content, declared type and size on create, direct update and version routes", async () => {
    const id = await save(vault,{title:"Original",file});
    const before = await db.lockRecord(vault,id);
    for (const payload of [
      {file,filename:"launch.cmd. "}, {file,mimeType:"application/x-executable"},
      {file:Buffer.from("#!/bin/sh\nexit").toString("base64"),filename:"report.txt"},
      {file:Buffer.from([0x4d,0x5a,0,1]).toString("base64")},
      {file:Buffer.from([0xff,0,0,1]).toString("base64")}, {file:file+"="},
    ]) {
      for (const record of [{},{id}])
        await call("data/"+vault,{body:{...record,title:"Bad",...payload},status:400});
      await call("evidence/"+id+"/version",{body:payload,status:400});
    }
    await call("evidence/"+id+"/version",{body:{file:Buffer.alloc(25 * 1024 * 1024 + 1,65).toString("base64")},status:400});
    expect(await db.list(vault)).toEqual([before]);
    expect(objects.size).toBe(1);
  });
  it("protects closed sample pins and both ends of a mapping change", async () => {
    const Control = await control();
    const id = await save(vault,{title:"Pinned",file,links:[Control]});
    const draft = await save(vault,{title:"Draft",file});
    const audit = await db.put("audits",{title:"Audit"});
    await db.put("audit-samples",{audit,mode:"files",selected:[id]});
    await call("audits/"+audit+"/close",{body:{}});
    const [mapping] = await db.list("evidence-mapping");
    await call("data/evidence-mapping",{body:{...mapping,Evidence:draft},status:409});
    await call("data/"+vault,{body:{id,title:"Changed",links:[]},status:409});
    expect((await bulk({action:"delete",ids:[id]})).results).toEqual([{id,status:"locked"}]);
    expect(await db.list("events")).toContainEqual(expect.objectContaining({record:id,action:"delete-skipped",reason:"locked"}));
    expect(await db.list("evidence-mapping")).toEqual([mapping]);
    expect((await call("data/"+vault)).find(row=>row.id===id).locked).toBe(true);
  });
  it("rejects stale edits, unavailable controls and duplicate links without changing the record", async () => {
    const id = await save(vault,{title:"Report",file});
    const {revision,updated} = await db.lockRecord(vault,id);
    await bulk({action:"reassign",ids:[id],Owner:"New owner"});
    const stale = await bulk({action:"delete",ids:[id],expected:{[id]:{revision,updated}}});
    expect(stale.results).toEqual([{id,status:"changed"}]);
    const Control = await control();
    for (const path of ["data/"+vault,"evidence/"+id+"/version"]) {
      await call(path,{body:{id,title:"Stale",expectedRevision:revision},status:409});
      await call(path,{body:{id,title:"Bad link",links:[randomUUID()]},status:400});
      await call(path,{body:{id,title:"Duplicate",links:[Control,Control]},status:400});
    }
    await call("evidence/bulk",{body:{ids:[id],action:"link",Control:randomUUID()},status:400});
    expect(await db.list(vault)).toMatchObject([{id,title:"Report",Owner:"New owner"}]);
    expect(await db.list("evidence-mapping")).toEqual([]);
  });
  it("queues files independently and continues after validation and upload failures", async () => {
    const {queueFiles,saveQueue} = await import("../src/lib/evidence-upload.ts");
    const items = queueFiles([new File(["a"],"one.txt"),new File([new Uint8Array(25 * 1024 * 1024 + 1)],"large"),
      new File(["bad"],"run.exe"),new File(["b"],"broken"),new File(["c"],"last.csv")]);
    const Control = await control();
    const states = [];
    const summary = await saveQueue(items, async attachment => {
      if (attachment.name === "broken") throw Error("Read failed");
      await save(vault,{title:attachment.name, Owner:"Team", Control, file:Buffer.from(await attachment.arrayBuffer()).toString("base64")});
    }, items => states.push(items.map(i => i.status)));
    expect(states[0]).toEqual(["uploading","failed","failed","queued","queued"]);
    expect(states.at(-1)).toEqual(["saved","failed","failed","failed","saved"]);
    expect(summary).toMatch(/2 files saved, 3 failed: Too large.*Executable.*Read failed/);
    expect((await db.list(vault)).map(f => f.Control)).toEqual([Control,Control]);
    await call("data/"+vault,{body:{title:"Too big",file:Buffer.alloc(25 * 1024 * 1024 + 1).toString("base64")},status:400});
    await call("data/"+vault,{body:{title:"Binary",file,filename:"run.EXE"},status:400});
  });
  it("edits fields, updates deadlines and removes only deselected links", async () => {
    const Control = await control(), other = await control();
    const id = await save(vault,{title:"Draft",file,Control,links:[other]});
    const original = await db.lockRecord(vault,id);
    await call("data/"+vault,{body:{id,title:"Stale",links:[],expectedLinks:[]},status:409});
    expect(await db.list("evidence-mapping")).toHaveLength(1);
    await save(vault,{id,title:"Edited",Description:"Details",Owner:"Team",Tags:"review","Cadence days":"7",Control:other,links:[Control],
      expectedUpdated:original.updated,expectedLinks:[other]});
    const [edited] = await call("data/"+vault);
    expect(edited).toMatchObject({title:"Edited",Owner:"Team",Description:"Details",Tags:"review",Control:other,object:original.object});
    expect(Date.parse(edited.expiresAt)-Date.parse(original.uploadedAt)).toBe(7*86400000);
    expect((await db.list("evidence-mapping")).map(m => m.Control)).toEqual([Control]);
    expect(await db.list("events")).toContainEqual(expect.objectContaining({record:id,action:"update"}));
  });
  it("protects accepted records, preserves sealed history and versions edits and replacements", async () => {
    const Control = await control();
    const id = await save(vault,{title:"Accepted",Owner:"Original",file,links:[Control]});
    const original = await db.lockRecord(vault,id);
    await db.put("auditor",{Status:"Accepted",evidenceId:id,objectId:original.object});
    await call("data/"+vault,{body:{id,title:"Overwrite",file},status:409});
    await call("data/evidence-mapping",{body:{title:"Changed",Evidence:id,Control},status:409});
    const edit = await call("evidence/"+id+"/version",{body:{Owner:"New",Tags:"review"}});
    expect(edit.version).toBe(2);
    expect(await db.lockRecord(vault,id)).toMatchObject({Owner:"Original",object:original.object,digest:original.digest});
    const current = await db.lockRecord(vault,edit.id);
    expect(current).toMatchObject({Owner:"New",uploadedAt:original.uploadedAt,digest:original.digest});
    expect(current.object).not.toBe(original.object);
    expect(await db.list("evidence-mapping")).toHaveLength(2);
    await db.put(vault,{...current,"Review state":"Approved"},edit.id);
    const replacement = await call("evidence/"+edit.id+"/version",{body:{file:Buffer.from("next").toString("base64")}});
    expect(replacement.version).toBe(3);
    expect((await call("data/evidence-versions")).filter(v => v.Evidence === replacement.id)).toHaveLength(3);
    expect((await db.list("events")).filter(e => e.kind === vault).map(e => e.action)).toEqual(["create","version","update","version","replace"]);
  });
  it("honors the stored lock flag and reseals changed written evidence", async () => {
    const id = await save(vault,{title:"Statement",Description:"Observed",form:"attestation"});
    const first = await db.lockRecord(vault,id);
    await bulk({action:"reassign",ids:[id],Owner:"Operations"});
    const updated = await db.lockRecord(vault,id);
    expect(updated.digest).not.toBe(first.digest);
    await db.put(vault,{...updated,locked:true},id);
    await call("data/"+vault,{body:{id,title:"Changed",file},status:409});
    expect((await bulk({action:"delete",ids:[id]})).results[0].status).toBe("locked");
    const next = await call("evidence/"+id+"/version",{body:{Description:"Corrected",form:"attestation"}});
    expect((await db.lockRecord(vault,id)).digest).toBe(updated.digest);
    expect(await db.lockRecord(vault,next.id)).toMatchObject({Description:"Corrected",form:"attestation",Owner:"Operations"});
  });
  it("skips audit locks and returns individual bulk outcomes with audit events", async () => {
    const Control = await control();
    const id = await save(vault,{title:"Draft",file});
    const locked = await save(vault,{title:"Audit",file});
    const Audit = await db.put("audits",{closedAt:new Date().toISOString()});
    await db.put("auditor",{Audit,evidenceId:locked});
    const ids = [locked,id,"bad",randomUUID(),id];
    for (const action of ["reassign","link","delete"]) {
      const {results} = await bulk({action,Owner:"Team",Control,ids});
      expect(results.map(r => r.status)).toEqual(["locked","saved","invalid","missing","invalid"]);
      if (action === "reassign") expect((await db.lockRecord(vault,id)).Owner).toBe("Team");
      if (action === "link") expect(await db.list("evidence-mapping")).toMatchObject([{Control,Evidence:id}]);
    }
    expect(await db.list("evidence-mapping")).toEqual([]);
    expect(await db.lockRecord(vault,id)).toBeNull();
    expect(await db.lockRecord(vault,locked)).toMatchObject({title:"Audit",Owner:""});
    expect((await db.list("events")).map(e => e.action)).toEqual(expect.arrayContaining(["delete-skipped","delete","reassign","link"]));
    expect((await bulk({action:"delete",ids:[locked]})).results[0].status).toBe("locked");
  });
  it.each(["viewer","auditor","guest"])("denies evidence mutations for %s", async role => {
    const id = await save(vault,{title:"Draft",file});
    const cookie = as(role);
    for (const action of ["delete","link","reassign"])
      await call("evidence/bulk",{cookie,body:{ids:[id],action},status:403});
    for (const path of ["data/"+vault,"data/evidence-mapping","evidence/"+id+"/version"])
      await call(path,{cookie,body:{title:"Changed",file,id},status:403});
    expect((await db.lockRecord(vault,id)).title).toBe("Draft");
  });
});

describe("route guards", ()=>{
  it("mounts after the session gate and names a role check on every route", ()=>{
    const api=readFileSync(new URL("./api.mjs",import.meta.url),"utf8").replace(/\r/g,"");
    const gate=api.indexOf("app.use((req, res, next) => (req.user ? next() : res.sendStatus(401)))");
    expect(gate).toBeGreaterThan(0);
    expect(api.indexOf("mountInteractivity(app")).toBeGreaterThan(gate);
    const source=readFileSync(new URL("./interactivity.mjs",import.meta.url),"utf8").replace(/\r/g,"");
    const routes=[...source.matchAll(/app\.(get|post|put|patch|delete|all)\(\s*"([^"]+)"/g)];
    expect(routes.map(m=>m[1]+" "+m[2]).sort()).toEqual([
      "get /api/controls/:id/playbook-progress","get /api/controls/:id/timeline","get /api/history/:kind/:id",
      "get /api/preferences/overview-layout","patch /api/controls/:id/playbook-progress","post /api/actions/from-gap",
      "post /api/bulk/:kind","post /api/controls/:id/runs","post /api/controls/:id/test","put /api/controls/:id/playbook-progress",
      "put /api/preferences/overview-layout"]);
    for (const m of routes)
      expect(source.slice(m.index,m.index+200),m[2]).toMatch(/staffOnly|writer\(/);
  });
});

describe("model keys", ()=>{
  it("adds the optional risk and auditor fields without renaming existing keys", ()=>{
    expect(sections.risks).toContain("Mitigating controls");
    expect(sections.risks.slice(0,9)).toEqual(["Risk register","Owner","Treatment","Response","Likelihood","Impact",
      "Residual likelihood","Residual impact","Review date"]);
    expect(sections.auditor).toContain("Due date");
    expect(sections.auditor.slice(0,8)).toEqual(["Auditor Portal","Auditor email","Audit","Evidence request","Sample",
      "Method","Response","Status"]);
    expect(optionalChoices).not.toContain("Mitigating controls");
  });
  it("normalizes mitigating controls and rejects unknown IDs", ()=>{
    const a=randomUUID(), b=randomUUID();
    const known=[{id:a},{id:b}];
    expect(mitigatingControls("",known)).toBe("");
    expect(mitigatingControls(" "+a+" ,"+b+","+a+",",known)).toBe(a+", "+b);
    expect(mitigatingControls(a+","+randomUUID(),known)).toBeNull();
  });
  it("saves risks with mitigating controls and auditor requests with a due date", async()=>{
    const id=await control();
    const risk={title:"Synthetic risk",Owner:"Team",Likelihood:"High",Impact:"Medium",Response:"Accept",Treatment:"Exception"};
    await call("data/risks",{body:{...risk,"Mitigating controls":randomUUID()},status:400});
    await save("risks",{...risk,"Mitigating controls":id+", "+id});
    expect((await call("data/risks"))[0]["Mitigating controls"]).toBe(id);
    await save("risks",{...risk,title:"Legacy risk"});
    const audit=await save("audits",{title:"Synthetic audit","Auditor email":testAddress("auditor"),Control:id});
    const request={title:"Synthetic request",Audit:audit,"Auditor email":testAddress("auditor"),Status:"Open"};
    await call("data/auditor",{body:{...request,"Due date":"2099-13-01"},status:400});
    await save("auditor",{...request,"Due date":"2099-01-31"});
    await save("auditor",{...request,title:"Undated request"});
    expect((await call("data/auditor")).map(r=>r["Due date"]).sort()).toEqual(["","2099-01-31"]);
  });
});

describe("overview layout preferences", ()=>{
  it("validates the layout shape and size", ()=>{
    expect(overviewLayout({version:1,widgets:[{id:"readiness",visible:true}]})).toEqual({version:1,widgets:[{id:"readiness",visible:true}]});
    for (const bad of [null,[],{version:2,widgets:[]},{version:1},{version:1,widgets:[{id:"a",visible:"yes"}]},
      {version:1,widgets:[{id:"a",visible:true},{id:"a",visible:false}]},{version:1,widgets:[{id:"A B",visible:true}]},
      {version:1,widgets:[],extra:1},{version:1,widgets:[{id:"a",visible:true,order:1}]}])
      expect(overviewLayout(bad)).toBeNull();
    const big={version:1,widgets:Array.from({length:60},(_,i)=>({id:"w".repeat(60)+i,visible:true}))};
    expect(JSON.stringify(big).length).toBeGreaterThan(LAYOUT_LIMIT);
    expect(overviewLayout(big)).toBeNull();
    expect(preferenceId("A@example.test","x")).toBe(preferenceId("a@example.test","x"));
  });
  it("stores one layout per user for staff and refuses outside roles", async()=>{
    expect(await call("preferences/overview-layout")).toEqual({version:1,widgets:[]});
    const layout={version:1,widgets:[{id:"readiness",visible:false},{id:"trend",visible:true}]};
    expect(await call("preferences/overview-layout",{method:"PUT",body:layout,cookie:as("viewer")})).toEqual(layout);
    await call("preferences/overview-layout",{method:"PUT",body:{...layout,widgets:[]},cookie:as("viewer")});
    expect(await call("preferences/overview-layout",{cookie:as("viewer")})).toEqual({version:1,widgets:[]});
    expect(await call("preferences/overview-layout",{cookie:as("editor")})).toEqual({version:1,widgets:[]});
    expect(await call("data/preferences",{status:404})).toMatchObject({code:"missing-record"});
    await call("preferences/overview-layout",{method:"PUT",body:{version:1,widgets:"x"},status:400});
    const huge={version:1,widgets:Array.from({length:60},(_,i)=>({id:"w".repeat(60)+i,visible:true}))};
    await call("preferences/overview-layout",{method:"PUT",body:huge,status:413});
    await db.remember("session","f".repeat(64),{email:testAddress("guest")});
    await call("preferences/overview-layout",{cookie:"sid="+"f".repeat(64),status:403});
  });
});

describe("playbook checklist progress", ()=>{
  it("validates step lists and single ticks", ()=>{
    expect(playbookSteps({done:["a","b","a"]})).toEqual(["a","b"]);
    expect(playbookSteps({version:1,done:[]})).toEqual([]);
    for (const bad of [null,[],{},{done:"a"},{done:["A B"]},{done:[1]},{done:[],x:1},{version:2,done:[]},
      {done:Array.from({length:65},(_,i)=>"s"+i)}])
      expect(playbookSteps(bad)).toBeNull();
    expect(playbookTick({step:"owner",done:true})).toEqual({step:"owner",done:true});
    for (const bad of [null,{step:"owner"},{step:"Owner!",done:true},{step:"a",done:"yes"},{step:"a",done:true,x:1}])
      expect(playbookTick(bad)).toBeNull();
    expect(progressId("x")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("stores team ticks per control in the tenant store and keeps outside roles out", async()=>{
    const id=await control();
    const path="controls/"+id+"/playbook-progress";
    expect(await call(path)).toMatchObject({version:1,control:id,done:[]});
    expect((await call(path,{method:"PUT",body:{done:["owner","evidence"]},cookie:as("editor")})).done).toEqual(["owner","evidence"]);
    expect((await call(path,{method:"PATCH",body:{step:"test",done:true}})).done).toEqual(["owner","evidence","test"]);
    expect((await call(path,{method:"PATCH",body:{step:"owner",done:false}})).done).toEqual(["evidence","test"]);
    const saved=await call(path,{cookie:as("viewer")});
    expect(saved.done).toEqual(["evidence","test"]);
    expect(saved.updatedBy).toBe("Operator");
    expect([...bucket("playbook-progress").keys()]).toEqual([progressId(id)]);
    expect((await db.list("events")).filter(e=>e.action==="checklist")).toHaveLength(3);
    await call(path,{method:"PUT",body:{done:[]},cookie:as("viewer"),status:403});
    await call(path,{method:"PATCH",body:{step:"x",done:true},cookie:as("viewer"),status:403});
    await call(path,{method:"PUT",body:{done:"x"},status:400});
    await call("controls/"+randomUUID()+"/playbook-progress",{status:404});
    await call("controls/"+randomUUID()+"/playbook-progress",{method:"PUT",body:{done:[]},status:404});
    expect(await call("data/playbook-progress",{status:404})).toMatchObject({code:"missing-record"});
    await db.remember("session","e".repeat(64),{email:testAddress("guest")});
    await call(path,{cookie:"sid="+"e".repeat(64),status:403});
  });
});

describe("manual control tests", ()=>{
  it("records a reviewed manual result with an event and updates the control", async()=>{
    const id=await control();
    const evidence=await save("evidence-vault",{title:"Synthetic evidence",Owner:"Team",Description:"Synthetic",Control:id,file:Buffer.from("x").toString("base64")});
    await call("controls/"+id+"/test",{body:{result:"Passed",note:"  "},status:400});
    await call("controls/"+id+"/test",{body:{result:"Error",note:"Ran it"},status:400});
    await call("controls/"+id+"/test",{body:{result:"Passed",note:"Ran it",evidenceId:randomUUID()},status:400});
    await call("controls/"+id+"/test",{body:{result:"Passed",note:"Ran it"},cookie:as("viewer"),status:403});
    await call("controls/"+randomUUID()+"/test",{body:{result:"Passed",note:"Ran it"},status:404});
    const {at}=await call("controls/"+id+"/test",{body:{result:"Failed",note:"Sample missing",evidenceId:evidence},cookie:as("editor")});
    const [test]=await call("data/control-tests");
    expect(test).toMatchObject({control:id,result:"Failed",note:"Sample missing",evidenceId:evidence,source:"manual",
      recordedBy:testAddress("editor"),recordedAt:at});
    expect((await call("data/controls"))[0]).toMatchObject({"Test result":"Failed","Last tested":at});
    const events=await call("data/events");
    expect(events.find(e=>e.action==="test")).toMatchObject({kind:"controls",record:id,reviewer:testAddress("editor"),at});
  });
});

describe("bulk edits", ()=>{
  it("validates set fields per kind", ()=>{
    expect(bulkChanges("controls",{Owner:" Team ","Cadence days":"90"})).toEqual({Owner:"Team","Cadence days":"90"});
    expect(bulkChanges("controls",{"Due date":"2099-01-01"})).toBeNull();
    expect(bulkChanges("actions",{"Due date":"2099-02-30"})).toBeNull();
    expect(bulkChanges("access",{Decision:"Maybe"})).toBeNull();
    expect(bulkChanges("controls",{})).toBeNull();
    expect(bulkChanges("controls",{title:"x"})).toBeNull();
    expect(bulkChanges("risks",{Owner:"x"})).toBeNull();
  });
  it("updates every record atomically with history and one event each", async()=>{
    const ids=[await control(),await control()];
    await call("bulk/controls",{body:{ids,set:{Owner:"Platform"}},cookie:as("viewer"),status:403});
    await call("bulk/risks",{body:{ids,set:{Owner:"Platform"}},status:404});
    await call("bulk/controls",{body:{ids:[...ids,randomUUID()],set:{Owner:"Platform"}},status:404});
    expect((await call("data/controls")).every(c=>c.Owner==="Team")).toBe(true);
    await call("bulk/controls",{body:{ids:[ids[0],ids[0]],set:{Owner:"Platform"}},status:400});
    expect(await call("bulk/controls",{body:{ids,set:{Owner:"Platform","Cadence days":"90"}},cookie:as("editor")})).toEqual({updated:2});
    expect((await call("data/controls")).map(c=>[c.Owner,c["Cadence days"],c.title])).toEqual(
      [["Platform","90","Synthetic control"],["Platform","90","Synthetic control"]]);
    const events=(await call("data/events")).filter(e=>e.action==="bulk-update");
    expect(events.map(e=>e.record).sort()).toEqual([...ids].sort());
    // History is not a readable API kind (policy.mjs readable), so inspect the fixture store.
    expect((await db.list("history")).filter(h=>h.kind==="controls")).toHaveLength(2);
  });
  it("raises a removal action when access is bulk rejected", async()=>{
    const id=await save("access",{title:"Synthetic account",Reviewer:"Team",Account:"sample",System:"Payroll",Decision:"Pending"});
    await call("bulk/access",{body:{ids:[id],set:{Decision:"Rejected"}}});
    expect(await call("data/actions")).toMatchObject([{access:id,Status:"Open"}]);
  });
});

describe("actions from gaps", ()=>{
  it("links the gap, requires a due date and dedupes open actions per control", async()=>{
    const id=await control();
    const gap={control:id,title:"Upload missing evidence",Owner:"Team","Due date":"2099-01-01"};
    await call("actions/from-gap",{body:gap,cookie:as("viewer"),status:403});
    await call("actions/from-gap",{body:{...gap,"Due date":""},status:400});
    await call("actions/from-gap",{body:{...gap,control:randomUUID()},status:400});
    await call("actions/from-gap",{body:{title:"x",Owner:"Team","Due date":"2099-01-01"},status:400});
    const first=await call("actions/from-gap",{body:gap,cookie:as("editor")});
    expect(first.duplicate).toBe(false);
    expect(await call("actions/from-gap",{body:{...gap,title:"Again"}})).toEqual({id:first.id,duplicate:true});
    const [action]=await call("data/actions");
    expect(action).toMatchObject({control:id,title:"Upload missing evidence",Status:"Open"});
    await save("actions",{...action,Status:"Complete"});
    expect((await call("actions/from-gap",{body:gap})).duplicate).toBe(false);
    const [saved]=(await call("data/actions")).filter(a=>a.Status==="Complete");
    expect(saved.control).toBe(id);
  });
});

describe("record history and control timeline", ()=>{
  it("projects events for one record to staff only", async()=>{
    const id=await control();
    await call("bulk/controls",{body:{ids:[id],set:{Owner:"Platform"}},cookie:as("editor")});
    const history=await call("history/controls/"+id,{cookie:as("viewer")});
    expect(history.map(h=>h.action)).toEqual(expect.arrayContaining(["create","bulk-update"]));
    for (const row of history) expect(Object.keys(row).sort()).toEqual(["action","actor","when"]);
    expect(history.find(h=>h.action==="bulk-update").actor).toBe(testAddress("editor"));
    await call("history/controls/"+randomUUID(),{status:404});
    await call("history/nothing/"+id,{status:404});
  });
  it("returns tests and evidence versions inside the window", async()=>{
    const id=await control();
    const evidence=await save("evidence-vault",{title:"Synthetic evidence",Owner:"Team",Description:"Synthetic",Control:id,file:Buffer.from("x").toString("base64")});
    await call("controls/"+id+"/test",{body:{result:"Passed",note:"Ran it"}});
    await db.put("control-tests",{title:"Old",control:id,result:"Failed",at:"2001-01-01T00:00:00.000Z"});
    const today=new Date().toISOString().slice(0,10);
    const timeline=await call("controls/"+id+"/timeline?from="+today+"&to="+today,{cookie:as("viewer")});
    expect(timeline).toMatchObject({control:id,from:today,to:today});
    expect(timeline.tests).toMatchObject([{result:"Passed",source:"manual",note:"Ran it"}]);
    expect(timeline.evidence).toMatchObject([{evidence,version:1,form:"file"}]);
    const old=await call("controls/"+id+"/timeline?from=2001-01-01&to=2001-01-01");
    expect(old.tests).toMatchObject([{result:"Failed",source:"automated"}]);
    expect(old.evidence).toEqual([]);
    await call("controls/"+id+"/timeline?from=2002-01-01&to=2001-01-01",{status:400});
    await call("controls/"+randomUUID()+"/timeline",{status:404});
    expect(timelineWindow({to:"2020-12-31"})).toMatchObject({from:"2020-01-01",to:"2020-12-31"});
    expect(timelineWindow({from:["2020-01-01"]})).toBeNull();
  });
});


describe("audit evidence locks", () => {
  it("closes an audit and blocks subsequent edits", async () => {
    const id = await db.put("audits", {title:"Review", Control:"control", "Auditor email":testAddress("auditor")});
    await call("audits/" + id + "/close", {body:{}});
    expect((await db.list("audits"))[0].closedAt).toBeTruthy();
    await call("audits/" + id + "/close", {body:{}, status:409});
    await call("data/audits", {body:{id,title:"Review",Control:"control","Auditor email":testAddress("auditor")}, status:400});
  });
  it("blocks approved requests and forks of a new evidence version", async () => {
    const audit = await db.put("audits", {title:"Review"});
    const evidence = await db.put("evidence-vault", {title:"Evidence", form:"file", object:"old", digest:"old-digest"});
    const request = await db.put("auditor", {title:"Request", Audit:audit, evidenceId:evidence, Status:"Approved"});
    await call("auditor/" + request + "/respond", {body:{Response:"change"}, status:409});
    const result = await call("evidence/" + evidence + "/version", {body:{file:Buffer.from("new").toString("base64"), title:"New title"}});
    expect(result.version).toBe(2);
    expect((await db.list("evidence-vault")).find(r => r.id === evidence).supersededBy).toBe(result.id);
    await call("evidence/" + evidence + "/version", {body:{file:Buffer.from("other").toString("base64")}, status:409});
  });
});

describe("program reviews", () => {
  it("limits reports and digests to the intended roles and escapes printable titles", async () => {
    const title = '<script>alert("bad")</script>&\'';
    await db.put("actions",{title,Status:"Open","Due date":"2020-01-01",Owner:"Team"});
    for (const role of ["auditor","guest"]) {
      for (const path of ["reminders","executive-summary"]) await call(path,{cookie:as(role),status:403});
    }
    for (const role of ["viewer","editor","auditor","guest"])
      await call("reminders/send",{cookie:as(role),body:{},status:403});
    vi.stubEnv("REMINDER_WEBHOOK_URL","");
    expect(await call("reminders/send",{body:{}})).toEqual({sent:false});
    expect(await call("reminders",{cookie:as("viewer")})).toMatchObject([{title,state:"overdue",owner:"Team"}]);
    await db.put("setup",{starter:true});
    await db.put("vendors",{title:"Supplier",Tier:"Critical"});
    const audit = await db.put("audits",{title:"Active"});
    await db.put("auditor",{Audit:audit,Status:"Responded",resubmittedAt:"2026-01-01"});
    await db.put("audits",{title:"Finished",closedAt:"2026-01-01"});
    const response = await fetch(base+"executive-summary",{headers:{cookie:as("viewer")}});
    expect(response.headers.get("content-type")).toContain("text/html");
    const html = await response.text();
    expect(html).toContain("&lt;script&gt;alert(&quot;bad&quot;)&lt;/script&gt;&amp;&#39;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Critical: 1");
    expect(html).toContain("Active - Resubmitted: 1");
    expect(html).not.toContain("Finished");
    expect(html).toContain("Essentials");
    const report = await call("executive-summary?format=json",{cookie:as("viewer")});
    expect(report.digestEnabled).toBe(false);
    expect(report.sections[0].lines.join(" ")).toContain("Essentials");
    expect(report.sections.map(s => s.heading)).toEqual([...html.matchAll(/<h2>(.*?)<\/h2>/g)].map(m => m[1]));
    vi.stubEnv("REMINDER_WEBHOOK_URL","https://example.invalid/private");
    try {
      const configured = await call("executive-summary?format=json");
      expect(configured.digestEnabled).toBe(true);
      expect(JSON.stringify(configured)).not.toContain("example.invalid");
      expect((await call("executive-summary?format=json",{cookie:as("viewer")})).digestEnabled).toBe(false);
    } finally { vi.stubEnv("REMINDER_WEBHOOK_URL",""); }
    for (const heading of ["Framework coverage","Control status breakdown","Open and overdue reminders","Top open risks",
      "Open remediation actions","Vendor risk tiers","Active audit status"]) expect(html).toContain(heading);
  });

  it("protects server fields, keeps unchanged signatures and retires them on membership changes", async () => {
    const row = {title:"Access",System:"Payroll",Account:"one",Decision:"Rejected",Reviewer:"Team"};
    const forged = {attestation:{reviewer:"forged"},reconciliation:{verifiedBy:"forged"},campaignId:"forged"};
    const id = await save("access",{...row,...forged});
    const list = () => call("data/access");
    const [first] = await list();
    expect(first.reconciliation).toBeUndefined();
    expect(first.campaignId).toBeUndefined();
    expect(first.review.attestation).toBeNull();
    for (const patch of [{Reviewer:testAddress("editor")},{Account:"two"},{System:"Other"}])
      await call("data/access",{cookie:as("editor"),body:{...row,id,...patch},status:403});
    await call("data/access",{cookie:as("editor"),body:{...row,id,title:"Reviewed account"}});
    await call("access/"+id+"/attest",{body:{statement:"Checked",revision:first.review.revision}});
    await save("access",{...row,id,...forged,title:"Renamed"});
    await call("bulk/access",{body:{ids:[id],set:{Decision:"Rejected"}}});
    const [same] = await list();
    expect(same.review.attestation).toMatchObject({reviewer:"Operator",statement:"Checked"});
    expect(same.reconciliation).toBeUndefined();
    const other = await save("access",{...row,Account:"two"});
    await save("access",{...row,id:other,Account:"two",System:"Other"});
    expect((await list()).find(r => r.id === id).review.attestation).toBeNull();
    expect((await db.list("history")).some(h => h.previous.attestation?.statement === "Checked")).toBe(true);
  });

  it("attests to exact decisions, verifies removal and invalidates the signature on bulk edits", async () => {
    const reviewer = testAddress("editor"), cookie = as("editor");
    const baseRow = {System:"Payroll",Reviewer:reviewer,Decision:"Approved",title:"Account"};
    await save("access",{...baseRow,Account:"one"});
    await save("access",{...baseRow,Account:"two",Exception:"Temporary"});
    const id = await save("access",{...baseRow,Account:"three",Decision:"Rejected"});
    const list = () => call("data/access",{cookie});
    const {review} = (await list()).find(r => r.review);
    const path = "access/"+id+"/attest";
    const body = {revision:review.revision,statement:"Reviewed",reviewer:"forged",counts:{}};
    for (const role of ["viewer","auditor","guest"]) await call(path,{cookie:as(role),body,status:403});
    await call(path,{body,cookie});
    const rows = await list();
    expect(rows.find(r=>r.review).review.attestation).toMatchObject({reviewer,counts:{approved:1,revoked:1,exceptions:1,pending:0}});
    const verify = "access/"+id+"/verify";
    const removal = {revision:rows.find(r=>r.id===id).revision,note:"Confirmed in directory"};
    await call(verify,{cookie:as("viewer"),body:removal,status:403});
    await call(verify,{cookie,body:removal});
    expect((await list()).find(r=>r.id===id).reconciliation).toMatchObject({verifiedBy:reviewer,note:removal.note});
    const {exportRecords, unpack} = await import("./archive.mjs");
    const pass = randomUUID();
    const restored = unpack(pass,await exportRecords(db,null,pass)).records;
    expect(restored.access.some(r=>r.attestation?.revision===review.revision)).toBe(true);
    expect(restored.access.some(r=>r.reconciliation?.note===removal.note)).toBe(true);
    await call("bulk/access",{body:{ids:[id],set:{Decision:"Approved"}}});
    expect((await list()).find(r=>r.review).review.attestation).toBeNull();
    await call(path,{cookie,body,status:409});
    await save("access",{...baseRow,id,Account:reviewer.toUpperCase(),Decision:"Rejected"});
    await call(path,{cookie,body,status:403});
    await call(verify,{cookie,body:removal,status:403});
    await save("access",{...baseRow,id,Reviewer:"Someone else",Account:"three",Decision:"Rejected"});
    await call(path,{cookie,body,status:403});
  });

  it("keeps an invited auditor within one audit even when the email matches another",async()=>{
    const email = testAddress("auditor"), audit = randomUUID();
    await db.put("audits",{"Auditor email":email},audit);
    const invite = await db.put("invites",{role:"auditor",email,audit,expires:"2099-01-01"});
    await db.remember("session",sid.auditor,{invite});
    const cookie = as("auditor");
    const request = {"Auditor email":email,Audit:audit,Status:"Responded"};
    const assigned = await db.put("auditor",{...request,title:"Assigned",comments:[
      {message:"Shared",action:"comment"}, {message:"Private",private:true}, {message:"Private",isInternal:true},
      {message:"Private",visibility:"internal"}, {message:"Private",action:"note"}, null,
    ]});
    const sibling = await db.put("audits",{"Auditor email":email,title:"Private","Period end":"2031-12-31"});
    const other = await db.put("auditor",{...request,title:"Private",Audit:sibling,objectId:"private"});
    await db.put("audit-samples",{audit:sibling,seed:"Private"});
    const visible = await call("data/auditor",{cookie});
    expect(visible.map(r => r.id)).toEqual([assigned]);
    expect(visible[0].comments).toEqual([{message:"Shared",action:"comment"}]);
    expect(JSON.stringify(await call("engagements",{cookie}))).not.toMatch(/Private|2031/);
    expect(await call("search",{cookie,body:{query:"Private"}})).toEqual([]);
    await call("auditor/"+other+"/file",{cookie,status:404});
    for (const path of ["pack/"+audit,"pack/"+audit+"/zip","data/audit-samples","data/controls"])
      await call(path,{cookie,status:403});
    for (const path of ["auditor/"+assigned+"/unlock","auditor/"+assigned+"/respond","data/auditor"])
      await call(path,{cookie,body:{},status:403});
    for (const operation of ["comment","return","accept"])
      await call("auditor/"+other+"/"+operation,{cookie,body:{message:"Hi",reason:"No"},status:404});
  });

  it("excludes free-form responses and discussion from the shareable audit ZIP",async()=>{
    const Audit = await db.put("audits",{title:"Review"});
    await db.put("auditor",{Audit,title:"Request",Status:"Accepted",Response:"Private answer",internalNotes:"Private note",comments:[{message:"Private thread"}]});
    const response = await fetch(base+"pack/"+Audit+"/zip",{headers:{cookie:as("admin")}});
    expect(response.status).toBe(200);
    const {readZip} = await import("./audit-pack.mjs");
    const manifest = JSON.parse(readZip(Buffer.from(await response.arrayBuffer()))["manifest.json"]);
    expect(manifest.requests).toMatchObject([{title:"Request"}]);
    expect(manifest.requests[0]).not.toHaveProperty("Response");
    expect(manifest.requests[0]).not.toHaveProperty("comments");
    expect(JSON.stringify(manifest)).not.toContain("Private");
  });

  it("scopes comments, returns with a reason, resubmits and accepts pinned evidence",async()=>{
    const cookie = as("auditor"), editor = as("editor");
    const evidenceId = await db.put("evidence-vault",{object:"file",uploadedBy:testAddress("editor")});
    const Audit = await db.put("audits",{"Auditor email":testAddress("auditor")});
    const request = {title:"Request",Audit,Status:"Open","Auditor email":testAddress("auditor"),evidenceId,objectId:"file"};
    const id = await db.put("auditor",request);
    const other = await db.put("auditor",{...request,"Auditor email":testAddress("other")});
    const path = "auditor/"+id+"/";
    for (const operation of ["comment","return","accept"])
      await call("auditor/"+other+"/"+operation,{cookie,body:{message:"Hi",reason:"No"},status:404});
    await call(path+"comment",{cookie:as("viewer"),body:{message:"Context",author:"forged"}});
    await call(path+"respond",{cookie,body:{Response:"Hi"},status:403});
    await call(path+"respond",{cookie:editor,body:{Response:"Initial"}});
    await call(path+"accept",{cookie:editor,body:{},status:403});
    await call(path+"return",{cookie,body:{reason:" "},status:400});
    await call(path+"return",{cookie,body:{reason:"Need details"}});
    await call(path+"accept",{cookie,body:{},status:409});
    await call(path+"respond",{cookie:editor,body:{Response:"More details"}});
    await call(path+"accept",{cookie,body:{}});
    await call(path+"comment",{cookie,body:{message:"Complete"}});
    await call(path+"respond",{cookie:editor,body:{Response:"Changed"},status:409});
    const [row] = await call("data/auditor",{cookie});
    expect(row).toMatchObject({Status:"Accepted",resubmittedAt:expect.any(String),comments:[
      {author:testAddress("viewer"),role:"viewer",message:"Context"},
      {action:"return",message:"Need details"},{message:"Complete"}]});
    const {cloudMigration} = await import("./cloud-migration.mjs");
    const {readZip} = await import("./audit-pack.mjs");
    const {zip} = await cloudMigration({...db,migrationSourceId:()=> "source"},async()=>Buffer.from("sample"));
    expect(JSON.parse(readZip(zip)["data/auditor.json"]).find(r=>r.id===id).comments).toEqual(row.comments);
  });
});

it("limits viewer submissions to the linked control owner and guards generic workflow edits",async()=>{
  const cookie = as("viewer");
  const controlId = await control();
  const email = testAddress("auditor");
  const Audit = await save("audits",{title:"Review",Control:controlId,"Auditor email":email});
  const request = {title:"Test",Audit,Status:"Open","Auditor email":email};
  const id = await save("auditor",{...request,comments:[{author:"forged"}],resubmittedAt:"forged",acceptedBy:"forged"});
  const [initial] = await call("data/auditor",{cookie});
  expect(initial.ownerCanSubmit).toBe(false);
  for (const key of ["comments","resubmittedAt","acceptedBy"]) expect(initial[key]).toBeUndefined();
  const path = "auditor/"+id+"/";
  await call(path+"respond",{cookie,body:{Response:"Submitted"},status:403});
  await call("data/auditor",{body:{...request,id,Status:"Returned"},status:409});
  await call("data/auditor",{body:{...request,id,Response:"Injected",Status:"Responded"},status:409});
  await db.put("controls",{title:"Control",Owner:testAddress("viewer")},controlId);
  expect((await call("data/auditor",{cookie}))[0].ownerCanSubmit).toBe(true);
  await call(path+"respond",{cookie,body:{Response:"Submitted"}});
  await call(path+"accept",{cookie,body:{},status:403});
  await call(path+"return",{cookie,body:{reason:"Rejected"},status:403});
  await call(path+"return",{body:{reason:"More detail"}});
  await call(path+"respond",{cookie,body:{Response:"Resubmitted"}});
  await call(path+"comment",{cookie:as("guest"),body:{message:"No"},status:403});
  const [row] = await call("data/auditor");
  await save("auditor",{...row,title:"Updated",comments:[]});
  expect((await call("data/auditor"))[0].comments[0].message).toBe("More detail");
  await call("audits/"+Audit+"/close",{body:{}});
  expect((await call("data/auditor",{cookie}))[0]).toMatchObject({auditClosed:true,ownerCanSubmit:false});
  await call("data/auditor",{body:request,status:409});
  await call("audits/"+Audit+"/sample",{body:{},status:409});
  await call(path+"return",{body:{reason:"Late change"},status:409});
});

it("does not accept mapping receipts or allow the uploader to accept evidence",async()=>{
  const evidenceId = await db.put("evidence-vault",{object:"file",uploadedBy:"Operator"});
  const Audit = await db.put("audits",{"Auditor email":testAddress("auditor")});
  const request = {Audit,Status:"Responded",evidenceId,objectId:"file","Auditor email":testAddress("auditor")};
  const id = await db.put("auditor",request);
  await call("auditor/"+id+"/accept",{body:{reason:"Self approval"},status:403});
  for (const fields of [{mode:"requests",form:"receipt"},{mode:"receipt"},{form:"receipt"}]) {
    const receipt = await db.put("auditor",{...request,...fields});
    await call("auditor/"+receipt+"/accept",{cookie:as("auditor"),body:{},status:409});
  }
  const visible = await call("data/auditor",{cookie:as("auditor")});
  expect(visible.filter(row => row.canAccept).map(row => row.id)).toEqual([id]);
});

it("projects only the sampled version for the matching audit and digest", async()=>{
  const email = testAddress("auditor"), cookie = as("auditor");
  const Audit = await db.put("audits",{"Auditor email":email});
  const request = {Audit,"Auditor email":email,evidenceId:"file",evidenceDigest:"pinned",objectId:"bytes"};
  for (const [audit,sha256,version] of [[Audit,"pinned",1],[Audit,"newer",2],[randomUUID(),"pinned",3]]) {
    const sample = await db.put("audit-samples",{audit,selectedVersions:[{id:"file",sha256,version,uploadedAt:"date"+version}]});
    await db.put("auditor",{...request,sample});
  }
  const visible = await call("data/auditor",{cookie});
  expect(visible.map(r => r.version)).toEqual([1,undefined,undefined]);
  expect(visible.map(r => r.uploadedAt)).toEqual(["date1",undefined,undefined]);
});

it("keeps same-day campaigns distinct and refuses signatures on undecided accounts",async()=>{
  await save("people",{title:"Person",Email:testAddress("person")});
  const campaign = () => call("access/campaign",{body:{System:"Payroll"}});
  await campaign();
  const [row] = await call("data/access");
  const path = "access/"+row.id+"/attest";
  const body = {revision:row.review.revision,statement:"Reviewed"};
  await call(path,{body,status:409});
  await save("access",{...row,Decision:"Approved"});
  const [decided] = await call("data/access");
  await call(path,{body:{...body,revision:decided.review.revision}});
  await campaign();
  const rows = await call("data/access");
  expect(rows.map(r => r.review.counts.pending).sort()).toEqual([0,1]);
  expect(rows.find(r => r.id === row.id).review.attestation.reviewer).toBe("Operator");
});
