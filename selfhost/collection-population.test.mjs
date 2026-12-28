/**
 * Sealed population files behind collection receipts: sealing, bounded storage,
 * fail-closed downgrades, audit access control, seeded sampling, the audit pack and tampering.
 */
import { beforeAll, beforeEach, afterAll, it, expect, describe, vi } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { seal, open } from "./crypto.mjs";
import { testAddress } from "./test-address.mjs";
import { readZip } from "./audit-pack.mjs";
import { checks, runChecks, record } from "./collectors.mjs";
import { POPULATION, populationFiles, populationId, populationKind, sealPopulations, unsealed, receipt } from "./collectors-receipts.mjs";
import { drawSample, populationDigest } from "./sampling.mjs";
import { awsFixture } from "./sample-replay.mjs";

const tenant=randomUUID(), key=randomBytes(32), objects=new Map(), rows=new Map(), sessions=new Map();
const bucket=kind=>rows.get(kind) ?? rows.set(kind,new Map()).get(kind);
const db={
  reserveLogin:async()=>true, resetLogin:async()=>{},
  list:async kind=>[...bucket(kind).values()].map(r=>structuredClone(r)),
  listRecent:async (kind,n)=>[...bucket(kind).values()].slice(-n).map(r=>structuredClone(r)),
  lockRecord:async (kind,id)=>{ const r=bucket(kind).get(id); return r ? structuredClone(r) : null; },
  put:vi.fn(async (kind,data,id=randomUUID())=>{ bucket(kind).set(id,{...structuredClone(data),id,updated:new Date()}); return id; }),
  transaction:async work=>work(db), withCollectionLock:async work=>work(db),
  remember:async (kind,id,value)=>sessions.set(kind+id,value),
  recall:async (kind,id,consume)=>{ const v=sessions.get(kind+id); if (consume) sessions.delete(kind+id); return v && {...v}; },
  prunePopulations:vi.fn(async()=>{}),
};
vi.mock("./db.mjs",()=>({
  tenant,secret:()=>randomUUID(),
  initialize:async()=>({version:1,key,keys:new Map([[1,key]])}),repository:()=>db,
  tx:async work=>work({query:async ()=>({rows:[]})}),
}));
vi.mock("./runtime.mjs",()=>({collectorContext:()=>({})}));
vi.mock("./monitor.mjs",()=>({collect:async()=>{}}));
vi.mock("./storage.mjs",()=>({
  check:async()=>{},inspect:async()=>null,
  upload:async (ring,id,bytes)=>objects.set(id,seal(key,[tenant,"objects",id,1],bytes)),
  download:async (ring,id)=>open(key,[tenant,"objects",id,1],objects.get(id)),
}));
vi.mock("./auth.mjs",async original=>({...await original(), roleFor:async (env,store,email)=>email.split("@")[0]}));

const sha=b=>createHash("sha256").update(b).digest("hex");
const keyAge=checks.find(c=>c.id==="aws-access-key-age"), rootMfa=checks.find(c=>c.id==="aws-root-mfa");
const populationPuts=()=>db.put.mock.calls.filter(([kind])=>kind===populationKind);
const day=86400000;

beforeEach(()=>{ rows.clear(); objects.clear(); sessions.clear(); db.put.mockClear(); db.prunePopulations.mockClear(); });

describe("sealing", ()=>{
  const now=Date.UTC(2026,11,20,12);
  it("seals one population per rule per day and keeps identifiers out of every other record", async ()=>{
    const control=await db.put("controls",{title:"Keys",check:keyAge.id});
    const results=await runChecks({aws:awsFixture(now,false),now},[keyAge,rootMfa]);
    expect(JSON.stringify(results)).not.toContain("synthetic");
    await record(db,results,now);
    const stored=await db.lockRecord(populationKind,populationId("2026-12-20",keyAge.id));
    expect(stored.items).toEqual([{id:"key/synthetic/synthetic-key-1",result:"Fail"}]);
    expect(stored.populationSha256).toBe(populationDigest(["key/synthetic/synthetic-key-1"]));
    expect(populationFiles(stored).fileSha256).toBe(stored.fileSha256);
    const [daily]=await db.list("collection-receipts");
    const bound=daily.receipts.find(r=>r.control===control);
    expect(bound.populationFile).toMatchObject({status:"Sealed",sha256:stored.fileSha256,populationSha256:stored.populationSha256,items:1});
    for (const kind of ["collection-receipts","collection-runs","control-tests","snapshot","observations","controls","actions"])
      expect(JSON.stringify(await db.list(kind)),kind).not.toContain("synthetic");
    expect(db.prunePopulations).toHaveBeenCalledOnce();
    expect(db.prunePopulations.mock.calls[0][0]).toBe(new Date(now-400*day).toISOString());
  });
  it("does not rewrite an unchanged population within the day and replaces a changed one", async ()=>{
    await record(db,await runChecks({aws:awsFixture(now,false),now},[keyAge]),now);
    await record(db,await runChecks({aws:awsFixture(now,false),now:now+60000},[keyAge]),now+60000);
    expect(populationPuts()).toHaveLength(1);
    expect(db.prunePopulations).toHaveBeenCalledOnce();
    await record(db,await runChecks({aws:awsFixture(now+120000,true),now:now+120000},[keyAge]),now+120000);
    expect(populationPuts()).toHaveLength(2);
    expect(db.prunePopulations).toHaveBeenCalledOnce();
    expect(bucket(populationKind).size).toBe(1);
    await record(db,await runChecks({aws:awsFixture(now+day,true),now:now+day},[keyAge]),now+day);
    expect(bucket(populationKind).size).toBe(2);
    expect(db.prunePopulations).toHaveBeenCalledTimes(2);
  });
  it("honors the configured retention window and ignores invalid values", async ()=>{
    const row=()=>Object.assign({id:"aws-x",collector:"aws",label:"x",result:"Passed",total:1,failures:0},{[POPULATION]:[{id:"a",result:"Pass"}]});
    await sealPopulations(db,[row()],now,{COLLECTION_POPULATION_DAYS:"30"});
    expect(db.prunePopulations.mock.calls[0][0]).toBe(new Date(now-30*day).toISOString());
    rows.clear();
    await sealPopulations(db,[row()],now,{COLLECTION_POPULATION_DAYS:"5"});
    expect(db.prunePopulations.mock.calls[1][0]).toBe(new Date(now-400*day).toISOString());
  });
  it("records Error, never a pass, when a population cannot be validated, stored or read back", async ()=>{
    const control=await db.put("controls",{title:"Keys",check:"aws-x"});
    const row=items=>Object.assign({id:"aws-x",collector:"aws",label:"x",result:"Passed",total:2,failures:0,detail:"0 exceptions"},{[POPULATION]:items});
    for (const items of [[{id:"a",result:"Pass"}],[{id:"a",result:"Pass"},{id:"a",result:"Pass"}],
      [{id:"a",result:"Pass"},{id:"b",result:"Fail"}],[{id:"a",result:"Pass"},{id:"b\nc",result:"Pass"}],
      [{id:"a",result:"Pass"},{id:"b",result:"Maybe"}]]) {
      const r=row(items);
      await record(db,[r],now);
      expect(r).toMatchObject({result:"Error",detail:unsealed});
      expect(r[POPULATION]).toBeUndefined();
      expect((await db.lockRecord("controls",control))["Test result"]).toBe("Error");
      const [daily]=await db.list("collection-receipts");
      expect(daily.receipts[0]).toMatchObject({assertion:{result:"Not run"},summary:unsealed,populationFile:{status:"Not collected"}});
    }
    expect(populationPuts()).toHaveLength(0);
    // A store that returns different bytes on read-back.
    const tampering={...db,lockRecord:async (kind,id)=>{
      const r=await db.lockRecord(kind,id);
      return r && kind===populationKind ? {...r,items:r.items.map(i=>({...i,result:"Fail"}))} : r;
    }};
    const r=row([{id:"a",result:"Pass"},{id:"b",result:"Pass"}]);
    await sealPopulations(tampering,[r],now);
    expect(r).toMatchObject({result:"Error",detail:unsealed});
    const unverifiable={...db,lockRecord:undefined};
    const s=row([{id:"a",result:"Pass"},{id:"b",result:"Pass"}]);
    await sealPopulations(unverifiable,[s],now);
    expect(s.result).toBe("Error");
  });
  it("propagates store failures so the whole collection rolls back", async ()=>{
    const failing={...db,put:async kind=>{ if (kind===populationKind) throw Object.assign(Error("write"),{code:"53100"}); }};
    const r=Object.assign({id:"aws-x",collector:"aws",label:"x",result:"Passed",total:1,failures:0},{[POPULATION]:[{id:"a",result:"Pass"}]});
    await expect(sealPopulations(failing,[r],now)).rejects.toThrow("write");
  });
  it("keeps Not run, partial pages, permission errors and count-only rows distinct", async ()=>{
    const truncated=async op=>op==="ListUsers" ? {Users:[{UserName:"synthetic"}],IsTruncated:true} : {};
    const denied=async()=>{ throw Object.assign(Error("denied"),{name:"AccessDenied"}); };
    for (const aws of [undefined,truncated,denied]) {
      const results=await runChecks({aws,now},[keyAge]);
      await record(db,results,now);
      expect(results[0].result).not.toBe("Passed");
      expect(results[0][POPULATION]).toBeUndefined();
    }
    expect(populationPuts()).toHaveLength(0);
    expect(receipt({id:"github-review",collector:"github",label:"x",result:"Passed",total:2,failures:0},"c",now).populationFile).toEqual({status:"Not provided"});
    expect(receipt({id:"github-review",collector:"github",label:"x",result:"Error"},"c",now).populationFile).toEqual({status:"Not collected"});
  });
  it("seals directory drift with opaque IDs for both sides of the comparison",async()=>{
    const {idpReader}=await import("./idp-checks.mjs");
    const idp=idpReader({SSO_PROVIDER:"okta",OKTA_ISSUER:"https://id.example.test",SSO_DOMAIN:"example.test",OKTA_CHECKS_TOKEN:"synthetic"},
      async url=>Response.json(url.includes("?")?[{id:"remote",status:"ACTIVE",profile:{email:"one@example.test"},created:new Date(now).toISOString()}]:[]));
    const list=async()=>[{id:"local",active:true,userName:"two@example.test"}];
    const results=await runChecks({idp,now,list},checks.filter(c=>c.collector==="idp"));
    await record(db,results,now);
    const files=await db.list(populationKind);
    expect(files).toHaveLength(4);
    expect(files.find(f=>f.rule.includes("drift")).items).toEqual([{id:"provisioned/local",result:"Fail"},{id:"user/remote",result:"Fail"}]);
    expect(JSON.stringify(files)).not.toContain("@");
  });
  it("emits item populations for code hosting", async ()=>{
    const {githubReader}=await import("./github-checks.mjs");
    const request=async url=>{
      const path=new URL(url).pathname;
      if (path==="/orgs/example") return Response.json({two_factor_requirement_enabled:true});
      if (path.endsWith("/vulnerability-alerts")) return new Response(null,{status:path.includes("one")?204:404});
      return Response.json({security_and_analysis:{secret_scanning:{status:path.includes("one")?"enabled":"disabled"}}});
    };
    const github=githubReader({GITHUB_ORG:"example",GITHUB_REPOS:"one,two",GITHUB_TOKEN:"synthetic"},request);
    const [scanning]=await runChecks({github,now},checks.filter(c=>c.id==="github-scanning"));
    expect(scanning).toMatchObject({result:"Failed",total:2,failures:1});
    expect(scanning[POPULATION]).toEqual([{id:"repo/example/one",result:"Pass"},{id:"repo/example/two",result:"Fail"}]);
    expect(JSON.stringify(scanning)).not.toContain("repo/");
  });
});

let server, app, base, origin;
const sid={admin:randomUUID(),editor:randomUUID(),viewer:randomUUID(),auditor:randomUUID(),other:randomUUID()};
const as=role=>"sid="+sid[role];
async function call(path,{body,cookie=as("admin"),status=200,raw=false}={}) {
  const response=await fetch(base+path,{method:body===undefined?"GET":"POST",headers:{origin,cookie,"content-type":"application/json"},
    body:body===undefined?undefined:JSON.stringify(body)});
  expect(response.status,path).toBe(status);
  if (raw) return response;
  return response.headers.get("content-type")?.includes("json") ? response.json() : null;
}

describe("audit access, sampling and the pack", ()=>{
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
  afterAll(async()=>{
    vi.unstubAllEnvs();
    if (server) await new Promise(resolve=>server.close(resolve));
  });
  let audit, control, period;
  beforeEach(async()=>{
    const {createApi}=await import("./api.mjs");
    app=await createApi();
    await db.remember("session",sid.admin,{local:true});
    for (const role of ["editor","viewer","auditor"]) await db.remember("session",sid[role],{email:testAddress(role)});
    await db.remember("session",sid.other,{email:testAddress("auditor","other.test")});
    const now=Date.now();
    period=new Date(now).toISOString().slice(0,10);
    control=await db.put("controls",{title:"Access keys rotate",check:keyAge.id});
    audit=await db.put("audits",{title:"Synthetic audit",Control:control,"Auditor email":testAddress("auditor"),Frequency:"Quarterly",
      "Period start":new Date(now-30*day).toISOString().slice(0,10),"Period end":new Date(now+30*day).toISOString().slice(0,10)});
    await db.put("audits",{title:"Other audit",Control:control,"Auditor email":testAddress("auditor","other.test")});
    await record(db,await runChecks({aws:awsFixture(now,false),now},[keyAge]),now);
  });
  it("lists digests to staff and the assigned auditor without identifiers", async ()=>{
    for (const role of ["admin","editor","viewer","auditor"]) {
      const listed=await call("audits/"+audit+"/collection",{cookie:as(role)});
      expect(listed.receipts).toHaveLength(1);
      expect(listed.receipts[0]).toMatchObject({period,rule:keyAge.id,result:"Fail",intact:true,population:{status:"Sealed",items:1}});
      expect(listed.download).toBe(["admin","auditor"].includes(role));
      expect(JSON.stringify(listed)).not.toContain("synthetic");
    }
    await call("audits/"+audit+"/collection",{cookie:as("other"),status:404});
  });
  it("lets only an administrator or the assigned auditor download the sealed file", async ()=>{
    const response=await call("audits/"+audit+"/collection/"+period+"/population",{cookie:as("auditor"),raw:true});
    const bytes=Buffer.from(await response.arrayBuffer());
    const [listed]=(await call("audits/"+audit+"/collection")).receipts;
    expect(sha(bytes)).toBe(listed.population.sha256);
    expect(response.headers.get("x-content-sha256")).toBe(listed.population.sha256);
    expect(JSON.parse(bytes).items).toEqual([{id:"key/synthetic/synthetic-key-1",result:"Fail"}]);
    const csv=Buffer.from(await (await call("audits/"+audit+"/collection/"+period+"/population?format=csv",{raw:true})).arrayBuffer());
    expect(sha(csv)).toBe(listed.population.csvSha256);
    for (const role of ["editor","viewer"]) await call("audits/"+audit+"/collection/"+period+"/population",{cookie:as(role),status:403});
    await call("audits/"+audit+"/collection/"+period+"/population",{cookie:as("other"),status:404});
    await call("audits/"+audit+"/collection/1999-01-01/population",{status:400});
    await call("audits/"+audit+"/collection/"+period+"/population?format=xml",{status:400});
    const events=(await db.list("events")).filter(e=>e.title==="Population download");
    expect(events.map(e=>e.actorRole).sort()).toEqual(["admin","auditor"]);
  });
  it("draws a reproducible sample against the receipt's population digest", async ()=>{
    await call("audits/"+audit+"/sample",{cookie:as("editor"),body:{mode:"collection",period},status:403});
    await call("audits/"+audit+"/sample",{body:{mode:"collection",period:"1999-01-01"},status:400});
    const drawn=await call("audits/"+audit+"/sample",{body:{mode:"collection",period,seed:"ab".repeat(16)}});
    const [listed]=(await call("audits/"+audit+"/collection")).receipts;
    expect(drawn).toMatchObject({mode:"collection",size:1,population:1,populationSha256:listed.population.populationSha256});
    const [stored]=await db.list("audit-samples");
    expect(JSON.stringify(stored)).not.toContain("synthetic");
    const selection=await call("audits/"+audit+"/collection/samples/"+drawn.id,{cookie:as("auditor")});
    const file=JSON.parse(Buffer.from(await (await call("audits/"+audit+"/collection/"+period+"/population",{raw:true})).arrayBuffer()));
    expect(selection.selected.map(i=>i.id)).toEqual(drawSample(drawn.seed,file.items.map(i=>i.id),drawn.size));
    expect(populationDigest(file.items.map(i=>i.id))).toBe(drawn.populationSha256);
    await call("audits/"+audit+"/collection/samples/"+drawn.id,{cookie:as("viewer"),status:403});
  });
  it("packs receipts, the sealed population and the drawn sample under checksums", async ()=>{
    const drawn=await call("audits/"+audit+"/sample",{body:{mode:"collection",period}});
    const zip=readZip(Buffer.from(await (await call("pack/"+audit+"?format=zip",{raw:true})).arrayBuffer()));
    const name="collection/populations/"+period+"-"+keyAge.id;
    for (const path of ["collection/receipts.json","collection/index.csv",name+".json",name+".csv","collection/samples/"+drawn.id+".json"])
      expect(zip[path],path).toBeDefined();
    const sums=zip["SHA256SUMS.txt"].toString();
    const [receiptRow]=JSON.parse(zip["collection/receipts.json"]);
    expect(sums).toContain(receiptRow.populationFile.sha256+"  "+name+".json");
    expect(sha(zip[name+".json"])).toBe(receiptRow.populationFile.sha256);
    expect(zip["collection/index.csv"].toString()).toContain("Included");
    expect(JSON.parse(zip["collection/samples/"+drawn.id+".json"]).selected).toHaveLength(1);
  });
  it("pins a sampled version across repeated runs and checks every referenced digest", async ()=>{
    const draw=await call("audits/"+audit+"/sample",{body:{mode:"collection",period}});
    const path="audits/"+audit+"/collection/samples/"+draw.id;
    const now=Date.parse(period+"T23:59:59Z");
    for (const ok of [false,true]) {
      await record(db,await runChecks({aws:awsFixture(now,ok),now},[keyAge]),now);
      expect((await call(path)).selected[0].result).toBe("Fail");
    }
    const zip=readZip(Buffer.from(await (await call("pack/"+audit+"/zip",{raw:true})).arrayBuffer()));
    const snapshot=JSON.parse(zip["collection/samples/"+draw.id+".json"]);
    expect(sha(zip[snapshot.file])).toBe(snapshot.receipt.populationFile.sha256);
    expect(JSON.parse(zip[snapshot.file]).items[0].result).toBe("Fail");
    const saved=await db.lockRecord("audit-samples",draw.id);
    await db.put("audit-samples",{...saved,populationFileSha256:"0".repeat(64)},draw.id);
    await call(path,{status:409});
    await call("pack/"+audit+"/zip",{status:409});
  });
  it("detects a tampered population file or receipt", async ()=>{
    const id=populationId(period,keyAge.id);
    const stored=await db.lockRecord(populationKind,id);
    await db.put(populationKind,{...stored,items:[{id:"key/synthetic/synthetic-key-1",result:"Pass"}]},id);
    await call("audits/"+audit+"/collection/"+period+"/population",{status:409});
    await call("audits/"+audit+"/sample",{body:{mode:"collection",period},status:409});
    await call("pack/"+audit+"?format=zip",{status:409});
    await db.put(populationKind,stored,id);
    const [daily]=await db.list("collection-receipts");
    daily.receipts=daily.receipts.map(r=>r.control===control ? {...r,assertion:{...r.assertion,result:"Pass"}} : r);
    await db.put("collection-receipts",daily,daily.id);
    const listed=await call("audits/"+audit+"/collection");
    expect(listed.receipts[0].intact).toBe(false);
    await call("pack/"+audit+"/zip",{status:409});
    await call("audits/"+audit+"/collection/"+period+"/population",{status:404});
  });
  it("reports a pruned population instead of packing it", async ()=>{
    bucket(populationKind).clear();
    await call("audits/"+audit+"/collection/"+period+"/population",{status:404});
    const zip=readZip(Buffer.from(await (await call("pack/"+audit+"?format=zip",{raw:true})).arrayBuffer()));
    expect(zip["collection/index.csv"].toString()).toContain("Pruned by retention");
  });
});
