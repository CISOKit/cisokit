import { it, expect, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import express from "express";
import { seal } from "./crypto.mjs";
import { exportRecords, kinds, pack } from "./archive.mjs";
import { prepareRestore } from "./uplift/importer/prepare.mjs";
import { hash, packageSource, readSource } from "./uplift/portability/source.mjs";
import { preview, apply, undoPlan, undo } from "./uplift/portability/import.mjs";
import { scan, streamReport, mountPortability } from "./uplift/portability/routes.mjs";

vi.mock("./storage.mjs",()=>({upload:vi.fn(),download:vi.fn(),remove:vi.fn()}));

const organization = randomUUID(), phrase = randomUUID();
const row = (collection,data,record_id=randomUUID()) => ({organization_id:organization,collection,record_id,data});
const source = (...rows) => ({organization,rows});
function workspace() {
  const records = new Map(), transient = new Map();
  return {
    transaction(fn) { return fn(this); },
    async list(kind) {
      return [...records.values()].filter(r=>r.kind===kind).map(r=>({...r.data,id:r.id,updated:r.updated}));
    },
    async put(kind,data,id=randomUUID()) {
      records.set(kind+"/"+id,{kind,id,data:structuredClone(data),updated:new Date()});
      return id;
    },
    async lockRecord(kind,id,timestamp=false) {
      const r = records.get(kind+"/"+id);
      return r ? {...structuredClone(r.data),id,...(timestamp && {updated:r.updated})} : null;
    },
    async remember(purpose,key,data) { transient.set(purpose+key,structuredClone(data)); },
    async recall(purpose,key,consume) {
      const value = transient.get(purpose+key);
      if (consume) transient.delete(purpose+key);
      return value;
    },
    scan:()=>records.values(),
    erase:(kind,id)=>records.delete(kind+"/"+id),
  };
}

it("authenticates the version and rejects cross-organization, duplicate and credential-bearing rows",()=>{
  const item = row("assets",{title:"Synthetic router"});
  const archive = packageSource(JSON.stringify([item]),organization,phrase);
  expect(archive).not.toContain(item.data.title);
  expect(readSource(archive,phrase).rows).toEqual([item]);
  expect(()=>readSource(archive,randomUUID())).toThrow();
  expect(()=>readSource(archive.slice(0,-8)+"AAAAAAAA",phrase)).toThrow();
  expect(()=>readSource(pack(phrase,{"cloud-source":[{...source(item),format:"cisokit-cloud-workspace",version:2}]},{}),phrase)).toThrow();
  for (const rows of [[item,item],[{...item,organization_id:randomUUID()}],[row("assets",{nested:{apiKey:""}})]])
    expect(()=>packageSource(JSON.stringify(rows),organization,phrase)).toThrow();
});

it("maps Cloud CSV dimensions and leaves title-only links for review",async()=>{
  const csv = "Risk ID,Title,Tier,Source,Inherent likelihood,Inherent impact,Linked controls\r\n"+
    randomUUID()+',"Missing, log",Enterprise,Manual entry,High,Medium,Log check\r\n';
  const plan = await preview(workspace(),readSource(packageSource(csv,organization,phrase),phrase));
  expect(plan.summary).toMatchObject({create:1,unmapped:1});
  expect(plan.items[0].data).toMatchObject({title:"Missing, log","Risk tier":"Business risk","Risk source":"Self identified"});
});

it("accounts for exclusions and propagates conflicts through evidence and risk links",async()=>{
  const store = workspace();
  const control = row("controls",{title:"Check"});
  const file = row("evidence-vault",{title:"Review",Control:control.record_id});
  const risk = row("risks",{title:"Delay",Likelihood:"Low",Impact:"High",linkedEvidence:[file.record_id]});
  await store.put("controls",{title:"Existing"},control.record_id);
  const plan = await preview(store,source(risk,file,control,row("setup",{}),row("policies",{title:"Draft","Review state":"Approved"})));
  expect(plan.summary).toMatchObject({discovered:5,create:1,modules:{
    controls:{conflict:1},"evidence-vault":{unresolved:1},risks:{unresolved:1},setup:{excluded:1}}});
  expect(plan.summary.issues).toHaveLength(4);
  expect(plan.items[0].data["Review state"]).toBe("Draft");
});

it("verifies stored bytes, detects replay and blocks undo after links or edits",async()=>{
  const store = workspace(), files = new Map();
  const bytes = Buffer.from("synthetic text");
  const pin = {fileName:"sample.txt",contentBase64:bytes.toString("base64"),fileSize:bytes.length,sha256:hash(bytes)};
  const item = row("evidence-vault",{title:"Note",attachment:pin});
  const data = source(item);
  const plan = await preview(store,data);
  expect(plan.summary).toMatchObject({files:1,bytes:bytes.length});
  const run = await apply(store,plan,"admin",{put:(id,b)=>files.set(id,b),get:id=>files.get(id)});
  expect((await preview(store,data,id=>files.get(id))).summary.modules["evidence-vault"].unchanged).toBe(1);
  await expect(preview(store,data,()=>Buffer.alloc(1))).rejects.toThrow();
  await expect(apply(store,plan,"admin",{})).rejects.toThrow("Stale");
  const ref = await store.put("audit-samples",{selected:[item.record_id]});
  const blocked = await undoPlan(store,run,store.scan);
  expect(blocked.summary.linked).toBe(1);
  await expect(undo(store,blocked,"admin",store.erase)).rejects.toThrow();
  store.erase("audit-samples",ref);
  await store.put("evidence-vault",{title:"Edited"},item.record_id);
  expect((await undoPlan(store,run,store.scan)).summary.changed).toBe(1);
  pin.fileSize++;
  await expect(preview(store,data)).rejects.toThrow();
});

it("reverses only untouched inserts, keeps receipts and permits a deliberate new import",async()=>{
  const store = workspace(), data = source(row("assets",{title:"Sample"}));
  const run = await apply(store,await preview(store,data),"admin",{});
  await undo(store,await undoPlan(store,run,store.scan),"admin",store.erase);
  expect(await store.lockRecord("cloud-import",run)).toBeTruthy();
  expect(await store.lockRecord("cloud-undo",run)).toBeTruthy();
  await expect(undoPlan(store,run,store.scan)).rejects.toThrow();
  expect((await preview(store,data)).summary.create).toBe(1);
});

it("preserves the ledger in local recovery only and rejects a receipt targeting unrelated records",async()=>{
  const store = workspace();
  await apply(store,await preview(store,source(row("assets",{title:"Sample"}))),"admin",{});
  const archive = await exportRecords(store,vi.fn(),phrase);
  const restored = prepareRestore(phrase,archive);
  expect(restored.report.ready).toBe(true);
  expect(restored.rows.map(r=>r.kind)).toEqual(expect.arrayContaining(["cloud-import","cloud-map-assets"]));
  expect(kinds).not.toContain("cloud-import");
  const [receipt] = await store.list("cloud-import");
  receipt.entries[0].kind = "Users";
  expect(prepareRestore(phrase,pack(phrase,{"cloud-import":[receipt]},{})).report.ready).toBe(false);
});

it("streams tenant-scoped cursor batches, escapes cells and waits for drain before fetching again",async()=>{
  const key = randomBytes(32), tenant = randomUUID(), kind = "assets", id = randomUUID();
  const record = {kind,id,updated:new Date(),version:1,
    ciphertext:seal(key,[tenant,kind,id,1],JSON.stringify({title:' =1+"2"',hidden:"private"}))};
  let fetches=0;
  const client = {query:vi.fn(async sql=>({rows:sql.startsWith("FETCH") && ++fetches<=125 ? Array(16).fill(record) : []}))};
  const res = new EventEmitter();
  let lines=0;
  res.write = line=>{
    if (++lines===2) {
      expect(line).toContain("' =1+");
      expect(line).toContain('""2""');
      expect(line).not.toContain("private");
      setImmediate(()=>{expect(fetches).toBe(1);res.emit("drain");});
      return false;
    }
    return true;
  };
  await streamReport(res,kind,scan(client,tenant,{keys:new Map([[1,key]])},kind));
  expect(client.query.mock.calls[0][1]).toEqual([tenant,kind]);
  expect(client.query.mock.calls[1][0]).toMatch(/^FETCH FORWARD 16 /);
  expect(lines).toBe(2001);
  expect(fetches).toBe(126);
  res.write = ()=>{setImmediate(()=>res.emit("close"));return false;};
  await expect(streamReport(res,kind,[])).rejects.toThrow();
});

it("requires an administrator, explicit plaintext acknowledgement and a single-use preview over HTTP",async()=>{
  const app = express(), db = workspace();
  app.use(express.json());
  mountPortability(app,{db,actorOf:()=> "admin",adminOnly:(req,res,next)=>req.get("x-admin") ? next() : res.sendStatus(403),
    rateLimit:()=> (_req,_res,next)=>next(),event:async()=>{},repository:()=>db,tx:fn=>fn({query:async()=>({})})});
  const server = app.listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    const url = "http://127.0.0.1:"+server.address().port+"/api/portability/";
    const post = (action,body,binary=false)=>fetch(url+action,{method:"POST",
      headers:{"x-admin":"yes","Content-Type":binary?"application/octet-stream":"application/json"},
      body:binary?JSON.stringify({phrase,organization})+"\n"+body:JSON.stringify(body)});
    expect((await fetch(url+"runs")).status).toBe(403);
    expect((await post("report",{kind:"assets"})).status).toBe(400);
    const input = row("controls",{title:"Review","Test result":"Passed"});
    const bundle = await (await post("package",JSON.stringify([input]),true)).text();
    const {token,summary} = await (await post("preview",bundle,true)).json();
    expect(summary.create).toBe(1);
    expect(await db.lockRecord("controls",input.record_id)).toBeNull();
    expect((await post("commit",{token})).status).toBe(200);
    expect((await db.lockRecord("controls",input.record_id))["Test result"]).toBe("Not run");
    expect((await post("commit",{token})).status).toBe(409);
  } finally { server.close(); }
});
