/**
 * Scoped machine credentials on real Express routes over loopback.
 * Persistence, storage and identity resolution are synthetic fixtures.
 */
import { beforeAll, beforeEach, afterAll, it, expect, describe, vi } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { seal, open } from "./crypto.mjs";
import { testAddress } from "./test-address.mjs";
import { issueToken, matches, view } from "./machine-credentials.mjs";

const tenant=randomUUID(), key=randomBytes(32), objects=new Map(), rows=new Map(), sessions=new Map();
const bucket=kind=>rows.get(kind) ?? rows.set(kind,new Map()).get(kind);
const db={
  policies:{evaluate:vi.fn(async ([row])=>[{decision:row.result==="Passed"?"pass":"fail"}])},
  reserveLogin:async()=>true, resetLogin:async()=>{},
  list:async kind=>[...bucket(kind).values()].map(r=>({...r})),
  lockRecord:async (kind,id)=>{ const r=bucket(kind).get(id); return r ? {...r} : null; },
  put:async (kind,data,id=randomUUID())=>{ bucket(kind).set(id,{...data,id,updated:new Date()}); return id; },
  transaction:async work=>work(db), withCollectionLock:async work=>work(db),
  remember:async (kind,id,value)=>sessions.set(kind+id,value),
  recall:async (kind,id,consume)=>{ const v=sessions.get(kind+id); if (consume) sessions.delete(kind+id); return v && {...v}; },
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

let server, app, base, origin;
const sid={admin:randomUUID(),editor:randomUUID(),viewer:randomUUID(),auditor:randomUUID()};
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
  rows.clear(); objects.clear(); sessions.clear();
  await db.remember("session",sid.admin,{local:true});
  for (const role of ["editor","viewer","auditor"]) await db.remember("session",sid[role],{email:testAddress(role)});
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
// Scripts send no cookie and no Origin header.
const machine=(path,token,{body,type="application/json",method="POST"}={})=>fetch(base+path,{method,
  headers:{...(token ? {authorization:"Bearer "+token} : {}),...(type ? {"content-type":type} : {})},
  body:body===undefined?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body)});
const frame=(meta,bytes)=>Buffer.concat([Buffer.from(JSON.stringify(meta)+"\n"),bytes]);
const report=Buffer.from(JSON.stringify({job:"nightly-backup",volumes:12,failed:0})+"\n");
const sha=b=>createHash("sha256").update(b).digest("hex");
const evidenceMeta=(Control,extra={})=>({title:"Backup report",Control,filename:"report.json",size:report.length,sha256:sha(report),...extra});
const control=async(extra={})=>db.put("controls",{title:"Nightly backups complete",Owner:"Infrastructure","Test result":"Not run",...extra});
const create=async(body={})=>call("machine-credentials",{body:{title:"Backup job",scopes:["evidence:write","tests:write"],expiresInDays:30,...body}});

describe("administration", ()=>{
  it("shows the token once and stores only a SHA-256 hash", async ()=>{
    const created=await create();
    expect(created.token).toMatch(/^cskm_[a-f0-9-]{36}_[A-Za-z0-9_-]{43}$/);
    expect(created).toMatchObject({title:"Backup job",state:"Active",scopes:["evidence:write","tests:write"],fingerprint:sha(created.token).slice(0,12)});
    const [stored]=await db.list("machine-credentials");
    expect(stored.hash).toBe(sha(created.token));
    expect(stored).not.toHaveProperty("hint");
    expect(JSON.stringify([...rows.values()].map(m=>[...m.values()]))).not.toContain(created.token);
    const listed=await call("machine-credentials");
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(stored.hash);
    expect(listed[0]).not.toHaveProperty("token");
    expect((await db.list("events")).map(e=>e.title)).toContain("Machine credential created");
  });
  it("is admin only for list, create, rotate and revoke", async ()=>{
    const {id}=await create();
    for (const role of ["editor","viewer","auditor"]) {
      const cookie=as(role);
      await call("machine-credentials",{cookie,status:403});
      await call("machine-credentials",{cookie,body:{title:"x",scopes:["tests:write"],expiresInDays:1},status:403});
      for (const action of ["rotate","revoke"]) await call("machine-credentials/"+id+"/"+action,{cookie,body:{},status:403});
    }
    await call("machine-credentials",{cookie:"",status:401});
  });
  it("validates scopes, expiry, names and control lists", async ()=>{
    const known=await control();
    for (const body of [{scopes:["admin"]},{scopes:[]},{scopes:["tests:write","tests:write"]},{expiresInDays:0},{expiresInDays:366},
      {expiresInDays:1.5},{title:""},{title:"x".repeat(81)},{title:"bad\u0000name"},{controls:[randomUUID()]},{controls:["not-an-id"]}])
      await call("machine-credentials",{body:{title:"Job",scopes:["tests:write"],expiresInDays:30,...body},status:400});
    expect((await create({controls:[known]})).controls).toEqual([known]);
    await call("machine-credentials/not-an-id/revoke",{body:{},status:400});
    await call("machine-credentials/"+randomUUID()+"/rotate",{body:{},status:404});
  });
  it("compares hashes in constant time and never accepts an empty hash", ()=>{
    const {token,hash}=issueToken(randomUUID());
    expect(matches(token,hash)).toBe(true);
    expect(matches(token,null)).toBe(false);
    expect(matches(token.slice(0,-1)+(token.endsWith("A")?"B":"A"),hash)).toBe(false);
    expect(view({id:"x",hash,revokedAt:null,expiresAt:new Date(Date.now()-1).toISOString()}).state).toBe("Expired");
    expect(view({id:"x",hash})).not.toHaveProperty("hash");
  });
});

describe("evidence and test pushes", ()=>{
  it("seals pushed evidence and records a test result with audit events", async ()=>{
    const target=await control();
    const {token,id:credential}=await create();
    const pushed=await machine("machine/v1/evidence",token,{type:"application/octet-stream",body:frame(evidenceMeta(target),report)});
    expect(pushed.status).toBe(201);
    const evidence=await pushed.json();
    expect(evidence.digest).toBe(sha(report));
    const stored=await db.lockRecord("evidence-vault",evidence.id);
    expect(stored).toMatchObject({Control:target,source:"machine",machineCredential:credential,uploadedBy:"Machine credential: Backup job",form:"file"});
    expect(open(key,[tenant,"objects",stored.object,1],objects.get(stored.object))).toEqual(report);
    const tested=await machine("machine/v1/controls/"+target+"/test",token,{body:{result:"Passed",note:"Nightly job: see report",evidenceId:evidence.id}});
    expect(tested.status).toBe(201);
    expect(await db.lockRecord("controls",target)).toMatchObject({"Test result":"Passed"});
    const [test]=await db.list("control-tests");
    expect(test).toMatchObject({source:"machine",result:"Passed",evidenceId:evidence.id,machineCredential:credential});
    const events=(await db.list("events")).filter(e=>e.actorRole==="machine");
    expect(events.map(e=>e.title).sort()).toEqual(["Machine control test","Machine evidence push"]);
    expect(JSON.stringify(events)).not.toContain(token);
    expect((await db.lockRecord("machine-credentials",credential)).lastUsedAt).toBeTruthy();
  });
  it("enforces scopes, control lists and automated check ownership", async ()=>{
    const allowed=await control(), other=await control(), bound=await control({check:"aws-root-mfa"});
    const tests=(await create({scopes:["tests:write"],controls:[allowed,bound]})).token;
    const evidence=(await create({scopes:["evidence:write"],controls:[allowed]})).token;
    expect((await machine("machine/v1/evidence",tests,{type:"application/octet-stream",body:frame(evidenceMeta(allowed),report)})).status).toBe(403);
    expect((await machine("machine/v1/controls/"+allowed+"/test",evidence,{body:{result:"Passed",note:"ok"}})).status).toBe(403);
    expect((await machine("machine/v1/evidence",evidence,{type:"application/octet-stream",body:frame(evidenceMeta(other),report)})).status).toBe(403);
    expect((await machine("machine/v1/controls/"+other+"/test",tests,{body:{result:"Passed",note:"ok"}})).status).toBe(403);
    expect((await machine("machine/v1/controls/"+bound+"/test",tests,{body:{result:"Passed",note:"ok"}})).status).toBe(409);
    const unrestricted=await create();
    expect((await machine("machine/v1/evidence",unrestricted.token,{type:"application/octet-stream",body:frame(evidenceMeta(bound),report)})).status).toBe(409);
    // Evidence from another credential cannot back this credential's result.
    const pushed=await (await machine("machine/v1/evidence",evidence,{type:"application/octet-stream",body:frame(evidenceMeta(allowed),report)})).json();
    expect((await machine("machine/v1/controls/"+allowed+"/test",tests,{body:{result:"Passed",note:"ok",evidenceId:pushed.id}})).status).toBe(400);
    expect(await db.list("control-tests")).toEqual([]);
  });
  it("grants no session, admin, record, credential or exception access", async ()=>{
    const target=await control();
    const exception=await db.put("exceptions",{Control:target,State:"Requested",Expires:"2099-01-01"});
    const {token,id}=await create();
    for (const [path,method] of [["data/controls","GET"],["data/events","GET"],["machine-credentials","GET"],["config","GET"],
      ["data/exceptions","POST"],["connectors/exceptions/"+exception,"POST"],["machine-credentials","POST"],
      ["machine-credentials/"+id+"/revoke","POST"],["invite","POST"],["export","POST"],["pack/"+randomUUID(),"GET"]]) {
      const response=await machine(path,token,{method,body:method==="POST"?{decision:"Approved",note:"x",title:"x"}:undefined});
      // The public configuration route answers, but the token resolves to no role.
      if (path==="config") expect((await response.json()).role).toBeNull();
      else expect(response.status,path).toBeGreaterThanOrEqual(400);
    }
    // Origin-bearing requests with the token still have no session.
    const withOrigin=await fetch(base+"data/exceptions",{method:"POST",headers:{origin,authorization:"Bearer "+token,"content-type":"application/json"},body:"{}"});
    expect(withOrigin.status).toBe(401);
    expect((await db.lockRecord("exceptions",exception)).State).toBe("Requested");
    expect((await db.lockRecord("machine-credentials",id)).revokedAt).toBeUndefined();
    expect((await machine("machine/v1/other",token)).status).toBe(404);
    expect((await machine("machine/v1/evidence",token,{method:"GET"})).status).toBe(404);
  });
  it("rejects revoked, expired, rotated, tampered and query string tokens", async ()=>{
    const target=await control();
    const body={result:"Failed",note:"Synthetic failure"};
    const test=token=>machine("machine/v1/controls/"+target+"/test",token,{body});
    const revoked=await create();
    await call("machine-credentials/"+revoked.id+"/revoke",{body:{}});
    expect((await test(revoked.token)).status).toBe(401);
    await call("machine-credentials/"+revoked.id+"/rotate",{body:{},status:409});
    expect((await db.lockRecord("machine-credentials",revoked.id)).hash).toBeNull();
    const expired=await create();
    const row=await db.lockRecord("machine-credentials",expired.id);
    await db.put("machine-credentials",{...row,expiresAt:new Date(Date.now()-1000).toISOString()},expired.id);
    expect((await test(expired.token)).status).toBe(401);
    const rotating=await create();
    const rotated=await call("machine-credentials/"+rotating.id+"/rotate",{body:{expiresInDays:7}});
    expect(rotated.token).not.toBe(rotating.token);
    expect((await test(rotating.token)).status).toBe(401);
    expect((await test(rotated.token)).status).toBe(201);
    const flipped=rotated.token.slice(0,-1)+(rotated.token.endsWith("A")?"B":"A");
    for (const token of [flipped,"cskm_"+randomUUID()+"_"+"A".repeat(43),"not-a-token",""]) expect((await test(token)).status).toBe(401);
    expect((await fetch(base+"machine/v1/controls/"+target+"/test?token="+rotated.token,{method:"POST",
      headers:{authorization:"Bearer "+rotated.token,"content-type":"application/json"},body:JSON.stringify(body)})).status).toBe(400);
    expect((await machine("machine/v1/controls/"+target+"/test?%74oken=x",rotated.token,{body})).status).toBe(400);
    expect((await machine("MACHINE/v1/controls/"+target+"/test",rotated.token,{body:{...body,note:"x".repeat(17000)}})).status).toBe(413);
    const events=(await db.list("events")).map(e=>e.title);
    expect(events).toEqual(expect.arrayContaining(["Machine credential revoked","Machine credential rotated"]));
  });
  it("validates input, content types and size limits", async ()=>{
    const target=await control();
    const {token}=await create();
    const push=(meta,bytes=report,type="application/octet-stream")=>machine("machine/v1/evidence",token,{type,body:frame(meta,bytes)});
    for (const meta of [evidenceMeta(target,{sha256:"0".repeat(64)}),evidenceMeta(target,{size:undefined}),evidenceMeta(target,{size:1}),evidenceMeta(target,{title:""}),
      evidenceMeta(target,{title:"x".repeat(201)}),evidenceMeta(target,{filename:"report.exe"}),evidenceMeta("not-an-id"),
      evidenceMeta(target,{"Cadence days":"0"}),evidenceMeta(target,{Description:7})])
      expect((await push(meta)).status,JSON.stringify(meta)).toBe(400);
    expect((await push(evidenceMeta(randomUUID()))).status).toBe(404);
    expect((await push(evidenceMeta(target),report,"application/json")).status).toBe(415);
    expect((await machine("machine/v1/evidence",token,{type:"application/octet-stream",body:Buffer.from("x".repeat(70000)+"\n")})).status).toBe(400);
    const test=body=>machine("machine/v1/controls/"+target+"/test",token,{body});
    for (const body of [{result:"Error",note:"x"},{result:"Passed",note:""},{result:"Passed",note:"x".repeat(2001)},{result:"Passed",note:"x",evidenceId:"bad"}])
      expect((await test(body)).status).toBe(400);
    expect((await machine("machine/v1/controls/"+target+"/test",token,{body:{result:"Passed",note:"x".repeat(17000)}})).status).toBe(413);
    expect((await machine("machine/v1/controls/"+target+"/test",token,{type:"text/plain",body:"Passed"})).status).toBe(415);
    expect(await db.list("evidence-vault")).toEqual([]);
  });
  it("rate limits each credential", async ()=>{
    const target=await control();
    const {token}=await create();
    const statuses=[];
    for (let i=0;i<31;i++) statuses.push((await machine("machine/v1/controls/"+target+"/test",token,{body:{result:"Passed",note:"Run "+i}})).status);
    expect(statuses.slice(0,30).every(s=>s===201)).toBe(true);
    expect(statuses[30]).toBe(429);
  });
});

describe("browser and bearer authentication boundaries", () => {
  it("requires exact Origin and rejects conflicting Fetch Metadata before logout", async () => {
    const cookie = as("admin");
    for (const headers of [{}, {origin:"null"}, {origin:origin+".invalid"}, {origin,"sec-fetch-site":"cross-site"},
      {origin,"sec-fetch-site":"same-site"}]) {
      expect((await fetch(base+"logout",{method:"POST",headers:{cookie,...headers}})).status).toBe(403);
      expect(await db.recall("session",sid.admin)).toEqual({local:true});
    }
    for (const method of ["POST","PUT","PATCH","DELETE"]) {
      expect((await fetch(base+"machine-credentials",{method,headers:{cookie}})).status).toBe(403);
    }
    expect((await fetch(base+"logout",{method:"POST",headers:{cookie,origin,"sec-fetch-site":"same-origin"}})).status).toBe(200);
    expect(await db.recall("session",sid.admin)).toBeUndefined();
  });

  it("requires same-origin evidence for the admin SSO test link", async () => {
    for (const headers of [{}, {"sec-fetch-site":"cross-site"}, {origin:"https://other.invalid"}]) {
      const response = await fetch(origin+"/sso/start?test=1",{headers:{cookie:as("admin"),...headers}});
      expect(response.status).toBe(403);
      expect(response.headers.has("set-cookie")).toBe(false);
    }
  });

  it("never substitutes an admin cookie for a bearer credential", async () => {
    for (const path of ["/scim/v2/Users","/api/machine/v1/evidence","/api/machine/v1/controls/"+randomUUID()+"/test"]) {
      expect((await fetch(origin+path,{method:"POST",headers:{cookie:as("admin")}})).status).toBe(401);
    }
  });

  it.each(["saml","oidc"])("rejects forged %s callbacks without consuming the flow", async protocol => {
    const previous = process.env.SSO_PROTOCOL;
    vi.stubEnv("SSO_PROTOCOL",protocol);
    try {
      const id=randomUUID(), state=randomUUID();
      const flow={provider:"local",protocol,state,until:Date.now()+300000,test:true};
      await db.remember("flow",id,flow);
      const callback = value => fetch(origin+"/sso/callback"+(protocol==="oidc" ? "?state="+value : ""),{
        method:protocol==="oidc" ? "GET" : "POST",redirect:"manual",
        headers:{cookie:as("admin")+"; flow="+id,origin:"https://idp.invalid"},
        body:protocol==="saml" ? new URLSearchParams({RelayState:value}) : undefined,
      });
      expect((await callback(randomUUID())).status).toBe(403);
      expect(await db.recall("flow",id)).toEqual(flow);
      // Matching state reaches the adapter. The synthetic provider cannot sign in.
      const response=await callback(state);
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe("/help/identity?test=failed");
      expect(await db.recall("flow",id)).toBeUndefined();
      expect((await callback(state)).status).toBe(403);
    } finally {
      vi.stubEnv("SSO_PROTOCOL",previous);
    }
  });
});
