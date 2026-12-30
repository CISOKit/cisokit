/**
 * Exercise the Express request pipeline with isolated sessions on loopback.
 * Storage and external services use test fixtures.
 */
import { assignedRequest, decideTrustRequest, visibleRows } from "./workflows.mjs";
import { lastTestOf, latestResultOf } from "../src/lib/control-gaps";
import { readZip } from "./audit-pack.mjs";
import { cloudMigration } from "./cloud-migration.mjs";
import { library, ticketSample } from "./inventory-import.mjs";
import { sendWebhook } from "./siem-audit.mjs";
vi.mock("./siem-audit.mjs", async original => ({...await original(), sendWebhook:vi.fn()}));
import { beforeAll, beforeEach, afterEach, afterAll, it, expect, vi } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { seal, open } from "./crypto.mjs";
import { testAddress } from "./test-address.mjs";
import { matchRule, trustRule, crmMatch } from "./trust-access.mjs";
import { explainPopulation } from "./audit-period.mjs";
import { levels } from "./model.mjs";
import { riskAssessment } from "./risk-register.mjs";
import { riskScore } from "../src/lib/risk-register/scoring";
import { drawSample } from "./sampling.mjs";
import { unpack, archiveNotice, kinds, restoreRecord } from "./archive.mjs";
import { GUEST_AGREEMENT_VERSION, guestAgreementText } from "./guest-agreement.mjs";

const tenant=randomUUID(), key=randomBytes(32), objects=new Map(), rows=new Map(), sessions=new Map();
const bucket=kind=>rows.get(kind) ?? rows.set(kind,new Map()).get(kind);
const mailFetch = vi.fn();
let reset;
const db={
  policies:{lock:async()=>{},evaluate:vi.fn(async ([row])=>[{decision:row.result==="Passed"?"pass":"fail"}])},
  reserveReset:async action=>{
    const count=(sessions.get("reset-limit:"+action) || 0)+1;
    sessions.set("reset-limit:"+action,count);
    return count<=30;
  },
  lockOperator:async()=>{},
  replaceReset:async (hash,scope)=>{reset={hash,scope,expires:Date.now()+900000};},
  consumeReset:async (hash,scope)=>{
    if (reset?.hash!==hash || reset.scope!==scope || reset.expires<=Date.now()) return false;
    reset=undefined;
    return true;
  },
  purgeSessions:async user=>{
    if (user===null) for (const [id,value] of sessions) if (value.local) sessions.delete(id);
  },
  reserveLogin:async()=>true,
  resetLogin:async()=>{},
  list:async kind=>[...bucket(kind).values()],
  listRecent:async (kind,n)=>[...bucket(kind).values()].reverse().slice(0,n),
  lockRecord:async (kind,id)=>bucket(kind).get(id),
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
  tenant,secret:()=>randomUUID(),auditDelivery:()=>({failed:0,dropped:0}),
  initialize:async()=>({version:1,key,keys:new Map([[1,key]])}),repository:()=>db,
  tx:async work=>work({query:async (sql,args)=>({rows:[await db.lockRecord(
    ...(sql.includes("kind='vendors'") ? ["vendors",args[0]] : args))].filter(row=>row!==undefined)})}),
}));
vi.mock("./runtime.mjs",()=>({collectorContext:()=>({})}));
vi.mock("./monitor.mjs",()=>({collect:async()=>{}}));
let storage;
vi.mock("./storage.mjs",()=>({
  check:async()=>storage?.check(),inspect:async()=>null,
  upload:async (ring,id,bytes)=>storage ? storage.upload(ring,id,bytes) : objects.set(id,seal(key,[tenant,"objects",id,1],bytes)),
  download:async (ring,id)=>storage ? storage.download(ring,id) : open(key,[tenant,"objects",id,1],objects.get(id)),
}));

let server, app, base, origin;
const admin="sid="+randomUUID();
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
  for (const key of ["AI_PROVIDER","AI_API_KEY","AI_BASE_URL","AI_MODEL","QUESTIONNAIRE_LLM_MODEL","QUESTIONNAIRE_LLM_URL"]) vi.stubEnv(key,"");
  const {createApi}=await import("./api.mjs");
  reset=undefined;
  mailFetch.mockReset();
  for (const key of ["EMAIL_PROVIDER","EMAIL_FROM","EMAIL_REPLY_TO","LOCAL_OPERATOR_EMAIL","LOCAL_PASSWORD_LOGIN",
    "AWS_SESSION_TOKEN","AWS_ACCESS_KEY_ID","AWS_SECRET_ACCESS_KEY","AWS_SES_REGION"]) vi.stubEnv(key,"");
  app=await createApi({fetch:mailFetch});
  vi.stubEnv("TRUST_WEBHOOK_URL","");
  sendWebhook.mockReset();
  rows.clear();
  objects.clear();
  sessions.clear();
  await db.remember("session",admin.slice(4),{local:true});
});
afterEach(async()=>{
  storage=undefined;
  vi.unstubAllGlobals();
  vi.stubEnv("QUESTIONNAIRE_LLM_URL","");
  vi.stubEnv("TRUST_CRM_URL","");
});
afterAll(async()=>{
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve=>server.close(resolve));
});
async function call(path,body,cookie=admin,status=200) {
  const response=await fetch(base+path,{method:body===undefined?"GET":"POST",
    headers:{origin,cookie,"content-type":"application/json"},body:JSON.stringify(body)});
  expect(response.status,path).toBe(status);
  return response;
}
const get=async path=>(await call(path)).json();
const save=async (kind,row)=>(await (await call("data/"+kind,row)).json()).id;

// Exercise real group mapping and invite scope instead of bypassing authentication.
async function member(role) {
  const sid = randomUUID();
  vi.stubEnv("SSO_JIT","true");
  vi.stubEnv("SSO_GROUP_ROLES",JSON.stringify({viewer:"viewer",editor:"editor",auditor:"auditor",guest:"guest"}));
  await db.remember("session",sid,{email:testAddress(role),groups:[role]});
  return "sid="+sid;
}

function configureEmail() {
  for (const [key,value] of Object.entries({EMAIL_PROVIDER:"ses",AWS_SES_REGION:"us-west-2",AWS_ACCESS_KEY_ID:"fixture",
    AWS_SECRET_ACCESS_KEY:"fixture-secret",EMAIL_FROM:testAddress("sender"),LOCAL_OPERATOR_EMAIL:testAddress("operator")}))
    vi.stubEnv(key,value);
  mailFetch.mockResolvedValue({ok:true});
}

it("restricts status and test email to admins and limits attempts",async()=>{
  for (const [cookie,status] of [["",401],[await member("viewer"),403]]) {
    await call("email/status",undefined,cookie,status);
    await call("email/test",{},cookie,status);
  }
  expect(await get("email/status")).toMatchObject({configured:false});
  expect(await (await call("email/test",{})).json()).toMatchObject({configured:false,attempted:false});
  expect(mailFetch).not.toHaveBeenCalled();
  configureEmail();
  expect(await get("email/status")).toEqual({provider:"ses",configured:true,missing:[],fromDomain:"example.test"});
  for (let i=0;i<4;i++) expect(await (await call("email/test",{})).json()).toMatchObject({sent:true});
  await call("email/test",{},admin,429);
  expect(mailFetch).toHaveBeenCalledTimes(4);
});

it("keeps invitations, returns, owner digests, reviewer nudges and approvals successful when mail fails",async()=>{
  configureEmail();
  mailFetch.mockRejectedValue(Error("provider failure"));
  const email=testAddress("account");
  const control=await db.put("controls",{Owner:"Alex"});
  await db.put("people",{title:"Alex",Email:email});
  const audit=await db.put("audits",{Control:control,"Auditor email":testAddress("auditor")});
  const request=await db.put("auditor",{Audit:audit,Status:"Responded",Response:"private contents"});
  await call("invite",{audit,sendEmail:"true"});
  await call("access/campaign",{System:"Accounts"});
  expect(mailFetch).not.toHaveBeenCalled();
  const invite=await (await call("invite",{audit,sendEmail:true})).json();
  expect(invite.link).toContain(origin+"/invite#");
  expect(invite.email).toMatchObject({attempted:true,sent:false});
  await call("auditor/"+request+"/return",{reason:"private reason",sendEmail:true});
  expect((await db.lockRecord("auditor",request)).Status).toBe("Returned");
  expect(mailFetch.mock.calls[1][1].body).not.toMatch(/private contents|private reason/);
  for (const Owner of ["Alex",email,"missing"]) await db.put("actions",{Owner,"Due date":"2020-01-01"});
  await db.put("evidence-vault",{Owner:email,object:"private",uploadedAt:"2020-01-01"});
  const digest=await (await call("reminders/send",{sendEmail:true})).json();
  expect(digest.email).toEqual({attempted:1,sent:0,unresolved:1});
  expect(mailFetch.mock.calls[2][1].body).toContain("evidence due");
  await db.put("access",{Reviewer:email,Decision:"Pending"});
  await call("access/nudge",{},await member("viewer"),403);
  expect(await (await call("access/nudge",{})).json()).toMatchObject({email:{attempted:1,sent:0}});
  await call("public/request",{title:"Customer",email},"");
  const [trust]=await get("data/trust-requests");
  const doc=await save("trust",{title:"Document",Audience:"NDA approved",Readers:"Every approved reader",Statement:"Review"});
  const approval=await (await call("trust-requests/"+trust.id+"/approve",{documents:[doc],days:30,sendEmail:true})).json();
  expect(approval.link).toContain(origin+"/invite#");
  expect(approval.email.sent).toBe(false);
  const events=(await db.list("events")).filter(e=>e.kind==="email");
  expect(events.map(e=>e.template)).toEqual(["invite","returned","reminders","access","trust"]);
  expect(events.every(e=>e.outcome==="failed")).toBe(true);
  expect(JSON.stringify(events)).not.toContain(email);
});

const requestReset=async email=>(await call("password-reset/request",{email},"")).json();
it("checks the scoped reset digest under lock and purges only encrypted local sessions",async()=>{
  vi.stubEnv("TENANT_ID",tenant);
  vi.stubEnv("DATABASE_URL","postgres://localhost/fixture");
  vi.stubEnv("SIEM_WEBHOOK_URL","");
  const {repository}=await vi.importActual("./db.mjs");
  const hash=randomBytes(32).toString("hex"), scope=randomBytes(32).toString("hex");
  const users=[{local:true},{email:testAddress("employee")},{invite:randomUUID()},{local:true}];
  const rows=users.map((user,i)=>({lookup:String(i),ciphertext:seal(key,[tenant,"session",String(i)],JSON.stringify(user))}));
  const query=vi.fn(async(sql,args)=>{
    if (sql.startsWith("SELECT lookup FROM")) {
      expect(sql).toContain("expires>clock_timestamp() FOR UPDATE");
      expect(args).toEqual([tenant,scope]);
      return {rows:[{lookup:hash}]};
    }
    if (sql.startsWith("SELECT lookup,ciphertext")) return {rows};
    return {rowCount:1};
  });
  const store=repository({key},fn=>fn({query}));
  expect(await store.consumeReset("0".repeat(64),scope)).toBe(false);
  expect(query).toHaveBeenCalledOnce();
  expect(await store.consumeReset(hash,scope)).toBe(true);
  expect(query.mock.calls.at(-1)).toEqual([expect.stringContaining("expires>clock_timestamp()"),[tenant,hash]]);
  query.mockClear();
  await store.purgeSessions(null);
  expect(query.mock.calls.slice(1).map(([,args])=>args)).toEqual([[tenant,"0"],[tenant,"3"]]);
});

it("keeps disabled email actions isolated from webhooks and credential lookup",async()=>{
  const email=testAddress("operator");
  const audit=await db.put("audits",{"Auditor email":email});
  vi.stubEnv("LOCAL_OPERATOR_EMAIL",email);
  vi.stubEnv("REMINDER_WEBHOOK_URL","https://example.invalid");
  vi.stubEnv("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI","/fixture");
  vi.stubEnv("AWS_REGION","");
  vi.stubEnv("EMAIL_FROM",email);
  try {
    for (const provider of ["","unknown","ses"]) {
      vi.stubEnv("EMAIL_PROVIDER",provider);
      expect((await get("email/status")).configured).toBe(false);
      await call("email/test",{to:email});
      await call("invite",{audit,sendEmail:true});
      await call("access/nudge",{});
      await call("reminders/send",{sendEmail:true});
      await requestReset(email);
    }
    await call("reminders/send",{sendEmail:"true"});
    expect(sendWebhook).not.toHaveBeenCalled();
    expect(mailFetch).not.toHaveBeenCalled();
    expect((await db.list("events")).filter(row=>row.kind==="email")).toEqual([]);
    expect(reset).toBeUndefined();
  } finally {
    vi.stubEnv("REMINDER_WEBHOOK_URL","");
    vi.stubEnv("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI","");
  }
});

it("limits email digests and skips names that resolve to shared or disabled addresses",async()=>{
  configureEmail();
  for (const [title,Status] of [["Alex","Active"],["Other","Left"],["Taylor","Disabled"]]) {
    await db.put("people",{title,Status,Email:testAddress(title==="Taylor"?"taylor":"shared")});
    await db.put("actions",{Owner:title,"Due date":"2020-03-01"});
  }
  for (let i=0;i<5;i++) expect(await (await call("reminders/send",{sendEmail:true})).json())
    .toMatchObject({email:{attempted:0,unresolved:3}});
  await call("reminders/send",{sendEmail:true},admin,429);
  expect(mailFetch).not.toHaveBeenCalled();
});

it("binds recovery to the current operator and blocks disabled local sessions and credential writes",async()=>{
  configureEmail();
  await call("data/operator-credential",{hash:"override"},admin,404);
  expect(kinds).not.toContain("operator-credential");
  const email=process.env.LOCAL_OPERATOR_EMAIL;
  await requestReset(email);
  await vi.waitFor(()=>expect(mailFetch).toHaveBeenCalledOnce());
  const token=JSON.parse(mailFetch.mock.calls[0][1].body).Content.Simple.Body.Text.Data.split("#")[1];
  const confirm=()=>call("password-reset/confirm",{token,newPassword:randomUUID()},"",400);
  vi.stubEnv("LOCAL_OPERATOR_EMAIL",testAddress("replacement"));
  await confirm();
  vi.stubEnv("LOCAL_OPERATOR_EMAIL",email);
  const original=process.env.ADMIN_HASH;
  try {
    vi.stubEnv("ADMIN_HASH",["s1",randomBytes(16).toString("hex"),randomBytes(32).toString("hex")].join(":"));
    await confirm();
  } finally { vi.stubEnv("ADMIN_HASH",original); }
  vi.stubEnv("LOCAL_PASSWORD_LOGIN","off");
  await confirm();
  await call("email/status",undefined,admin,401);
  await call("config",undefined,admin);
  expect(await db.list("operator-credential")).toEqual([]);
});

it("refuses link delivery without the configured public origin",async()=>{
  configureEmail();
  const audit=await db.put("audits",{"Auditor email":testAddress("auditor")});
  try {
    vi.stubEnv("PUBLIC_ORIGIN","");
    expect(await get("email/status")).toMatchObject({configured:false,missing:["PUBLIC_ORIGIN"]});
    expect((await get("config")).passwordReset).toBe(false);
    expect(await (await call("invite",{audit,sendEmail:true})).json()).toMatchObject({email:{attempted:false}});
    expect(mailFetch).not.toHaveBeenCalled();
  } finally { vi.stubEnv("PUBLIC_ORIGIN",origin); }
});
it("returns a generic response, gates recovery on local login and rate limits requests",async()=>{
  const email=testAddress("operator");
  expect(await requestReset(email)).toEqual({ok:true});
  configureEmail();
  expect(await requestReset(testAddress("unknown"))).toEqual({ok:true});
  vi.stubEnv("LOCAL_PASSWORD_LOGIN","off");
  expect(await requestReset(email)).toEqual({ok:true});
  expect((await get("config")).passwordReset).toBe(false);
  vi.stubEnv("LOCAL_PASSWORD_LOGIN","");
  const prior=process.env.ADMIN_HASH;
  vi.stubEnv("ADMIN_HASH","");
  try {
    expect(await requestReset(email)).toEqual({ok:true});
    await requestReset(email);
    await call("password-reset/request",{email},"",429);
    expect(reset).toBeUndefined();
    expect(mailFetch).not.toHaveBeenCalled();
  } finally { vi.stubEnv("ADMIN_HASH",prior); }
});

it("applies the tenant reset limit across different client addresses",async()=>{
  sessions.set("reset-limit:request",29);
  for (const n of [1,2]) {
    const response=await fetch(base+"password-reset/request",{method:"POST",
      headers:{origin,"content-type":"application/json","x-forwarded-for":"192.0.2."+n},body:"{}"});
    expect(response.status).toBe(n===1?200:429);
  }
});

it("replaces and expires reset tokens, consumes once and rotates only local sessions",async()=>{
  configureEmail();
  const email=testAddress("operator"), newPassword=randomUUID();
  const publicConfig=await (await call("config",undefined,"")).json();
  expect(publicConfig.passwordReset).toBe(true);
  expect(JSON.stringify(publicConfig)).not.toContain(email);
  const issue=async()=>{
    const count=mailFetch.mock.calls.length;
    expect(await requestReset(email.toUpperCase())).toEqual({ok:true});
    await vi.waitFor(()=>expect(mailFetch).toHaveBeenCalledTimes(count+1));
    const body=JSON.parse(mailFetch.mock.calls.at(-1)[1].body).Content.Simple.Body.Text.Data;
    expect(body).toContain(origin+"/reset-password#");
    const token=body.split("#")[1];
    expect(reset.hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(JSON.stringify(await db.list("events"))).not.toContain(token);
    return token;
  };
  const confirm=(token,status)=>call("password-reset/confirm",{token,newPassword},"",status);
  const first=await issue(), second=await issue();
  await confirm(first,400);
  reset.expires-=900001;
  await confirm(second,400);
  const token=await issue();
  const other=await member("editor");
  const local=randomUUID();
  await db.remember("session",local,{local:true});
  const submit=()=>fetch(base+"password-reset/confirm",{method:"POST",headers:{origin,"content-type":"application/json"},
    body:JSON.stringify({token,newPassword})});
  expect((await Promise.all([submit(),submit()])).map(r=>r.status).sort()).toEqual([200,400]);
  await confirm(token,400);
  await confirm(token,429);
  expect(await db.recall("session",local)).toBeUndefined();
  expect(await db.recall("session",admin.slice(4))).toBeUndefined();
  expect(await db.recall("session",other.slice(4))).toBeDefined();
  const loggedIn=await call("login",{password:newPassword},"");
  await call("data/operator-credential",undefined,loggedIn.headers.get("set-cookie").split(";")[0],404);
  const original=process.env.ADMIN_HASH;
  const {encode}=await import("./operator.mjs");
  const replacement=randomUUID();
  vi.stubEnv("ADMIN_HASH",await encode(replacement));
  try {
    await call("login",{password:replacement},"",403);
    await call("login",{password:newPassword},"");
    vi.stubEnv("LOCAL_PASSWORD_LOGIN","off");
    await call("login",{password:newPassword},"",403);
  } finally { vi.stubEnv("ADMIN_HASH",original); vi.stubEnv("LOCAL_PASSWORD_LOGIN",""); }
  expect((await db.list("operator-credential"))[0].hash).toMatch(/^s1:/);
});

const tickets = {mode:"tickets", csv:'id,title\r\n2,"Release, two"\r\n1,First', size:1, seed:"ab".repeat(16)};
const packInput = {mode:"preview", format:"csv", title:"Internal", version:"1", source:"Team",
  content:"code,title,description\nA1,Inventory,List all systems\nA2,Review,Check access"};

it("keeps assignments separate from completed tests until a result is recorded",()=>{
  const tests = [{control:"c",at:"2026-01-01",result:"Failed"},
    {control:"c",source:"assigned",recordedAt:"2026-02-01",result:"Not run"}];
  expect(lastTestOf({id:"c"},tests)).toBe("2026-01-01");
  expect(latestResultOf({id:"c"},tests)).toBe("Failed");
  tests[1].result = "Passed";
  expect(latestResultOf({id:"c"},tests)).toBe("Passed");
});

it("limits engagement assignments and keeps NDA links out of reader projections",()=>{
  const email = testAddress("reader");
  const user = {role:"auditor",email,invite:"link",audit:"one"};
  expect(assignedRequest(user,{"Auditor email":email,Audit:"one"})).toBe(true);
  expect(assignedRequest(user,{"Auditor email":email,Audit:"two"})).toBe(false);
  const row = {id:"r",title:"Review",Status:"Pending",ndaEvidenceId:"private"};
  expect(decideTrustRequest(row,"approve").record.ndaEvidenceId).toBe("private");
  const visible = visibleRows({role:"guest",email},"trust",[{...row,Audience:"Public",Statement:"Shared"}]);
  expect(visible).toEqual([{title:"Review",Audience:"Public",Statement:"Shared"}]);
});

it("validates every cell, stable population IDs and library codes before storage",()=>{
  const sample = ticketSample(tickets);
  expect(ticketSample({...tickets,csv:'id,title\n1,First\n2,"Release, two"'})).toMatchObject({
    selected:sample.selected, populationSha256:sample.populationSha256, drawnRows:sample.drawnRows});
  expect(ticketSample({...tickets,csv:"title\nChange"}).selected).toEqual(["Change"]);
  for (const csv of ["id\n1\n1","id,title\n1","id\n\"unclosed","id\n\"ok\"more","id\n1\n\n2",
    "id,"+"x,".repeat(32)+"z\n1", "id\n"+Array.from({length:5001},(_,i)=>i).join("\n"),
    ...["=","+","-","@","\t","\r"].map(c=>'id,title\n1,"'+c+'bad"')])
    expect(()=>ticketSample({...tickets,csv})).toThrow();
  for (const value of [" =1","\uff0b1","@cmd","\ud800"]) {
    expect(()=>ticketSample({...tickets,csv:"id,title\n1,"+value})).toThrow();
    expect(()=>library({...packInput,title:value})).toThrow();
    expect(()=>library({...packInput,format:"json",content:JSON.stringify([{code:"A",title:value,description:"Check"}])})).toThrow();
  }
  expect(library({...packInput,format:"json",content:JSON.stringify([{code:"A",title:"Test",description:"Check"}])}).requirements).toHaveLength(1);
  expect(()=>library({...packInput,content:packInput.content.replace("A2","a1")})).toThrow();
});

it("assigns runs to writers, preserves collector results and replaces only matching cadence reminders",async()=>{
  const control = await db.put("controls",{title:"Access","Cadence days":"30"});
  const path = "controls/"+control+"/runs";
  const body = {owner:"Tester",status:"Scheduled",dueDate:new Date().toISOString().slice(0,10)};
  const collector = await db.put("control-tests",{control,result:"Not run"});
  for (const role of ["viewer","auditor","guest"]) await call(path,body,await member(role),403);
  for (const invalid of [{status:"Unknown"},{id:collector},{dueDate:"2025-02-29"},{evidenceId:randomUUID()}])
    await call(path,{...body,...invalid},admin,400);
  await call("controls/"+randomUUID()+"/runs",body,admin,400);
  const {id} = await (await call(path,body,await member("editor"))).json();
  expect(await get("reminders")).toMatchObject([{kind:"control-tests",id,owner:"Tester"}]);
  await call(path,{...body,dueDate:"2020-01-01"});
  expect(await get("reminders")).toHaveLength(2);
  const evidenceId = await db.put("evidence-vault",{title:"Record"});
  await call(path,{...body,id,status:"Exception"},admin,400);
  await call(path,{...body,id,status:"Passed",note:"Checked",evidenceId});
  expect(db.policies.evaluate).toHaveBeenCalledWith([{policy_key:"manual-control",control_id:control,subject:"control",result:"Passed"}],"Operator");
  expect((await db.lockRecord("control-tests",id)).evidenceId).toBe(evidenceId);
  expect(await db.lockRecord("control-tests",id)).toMatchObject({result:"Passed",note:"Checked",recordedBy:"Operator"});
  expect(await db.list("history")).toMatchObject([{previous:{id,status:"Scheduled"}}]);
  expect(await get("reminders")).toMatchObject([{state:"overdue"}]);
});

it("scopes engagement selection, ticket samples and ZIP packs to the audit",async()=>{
  const email = testAddress("auditor");
  const first = await db.put("audits",{title:"First","Auditor email":email});
  const second = await db.put("audits",{title:"Second","Auditor email":email});
  for (const Audit of [first,second]) await db.put("auditor",{Audit,title:Audit,"Auditor email":email});
  const invite = await db.put("invites",{role:"auditor",email,audit:first,expires:"2099-01-01"});
  const sid = randomUUID(), cookie = "sid="+sid;
  await db.remember("session",sid,{invite});
  expect(await (await call("engagements",undefined,cookie)).json()).toMatchObject([{id:first}]);
  expect(await (await call("engagements",undefined,await member("auditor"))).json()).toHaveLength(2);
  await call("engagements?engagement="+second,undefined,cookie,404);
  await call("data/auditor?engagement="+second,undefined,cookie,404);
  expect(await get("data/auditor?engagement="+second)).toMatchObject([{Audit:second}]);
  const path = "audits/"+first+"/sample";
  await call(path,{...tickets,csv:"title\n=1"},admin,400);
  await call(path,{...tickets,csv:"a".repeat(1048577)},admin,413);
  const draw = await (await call(path,tickets)).json();
  await call("audits/"+second+"/sample",tickets);
  expect(await get("data/audit-samples?engagement="+first)).toMatchObject([{id:draw.id}]);
  const entries = readZip(Buffer.from(await (await call("pack/"+first+"/zip")).arrayBuffer()));
  const manifest = JSON.parse(entries["manifest.json"]);
  expect(manifest.samples).toMatchObject([{audit:first,drawnRows:draw.drawnRows,seed:tickets.seed}]);
  expect(JSON.stringify(manifest)).not.toContain(second);
  for (const suffix of ["","/zip"]) await call("pack/"+second+suffix,undefined,cookie,403);
  const [visible] = await (await call("engagements",undefined,cookie)).json();
  expect(visible.samples).toEqual([expect.objectContaining({id:draw.id})]);
  expect(visible.samples[0]).not.toHaveProperty("drawnRows");
  await db.put("audits",{title:"First","Auditor email":email,closedAt:new Date().toISOString()},first);
  await call("invite",{audit:first},admin,409);
  const request = (await db.list("auditor")).find(r => r.Audit === first);
  await call("auditor/"+request.id+"/comment",{message:"Late"},cookie,409);
  const controlId = await db.put("controls",{title:"Review"});
  const id = await db.put("collection-playbooks",{auditId:first,controlId,title:"Frozen"});
  await call("collection-playbooks",{id,controlId,title:"Move",steps:[]},admin,409);
  const deleted = await fetch(base+"collection-playbooks/"+id,{method:"DELETE",headers:{origin,cookie:admin}});
  expect(deleted.status).toBe(409);
  await call(path,tickets,admin,409);
  expect((await get("pack/"+first)).samples).toHaveLength(1);
});

it("rejects stale assignments and orphan requests across list, search, review and download",async()=>{
  const cookie = await member("auditor");
  const other = await db.put("audits",{title:"Private audit","Auditor email":testAddress("other")});
  for (const Audit of [other,randomUUID()]) {
    const id = await db.put("auditor",{Audit,title:"Private title","Auditor email":testAddress("auditor"),objectId:randomUUID()});
    await call("auditor/"+id+"/file",undefined,cookie,404);
    for (const op of ["comment","return","accept"]) await call("auditor/"+id+"/"+op,{message:"Review",reason:"Review"},cookie,404);
  }
  for (const path of ["engagements","data/auditor","search"]) {
    const result = await call(path,path==="search"?{query:"Private"}:undefined,cookie);
    expect(await result.text()).not.toContain("Private");
  }
});

it("previews without writing, protects built-ins and maps an imported library",async()=>{
  await call("frameworks/load",{frameworks:["essentials"]});
  const before = await get("frameworks/state");
  const path = "frameworks/import";
  await call(path,packInput,await member("editor"),403);
  await call(path,{...packInput,content:packInput.content.replace("A2","A1")},admin,400);
  await call(path,{...packInput,content:"x".repeat(1048577)},admin,413);
  expect(await (await call(path,packInput)).json()).toMatchObject({requirementCount:2});
  expect(await get("frameworks/state")).toEqual(before);
  const commit = {...packInput,mode:"commit"};
  const {id} = await (await call(path,commit)).json();
  await call(path,commit,admin,409);
  const state = await get("frameworks/state");
  expect(state.loadedFrameworks[0]).toEqual(before.loadedFrameworks[0]);
  const pack = state.loadedFrameworks.find(f=>f.id===id);
  expect(pack.requirements).toHaveLength(2);
  const control = state.controls[0].id;
  await call("frameworks/map",{requirement:pack.requirements[0].id,control,remove:"false"},admin,400);
  await call("frameworks/map",{requirement:pack.requirements[0].id,control},await member("viewer"),403);
  await call("frameworks/map",{requirement:pack.requirements[0].id,control});
  expect((await get("frameworks/state")).loadedFrameworks.find(f=>f.id===id).mappedRequirements).toBe(1);
  const builtin = (await db.list("framework-requirements")).find(r=>r.framework==="essentials");
  await call("frameworks/map",{requirement:builtin.id,control},admin,400);
});

it("keeps signed documents private and delivers only an optional redacted notification",async()=>{
  const body = {title:"Customer",email:testAddress("reader"),reason:"Private"};
  await call("public/request",body,"");
  expect(sendWebhook).not.toHaveBeenCalled();
  vi.stubEnv("TRUST_WEBHOOK_URL","https://notify.example.test/");
  sendWebhook.mockRejectedValueOnce(Error("offline"));
  expect(await (await call("public/request",body,"")).json()).toEqual({ok:true});
  const [request,second] = await get("data/trust-requests");
  expect(sendWebhook).toHaveBeenCalledWith(process.env.TRUST_WEBHOOK_URL,null,expect.any(String),false);
  expect(JSON.parse(sendWebhook.mock.calls[0][2])).toEqual({requestId:second.id,audience:"Trust Center",timestamp:expect.any(String)});
  const evidenceId = await save("evidence-vault",{title:"Signed",file:Buffer.from("Signed").toString("base64")});
  const path = "trust-requests/"+request.id+"/nda";
  await call(path,{evidenceId},await member("editor"),403);
  await call(path,{evidenceId:randomUUID()},admin,400);
  await call(path,{evidenceId});
  expect((await get("data/trust-requests"))[0].ndaEvidenceId).toBe(evidenceId);
  expect(JSON.stringify(await get("public"))).not.toContain(evidenceId);
  const guest = await member("guest");
  await call("file/"+evidenceId,undefined,guest,403);
  await call("file/"+evidenceId,undefined,await member("auditor"),403);
  expect(JSON.stringify(await get("public/status"))).not.toContain(evidenceId);
  await call("data/trust-requests",undefined,guest,403);
  expect(await (await call("data/trust",undefined,guest)).text()).not.toContain(evidenceId);
});

it("requires vendor write permission for questionnaire runs, sign-off and downloads",async()=>{
  const path = "questionnaires/"+randomUUID();
  for (const role of ["viewer","auditor","guest"]) {
    const cookie = await member(role);
    for (const url of ["questionnaires",path,path+"/export/csv",path+"/export/md"]) await call(url,undefined,cookie,403);
    for (const url of ["questionnaires",path+"/edit",path+"/approve",path+"/polish"]) await call(url,{},cookie,403);
  }
  await call("questionnaires",undefined,"",401);
});

it("keeps model routing in server configuration and requires sign-off after polishing",async()=>{
  const localFetch = globalThis.fetch;
  const outbound = vi.fn(async () => Response.json({choices:[{message:{content:"We record {0} as Active."}}]}));
  vi.stubGlobal("fetch",(url,options)=>String(url).startsWith(base) ? localFetch(url,options) : outbound(url,options));
  await db.put("controls",{title:"MFA",Status:"Active"});
  const input = {csv:"Question\nMFA?",url:"https://client.invalid",QUESTIONNAIRE_LLM_URL:"https://client.invalid"};
  for (const value of [undefined,""]) {
    vi.stubEnv("QUESTIONNAIRE_LLM_URL",value);
    const run = await (await call("questionnaires",input)).json();
    await call("questionnaires/"+run.id+"/polish",{...input,index:0,revision:1},admin,404);
  }
  expect(outbound).not.toHaveBeenCalled();
  vi.stubEnv("QUESTIONNAIRE_LLM_URL","https://configured.invalid/chat");
  const run = await (await call("questionnaires",input)).json();
  const path = "questionnaires/"+run.id+"/polish";
  const body = {...input,index:0,revision:1,reviewer:"spoof",state:"Approved"};
  const polished = await (await call(path,body)).json();
  expect(outbound).toHaveBeenCalledTimes(1);
  expect(outbound.mock.calls[0][0].href).toBe("https://configured.invalid/chat");
  expect(outbound.mock.calls[0][1].redirect).toBe("error");
  expect(polished.rows[0]).toMatchObject({reply:'We record "MFA" as Active.',state:"Drafted"});
  expect(polished.rows[0].reviewer).toBeUndefined();
  outbound.mockRejectedValueOnce(Error("timeout"));
  const fallback = await (await call(path,{...body,revision:2})).json();
  expect(fallback.rows[0]).toEqual(run.rows[0]);
  expect(fallback.polishAccepted).toBe(false);
});

it("binds approval to the reviewed revision and session and reopens edited replies",async()=>{
  const editor = await member("editor");
  const run = await (await call("questionnaires",{csv:"Question\nFirst\nSecond"},editor)).json();
  const path = "questionnaires/"+run.id;
  expect(run.rows[0].state).toBe("Drafted");
  const body = {revision:1,index:0,reviewer:"spoof",approvedAt:"yesterday"};
  const approved = await (await call(path+"/approve",body,editor)).json();
  expect(approved.rows[0]).toMatchObject({state:"Approved",reviewer:testAddress("editor")});
  expect(Date.parse(approved.rows[0].approvedAt)).toBeGreaterThan(Date.now()-60000);
  await call(path+"/approve",body,editor,409);
  await call("questionnaires",{csv:"Question,State,Reviewer\nFirst,Approved,spoof"},editor);
  expect((await get(path)).rows[0]).toEqual(approved.rows[0]);
  await call("data/questionnaire-runs",approved,editor,404);
  await call("questionnaires/bad-id",undefined,editor,400);
  await call(path+"/edit",{...body,revision:2,reply:"x".repeat(16001)},editor,400);
  await call(path+"/edit",{...body,revision:2,reply:"bad\u0000text"},editor,400);
  for (const format of ["csv","md"]) {
    const output = await (await call(path+"/export/"+format,undefined,editor)).text();
    expect(output).toContain("First");
    expect(output).not.toContain("Second");
  }
  await call(path+"/edit",{...body,revision:2,reply:"Updated"},editor);
  const saved = (await get(path)).rows[0];
  expect(saved).toMatchObject({state:"Drafted",reply:"Updated"});
  expect(saved.reviewer).toBeUndefined();
  expect(saved.approvedAt).toBeUndefined();
  expect(await (await call(path+"/export/csv")).text()).not.toContain("Updated");
});

it("round trips inventory fields through encrypted backups and the migration ZIP",async()=>{
  const run = await (await call("questionnaires",{packId:"core-saas"})).json();
  await call("questionnaires/"+run.id+"/approve",{revision:1,index:0});
  const audit = await db.put("audits",{title:"Review"});
  await call("audits/"+audit+"/sample",tickets);
  await call("frameworks/import",{...packInput,mode:"commit"});
  await db.put("control-tests",{source:"assigned",status:"Scheduled",dueDate:"2026-12-25"});
  const bytes = Buffer.from("Signed agreement");
  const evidenceId = await save("evidence-vault",{title:"Agreement",file:bytes.toString("base64")});
  const request = await db.put("trust-requests",{title:"Request"});
  await call("trust-requests/"+request+"/nda",{evidenceId});
  const {object} = await db.lockRecord("evidence-vault",evidenceId);
  const passphrase = randomUUID();
  const {records,files} = unpack(passphrase,await (await call("export",{passphrase})).text());
  expect(files[object]).toBe(bytes.toString("base64"));
  const {zip,manifest} = await cloudMigration({...db,migrationSourceId:()=>tenant},async id=>Buffer.from(files[id],"base64"));
  expect(manifest.formatVersion).toBe(2);
  const entries = readZip(zip);
  expect(entries["evidence/"+object]).toEqual(bytes);
  expect(records["questionnaire-runs"][0].rows[0].state).toBe("Approved");
  for (const kind of ["questionnaire-runs","evidence-vault","control-tests","audit-samples","frameworks","framework-requirements","trust-requests"]) {
    expect(records[kind]).toEqual(JSON.parse(JSON.stringify(await db.list(kind))));
    expect(JSON.parse(entries["data/"+kind+".json"])).toEqual(records[kind]);
  }
  // Rehydrate an empty fixture using the restore kind list and original record IDs.
  rows.clear();
  for (const kind of kinds) {
    for (const {id,updated,...data} of records[kind] ?? []) await db.put(kind,restoreRecord(kind,data),id);
  }
  const restored = await get("questionnaires/"+run.id);
  expect(restored.rows.map(r=>r.reply)).toEqual(run.rows.map(r=>r.reply));
  expect(restored.rows.every(r=>r.state==="Drafted" && !r.reviewer && !r.approvedAt)).toBe(true);
  expect(await (await call("questionnaires/"+run.id+"/export/csv")).text()).not.toContain("CS-01");
  await call("questionnaires/"+run.id+"/approve",{revision:restored.revision,index:0});
  expect(await (await call("questionnaires/"+run.id+"/export/csv")).text()).toContain("CS-01");
});

it("rejects stale risk forms after approval and after a new treatment plan",async()=>{
  const risk={title:"Recovery",Owner:"Team",Likelihood:"High",Impact:"Medium",Response:"Accept",
    Treatment:"Temporary exception","Review date":"2099-01-01"};
  const id=await save("risks",risk);
  const [{revision}]=await get("data/risks");
  await call("risks/"+id+"/accept",{revision});
  const change={...risk,id,Response:"Mitigate",Treatment:"Run drill",expectedRevision:revision};
  await call("data/risks",change,admin,409);
  expect(await get("data/actions")).toHaveLength(0);
  const [approved]=await get("data/risks");
  expect(approved.acceptance).toBe("Approved");
  change.expectedRevision=approved.revision;
  await save("risks",change);
  await call("data/risks",{...change,Treatment:"Old plan"},admin,409);
  expect(await get("data/actions")).toMatchObject([{risk:id,title:"Run drill"}]);
});

it("deduplicates campaign accounts and links a single remediation to the decision",async()=>{
  for (const name of ["Reviewer","reviewer"]) await save("people",{title:name,Email:testAddress(name)});
  const start=async()=> (await call("access/campaign",{System:"Payroll"})).json();
  expect(await start()).toEqual({created:1});
  expect(await start()).toEqual({created:0});
  const [review]=await get("data/access");
  const decision={...review,Decision:"Rejected",Reviewer:"Team"};
  await save("access",decision);
  await save("access",decision);
  const [action]=await get("data/actions");
  await save("actions",{...action,Status:"Complete",access:randomUUID()});
  expect(await get("data/actions")).toMatchObject([{access:review.id,Status:"Complete"}]);
});

it("matches the illustrative heatmap for every cell and leaves missing residuals unscored",()=>{
  for (const Likelihood of levels) for (const Impact of levels) {
    const row={Likelihood,Impact};
    expect(riskAssessment(row)).toMatchObject({inherentScore:riskScore(Likelihood,Impact),residualScore:null});
    expect(riskAssessment({...row,"Residual likelihood":Impact,"Residual impact":Likelihood}).residualScore)
      .toBe(riskScore(Impact,Likelihood));
  }
});

it("creates a linked treatment, tracks owner changes, respects POAM overrides and expires old revisions",async()=>{
  const risk={title:"Recovery",Likelihood:"High",Impact:"Very High",Response:"Mitigate",
    Treatment:"Run a drill",Owner:"Platform","Review date":"2099-01-01","Residual likelihood":"Low"};
  await call("data/risks",risk,admin,400);
  risk["Residual impact"]="Medium";
  risk.id=await save("risks",risk);
  expect(await get("data/risks")).toMatchObject([{inherentScore:20,residualScore:6}]);
  const [action]=await get("data/actions");
  expect(action.risk).toBe(risk.id);
  await save("actions",{...action,"Due date":"2098-12-01"});
  await save("risks",{...risk,Owner:"Operations","Review date":"2099-02-01"});
  expect(await get("data/actions")).toMatchObject([{id:action.id,Owner:"Operations","Due date":"2098-12-01"}]);
  await save("actions",{...action,Status:"Closed"});
  await save("risks",risk);
  expect(await get("data/actions")).toMatchObject([{Status:"Closed"}]);
  risk.Response="Accept";
  await save("risks",risk);
  const [{revision}]=await get("data/risks");
  const path="risks/"+risk.id+"/accept";
  await call(path,{revision});
  expect((await get("data/risks"))[0].acceptance).toBe("Approved");
  await save("risks",{...risk,Treatment:"Reviewed exception"});
  await call(path,{revision},admin,409);
  expect((await get("data/risks"))[0].acceptance).toBe("Pending");
});

it("draws only authenticated uploads, reproduces the seed and validates pinned bytes at export",async()=>{
  const Control=await db.put("controls",{title:"Recovery"});
  const audit=await db.put("audits",{Control,title:"Review","Auditor email":testAddress("audit")});
  const file=Buffer.from("Synthetic review evidence").toString("base64");
  const id=await save("evidence-vault",{Control,title:"Upload",file});
  const path="audits/"+audit+"/sample";
  const {object}=await db.lockRecord("evidence-vault",id);
  const sealed=objects.get(object);
  objects.set(object,seal(key,[tenant,"objects",object,1],"Changed"));
  const failed=await call(path,{mode:"files"},admin,409);
  expect((await failed.json()).code).toBe("unverified-evidence");
  expect(await db.list("audit-samples")).toHaveLength(0);
  objects.set(object,sealed);
  await call(path,{mode:"files"});
  const pack=await get("pack/"+audit);
  const [draw]=pack.samples;
  expect(drawSample(draw.seed,draw.populationIds,draw.size)).toEqual([id]);
  expect(draw.selectedVersions).toMatchObject([{id,form:"file",version:1,sha256:pack.files[object].sha256}]);
  expect(pack.files[object].base64).toBe(file);
  objects.set(object,seal(key,[tenant,"objects",object,1],"Replaced"));
  await call("pack/"+audit,undefined,admin,409);
  await call("auditor/"+pack.requests[0].id+"/file",undefined,admin,409);
});

it("seeds one sealed practice attestation and requires a test auditor before sampling",async()=>{
  const setup={title:"Test workspace",provider:"local",starter:true,practice:true};
  await call("setup",setup);
  await call("setup",setup);
  const audits=await get("data/audits");
  expect(audits).toMatchObject([{practice:true,preview:{reasons:["no-auditor"],population:[{form:"attestation"}]}}]);
  const [{id,Control,title,Frequency}]=audits;
  const path="audits/"+id+"/sample";
  await call(path,{mode:"files"},admin,409);
  await save("audits",{id,Control,title,Frequency,"Auditor email":testAddress("practice")});
  await call(path,{mode:"files"});
  const pack=await get("pack/"+id);
  expect(pack.manifest.files).toMatchObject([{form:"attestation"}]);
  const attachment=pack.files[pack.requests[0].objectId];
  expect(JSON.parse(Buffer.from(attachment.base64,"base64").toString()).Description).toContain("Synthetic exercise only");
  const live=await save("audits",{title:"Live scope",Control,"Auditor email":testAddress("review")});
  await call("audits/"+live+"/sample",{mode:"files"},admin,409);
});

it("seeds a sealed CSV once, reproduces the draw and keeps it out of live audits",async()=>{
  const setup={title:"Test workspace",provider:"local",starter:true,practice:true,practiceFormat:"file"};
  await call("setup",{...setup,practiceFormat:"receipt"},admin,400);
  await call("setup",setup);
  await call("setup",setup);
  const audits=await get("data/audits");
  expect(audits).toMatchObject([{practice:true,preview:{population:[{form:"file"}]}}]);
  const [{id,Control,title,Frequency}]=audits;
  const [file]=await get("data/evidence-vault");
  expect(file.practice).toBe(true);
  expect(objects.size).toBe(1);
  const scope={Control,title,Frequency,"Auditor email":testAddress("practice")};
  await save("audits",{...scope,id});
  await call("audits/"+id+"/sample",{mode:"files"});
  const pack=await get("pack/"+id);
  const [draw]=pack.samples;
  expect(drawSample(draw.seed,draw.populationIds,draw.size)).toEqual([file.id]);
  expect(draw.selectedVersions).toMatchObject([{form:"file",sha256:file.digest}]);
  const attachment=pack.files[pack.requests[0].objectId];
  expect(Buffer.from(attachment.base64,"base64").toString()).toContain("Practice only,Sample B,Revoke");
  const live=await save("audits",{...scope,title:"Live scope"});
  await call("audits/"+live+"/sample",{mode:"files"},admin,409);
});

it("pins the historical digest, timestamp and title and excludes replay objects",()=>{
  const audit={Control:"a","Auditor email":"assigned","Period start":"2026-12-01","Period end":"2026-12-12"};
  const file={id:"one",Control:"a",object:"new",title:"New",uploadedAt:"2026-12-13",digest:"new"};
  const previous={...file,title:"Old",object:"old",digest:"old",uploadedAt:"2026-12-11"};
  const result=explainPopulation(audit,[file,{...previous,id:"two",source:"replay"}],[],[{kind:"evidence-vault",previous}]);
  expect(result.files).toMatchObject([previous]);
  expect(result.preview.population).toMatchObject([{title:"Old"}]);
});

it("keeps receipts separate from files and preserves both pins in an encrypted migration",async()=>{
  const Control=await db.put("controls",{title:"Access"});
  const audit=await db.put("audits",{Control,title:"Review","Auditor email":testAddress("audit")});
  const Evidence=await save("evidence-vault",{title:"Roster"});
  await save("evidence-mapping",{Control,Evidence,title:"Review roster"});
  const path="audits/"+audit+"/sample";
  await call(path,{mode:"files"},admin,409);
  await call(path,{mode:"requests"});
  const bytes=Buffer.from("Synthetic roster");
  await save("evidence-vault",{id:Evidence,title:"Roster",file:bytes.toString("base64")});
  await call(path,{mode:"files"});
  const pack=await get("pack/"+audit);
  expect(pack.manifest.files.map(f=>f.form).sort()).toEqual(["file","receipt"]);
  const passphrase=randomUUID();
  const bundle=await (await call("export",{passphrase})).text();
  expect(bundle.startsWith("CSK1.") && !bundle.includes("Synthetic roster")).toBe(true);
  const archive=unpack(passphrase,bundle);
  expect(archive.manifestVerified).toBe(true);
  expect(archive.notice).toEqual(archiveNotice);
  for (const request of archive.records.auditor) {
    expect(archive.manifest[request.objectId]).toBe(request.evidenceDigest);
    expect(archive.files[request.objectId]).toBe(pack.files[request.objectId].base64);
  }
  const {object}=await db.lockRecord("evidence-vault",Evidence);
  objects.set(object,seal(key,[tenant,"objects",object,1],"Changed"));
  await call("export",{passphrase},admin,400);
});

it("fails closed on malformed allowlist and CRM input and checks multiple Salesforce opportunities",async()=>{
  const rule=trustRule({type:"domain",value:"example.test",mode:"auto"});
  for (const row of [undefined,{}, {title:1,Email:testAddress("reader")},{title:"Customer",Email:[]}])
    expect(matchRule([rule],row)).toBeUndefined();
  const env={TRUST_CRM_PROVIDER:"salesforce",TRUST_CRM_URL:"https://review.my.salesforce.com",
    TRUST_CRM_TOKEN:randomUUID(),TRUST_QUALIFIED_STAGE:"Qualified"};
  const send=vi.fn(async()=>Response.json({records:[{IsWon:false,StageName:"Discovery"},{IsWon:true}]}));
  expect(await crmMatch(env,null,send)).toBe("Unavailable");
  expect(await crmMatch({...env,TRUST_CRM_URL:"https://example.test"},testAddress("reader"),send)).toBe("Unavailable");
  expect(send).not.toHaveBeenCalled();
  expect(await crmMatch(env,testAddress("reader"),send)).toBe("Customer");
});

it("preapproves a domain, limits the NDA scope and revokes active guest sessions with the rule",async()=>{
  const rule=await (await call("trust/rules",{type:"domain",value:"example.test",mode:"auto"})).json();
  const email=testAddress("reader");
  const submitted=await call("public/request",{title:"Customer",email},"");
  expect(await submitted.json()).toEqual({ok:true});
  const [request]=await get("data/trust-requests");
  expect(request).toMatchObject({Status:"Preapproved",rule:rule.id});
  const doc={Audience:"NDA approved",Readers:"Every approved reader",Statement:"Review"};
  const id=await save("trust",{...doc,title:"Permitted"});
  const other=await save("trust",{...doc,title:"Excluded"});
  const path="trust-requests/"+request.id+"/approve";
  for (const documents of [[],[id,id],[randomUUID()]]) await call(path,{documents},admin,400);
  const {link,id:invite}=await (await call(path,{documents:[id],days:90})).json();
  const accepted=await call("invite/accept",{token:new URL(link).hash.slice(1)},"");
  const guest=accepted.headers.get("set-cookie").split(";")[0];
  await call("trust/"+id+"/download",undefined,guest,403);
  await call("trust/acknowledge",{version:1},guest,403);
  const nda=await call("trust/acknowledge",{version:GUEST_AGREEMENT_VERSION},guest);
  const signed=nda.headers.get("set-cookie").split(";")[0];
  const runPath = "questionnaires/"+randomUUID();
  for (const path of ["questionnaires",runPath+"/edit",runPath+"/approve",runPath+"/polish"])
    await call(path,{},signed,403);
  await call(runPath+"/export/csv",undefined,signed,403);
  await call("trust/rules",undefined,signed,403);
  expect(await (await call("data/trust",undefined,signed)).json()).toMatchObject([{title:"Permitted"}]);
  await call("trust/"+other+"/download",undefined,signed,404);
  expect(await (await call("trust/"+id+"/download",undefined,signed)).text()).toContain("Review");
  await call("trust/rules/"+rule.id+"/revoke",{});
  await call("trust/"+id+"/download",undefined,signed,401);
  expect((await get("data/trust-requests"))[0].Status).toBe("Revoked");
  const events=await get("data/events");
  for (const action of ["view","download"])
    expect(events.filter(e=>e.action===action)).toMatchObject([{record:id,actor:email,invite,ndaVersion:GUEST_AGREEMENT_VERSION}]);
  const company=(await get("config")).company ?? undefined;
  const [agreement]=events.filter(e=>e.kind==="trust" && e.action==="acknowledge");
  expect(agreement).toMatchObject({record:invite,actor:email,version:GUEST_AGREEMENT_VERSION,documents:[id],
    textSha256:createHash("sha256").update(guestAgreementText(company)).digest("hex")});
  expect(Date.parse(agreement.acceptedAt)).not.toBeNaN();
  for (const action of ["request","approve","acknowledge","view","download","revoke"])
    expect(events.some(e=>e.kind.startsWith("trust") && e.action===action)).toBe(true);
});

it("supports direct denial and revocation without issuing duplicate invitations",async()=>{
  const email=testAddress("customer");
  await save("trust",{title:"Statement",Audience:"NDA approved","Approved email":email});
  for (const title of ["First","Second"]) await call("public/request",{email,title},"");
  const [first,second]=await get("data/trust-requests");
  const path=id=>"trust-requests/"+id+"/";
  await call(path(first.id)+"deny",{});
  await call(path(first.id)+"approve",{},admin,409);
  await call(path(second.id)+"approve",{},admin,400);
  const [statement]=await get("data/trust");
  await call(path(second.id)+"approve",{documents:[statement.id]});
  await call(path(second.id)+"approve",{documents:[statement.id]},admin,409);
  await call(path(second.id)+"revoke",{});
  expect((await get("data/trust-requests")).map(r=>r.Status).sort()).toEqual(["Declined","Revoked"]);
  expect(await get("data/invites")).toMatchObject([{revoked:true}]);
});

it("keeps the current POAM link across renamed milestones and distinguishes prior plans",async()=>{
  const risk={title:"Recovery",Likelihood:"High",Impact:"High",Response:"Mitigate",
    Treatment:"Run a drill",Owner:"Platform","Review date":"2099-01-01",treatmentAction:randomUUID()};
  risk.id=await save("risks",risk);
  const [first]=await get("data/actions");
  expect((await get("data/risks"))[0].treatmentAction).toBe(first.id);
  await save("actions",{...first,title:"Run regional exercise"});
  await save("risks",{...risk,Owner:"Operations"});
  expect(await get("data/actions")).toMatchObject([{id:first.id,title:"Run regional exercise",Owner:"Operations"}]);
  await save("risks",{...risk,Treatment:"Review recovery report"});
  const actions=await get("data/actions");
  expect(actions).toHaveLength(2);
  const current=actions.find(a=>a.id!==first.id);
  expect(current).toMatchObject({risk:risk.id,title:"Review recovery report"});
  expect((await get("data/risks"))[0].treatmentAction).toBe(current.id);
});

it("withdraws outstanding preapprovals when their rule is revoked",async()=>{
  const {id}=await (await call("trust/rules",{type:"domain",value:"example.test",mode:"auto"})).json();
  await call("public/request",{title:"Customer",email:testAddress("reader")},"");
  await call("public/request",{title:"Other",email:testAddress("reader","other.test")},"");
  await call("trust/rules/"+id+"/revoke",{});
  const [withdrawn,other]=await get("data/trust-requests");
  expect(withdrawn.Status).toBe("Revoked");
  expect(other.Status).toBe("Pending");
  await call("trust-requests/"+withdrawn.id+"/approve",{},admin,409);
  expect(await get("data/invites")).toHaveLength(0);
  expect(await get("data/events")).toContainEqual(expect.objectContaining({
    kind:"trust-requests",action:"revoke",record:withdrawn.id,rule:id}));
});

for (const provider of ["salesforce","webhook"]) {
  it(provider+" enriches the admin queue without issuing public access or disclosing the requester",async()=>{
    const salesforce=provider==="salesforce";
    vi.stubEnv("TRUST_CRM_PROVIDER",provider);
    vi.stubEnv("TRUST_CRM_URL",salesforce?"https://review.my.salesforce.com":"https://crm.example.test/check");
    vi.stubEnv("TRUST_CRM_TOKEN",randomUUID());
    vi.stubEnv("TRUST_QUALIFIED_STAGE","Qualified");
    const local=fetch, sent=[];
    vi.stubGlobal("fetch",async(url,options)=>{
      if (String(url).startsWith(base)) return local(url,options);
      sent.push({url:String(url),body:options.body,redirect:options.redirect});
      return Response.json(salesforce?{records:[{IsWon:false,StageName:"Qualified"}]}:
        {match:"Customer",role:"admin",Status:"Approved"});
    });
    const email=testAddress("synthetic");
    const response=await call("public/request",{title:"Example",email,name:"Reader",documents:"Summary"},"");
    expect(await response.json()).toEqual({ok:true});
    expect(sent).toHaveLength(1);
    expect(sent[0].redirect).toBe("error");
    if (salesforce) expect(new URL(sent[0].url).searchParams.get("q")).toContain("example.test");
    else expect(JSON.parse(sent[0].body)).toEqual({domain:"example.test"});
    expect(JSON.stringify(sent)).not.toContain("synthetic");
    const [request]=await get("data/trust-requests");
    expect(request).toMatchObject({crm:salesforce?"Qualified prospect":"Customer",Status:"Pending"});
    expect(await get("data/invites")).toHaveLength(0);
    const doc=await save("trust",{title:"Summary",Audience:"NDA approved","Approved email":email});
    const path="trust-requests/"+request.id+"/";
    await call(path+"approve",{days:30,documents:[doc]});
    const [invite]=await get("data/invites");
    expect(invite.role).toBe("guest");
    expect(await get("data/trust-requests")).toMatchObject([{expires:invite.expires,documents:[doc]}]);
    expect(await get("data/events")).toContainEqual(expect.objectContaining({
      action:"approve",record:request.id,documents:[doc],expires:invite.expires}));
    await call(path+"revoke",{});
    expect(await get("data/invites")).toMatchObject([{revoked:true}]);
  });
}

// Use an ephemeral local store only. Keep production storage code, the S3
// protocol and the SDK intact, changing just the container endpoint.
async function localStore(onTestFinished) {
  const port=Number(process.env.CISOKIT_TEST_STORE_PORT);
  if (!Number.isInteger(port) || port<1024 || port>65535) throw Error("Invalid loopback port");
  onTestFinished(()=>vi.doUnmock("@aws-sdk/client-s3"));
  vi.stubEnv("EVIDENCE_BUCKET","");
  const sdk=await vi.importActual("@aws-sdk/client-s3");
  vi.doMock("@aws-sdk/client-s3",()=>({...sdk,S3Client:class extends sdk.S3Client {
    constructor(options) {
      super({...options,endpoint:"http://127.0.0.1:"+port,maxAttempts:1});
    }
  }}));
  storage=await vi.importActual("./storage.mjs");
  for(let i=0;;i++) {
    try { await storage.check(); return; }
    catch (error) {
      if (i===159) throw Error("Store readiness failed "+error.name+" "+(error.$metadata?.httpStatusCode ?? ""));
      await new Promise(resolve=>setTimeout(resolve,500));
    }
  }
}

if (process.env.CISOKIT_BROWSER_TEST==="on") it("uses a fragment reset link and shows admin delivery controls",async()=>{
  configureEmail();
  await serveWorkspace();
  const {chromium}=await import("playwright");
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage({viewport:{width:360,height:800}});
    const fits=async selector=>expect(await page.locator(selector).evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    page.setDefaultTimeout(7000);
    await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.goto(origin);
    await page.getByText("Forgot password?").click();
    await page.getByLabel("Operator email").fill(testAddress("operator"));
    await fits("main");
    await page.getByRole("button",{name:"Request reset link"}).click();
    await page.getByText(/If the address matches/).waitFor();
    const link=JSON.parse(mailFetch.mock.calls[0][1].body).Content.Simple.Body.Text.Data.split("\n").at(-1);
    await page.goto(link);
    const password=randomUUID();
    await page.getByLabel(/New passphrase/).fill(password);
    expect(page.url()).toBe(origin+"/reset-password");
    await page.getByRole("button",{name:"Change passphrase"}).click();
    await page.getByText(/Passphrase changed/).waitFor();
    await page.goto(origin+"/setup");
    await page.getByLabel("Operator passphrase").fill(password);
    await page.getByRole("button",{name:"Sign in",exact:true}).click();
    await page.getByText(/Amazon SES from/).waitFor();
    expect(await page.getByLabel(/Test recipient/).evaluate(input=>input.required)).toBe(false);
    await page.getByRole("button",{name:"Send test email"}).click();
    await page.getByText("Test email accepted for delivery.").waitFor();
    await fits("[data-email-panel]");
    vi.stubEnv("LOCAL_OPERATOR_EMAIL","");
    await page.goto(origin+"/hosting");
    expect(await page.getByLabel(/Test recipient/).evaluate(input=>input.required)).toBe(true);
    vi.stubEnv("EMAIL_PROVIDER","");
    await page.goto(origin+"/hosting");
    await page.getByText("Optional email settings").click();
    await page.getByText("Email is not configured.",{exact:false}).first().waitFor();
    await fits("[data-email-panel]");
    expect(await page.getByRole("button",{name:"Send test email"}).count()).toBe(0);
    await page.getByRole("link",{name:"Email setup guide"}).click();
    await page.getByRole("heading",{name:"Outbound email setup"}).first().waitFor();
    vi.stubEnv("LOCAL_PASSWORD_LOGIN","off");
    await page.goto(origin);
    await page.getByText(/Sign-in is unavailable/).waitFor();
    expect(await page.getByText("Forgot password?").count()).toBe(0);
  } finally { await browser.close(); }
},60000);

// Build the SPA in memory and sign in from an empty browser context.
if (process.env.CISOKIT_BROWSER_TEST==="on") it("signs in and follows risk matrices, POAM, campaigns, questionnaires, sealed sampling and NDA access",async({onTestFinished})=>{
  if(process.env.CISOKIT_TEST_STORE_PORT) await localStore(onTestFinished);
  await serveWorkspace();
  await exerciseWorkspace();
},120000);

async function serveWorkspace() {
  const {build}=await import("vite");
  const {default:config}=await import("./vite.config.mjs");
  const bundle=await build({...config,configFile:false,logLevel:"error",
    build:{...config.build,write:false,emptyOutDir:false}});
  const assets=new Map(bundle.output.map(item=>["/"+item.fileName,item]));
  const api=app;
  app=(await import("express")).default();
  app.use((req,res)=>{
    if (req.path.startsWith("/api/")) return api(req,res);
    const item=assets.get(req.path) ?? assets.get("/index.html");
    res.type(item.fileName.split(".").at(-1)).send(item.type==="chunk"?item.code:item.source);
  });
}

if (process.env.CISOKIT_BROWSER_TEST==="on") it("manages vault uploads, revisions and confirmed selections in the browser",async()=>{
  await serveWorkspace();
  const {chromium} = await import("playwright");
  const browser = await chromium.launch({channel:process.env.CISOKIT_BROWSER_CHANNEL || undefined});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.context().addCookies([{name:"sid",value:admin.slice(4),url:origin}]);
    await db.put("setup",{title:"Workspace"});
    const Control = await db.put("controls",{title:"Access"});
    const vault = "evidence-vault";
    const locked = await save(vault,{title:"Original",file:Buffer.from("old").toString("base64")});
    await db.put("auditor",{Status:"Accepted",evidenceId:locked});
    await page.goto(origin+"/"+vault);
    const section = page.locator("[data-evidence-vault]");
    const button = name => section.getByRole("button",{name,exact:true});
    const dialog = page.getByRole("dialog");
    const file = name => ({name,mimeType:"text/plain",buffer:Buffer.from("report")});
    await section.locator("input[multiple]").setInputFiles([file("first.txt"),file("bad.exe")]);
    await section.getByRole("group",{name:"Upload evidence"}).evaluate(node=>{
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["more"],"last.txt"));
      node.dispatchEvent(new DragEvent("drop",{bubbles:true,dataTransfer}));
    });
    await section.getByLabel("Batch owner").fill("Team");
    await section.getByLabel("Batch control (optional)").selectOption(Control);
    await section.getByText("Override batch settings").last().click();
    await section.getByLabel("Owner for last.txt").fill("Analyst");
    await button("Upload queued files").click();
    await section.getByText(/2 files saved, 1 failed: Executable/).waitFor();
    expect((await db.list(vault)).slice(1)).toMatchObject([{Owner:"Team",Control},{Owner:"Analyst",Control}]);
    await section.getByLabel("Select last.txt").waitFor();
    await button("Clear queue").click();
    const search = section.getByRole("searchbox",{name:"Search Evidence"});
    await search.fill("first.txt");
    const [download] = await Promise.all([page.waitForEvent("download"),button("Download all (ZIP)").click()]);
    expect(download.suggestedFilename()).toBe("evidence.zip");
    const {readZip} = await import("./audit-pack.mjs");
    const archive = readZip(await (await import("node:fs/promises")).readFile(await download.path()));
    expect(Object.keys(archive)).toEqual(["001-first.txt","manifest.json"]);
    await search.fill("");
    await section.getByLabel("Select last.txt").check();
    const [selected] = await Promise.all([page.waitForEvent("download"),button("Download selected (ZIP)").click()]);
    const selectedZip = readZip(await (await import("node:fs/promises")).readFile(await selected.path()));
    expect(Object.keys(selectedZip)).toEqual(["001-last.txt","manifest.json"]);
    await section.getByLabel("Select Original").check();
    await button("Archive selected").click();
    await dialog.getByRole("button",{name:"Archive selected"}).click();
    await section.getByText(/1 locked audit item skipped. 1 item archived/).waitFor();
    await section.getByLabel("Select last.txt").waitFor({state:"detached"});
    await section.getByText("Show archived").click();
    await section.getByLabel("Select last.txt").waitFor();
    expect(await section.getByLabel("Select Original").count()).toBe(0);
    await button("Unarchive").click();
    await dialog.getByRole("button",{name:"Unarchive"}).click();
    await section.getByText("No archived evidence.").waitFor();
    await section.getByText("Back to active evidence").click();
    await section.getByLabel("Select last.txt").waitFor();
    await section.getByLabel("Select first.txt").check();
    await button("Reassign owner").click();
    await dialog.getByLabel("New owner").fill("Operations");
    await dialog.getByRole("button",{name:"Reassign owner"}).click();
    await section.getByText("1 item reassigned").waitFor();
    await section.getByRole("cell",{name:"Operations",exact:true}).waitFor();
    await section.getByLabel("Select first.txt").check();
    await button("Link to control").last().click();
    await dialog.locator("select").selectOption(Control);
    await dialog.getByRole("button",{name:"Link to control"}).click();
    await section.getByText(/1 unchanged/).waitFor();
    await section.getByLabel("Select all visible records").check();
    await button("Delete").last().click();
    await dialog.getByText("Cancel").click();
    await section.getByText("3 selected",{exact:true}).waitFor();
    await button("Delete").last().click();
    await dialog.getByRole("button",{name:"Delete",exact:true}).click();
    await section.getByText(/1 locked audit item skipped. 2 items deleted/).waitFor();
    await section.getByLabel("Select last.txt").waitFor({state:"detached"});
    await button("Edit").click();
    await dialog.getByLabel("Title").fill("Revised");
    await dialog.getByText("Save record").click();
    await section.getByText("Revised",{exact:true}).waitFor();
    await button("Upload new version").click();
    await dialog.locator("input[type=file]").setInputFiles(file("replacement.txt"));
    await dialog.getByText("Save record").click();
    await section.getByText("Version 3 saved").waitFor();
    expect((await db.lockRecord(vault,locked)).title).toBe("Original");
    await page.reload();
    await button("Delete").click();
    await dialog.getByRole("button",{name:"Delete",exact:true}).click();
    await section.getByText("1 item deleted").waitFor();
    expect((await db.lockRecord(vault,locked)).title).toBe("Original");
    await page.context().addCookies([{name:"sid",value:(await member("viewer")).slice(4),url:origin}]);
    await page.reload();
    await section.waitFor();
    expect(await section.locator("input[type=file], input[type=checkbox]").count()).toBe(0);
    expect(await button("Edit").count()).toBe(0);
  } finally { await browser.close(); }
},60000);

if (process.env.CISOKIT_BROWSER_TEST==="on") it("operates inventory forms and switches engagements in the browser",async()=>{
  await serveWorkspace();
  const {chromium} = await import("playwright");
  const browser = await chromium.launch({channel:process.env.CISOKIT_BROWSER_CHANNEL || undefined});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    page.setDefaultNavigationTimeout(30000);
    const errors = [];
    page.on("pageerror",error=>errors.push(error.message));
    await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.context().addCookies([{name:"sid",value:admin.slice(4),url:origin}]);
    await db.put("setup",{title:"Workspace"});
    const Control = await db.put("controls",{title:"Inventory check"});
    const audits = [];
    for (const title of ["Spring","Fall"]) {
      const Audit = await db.put("audits",{title,Control,Frequency:"Weekly","Auditor email":testAddress("audit")});
      audits.push(Audit);
      await db.put("auditor",{Audit,title:title+" request",Status:"Open","Auditor email":testAddress("audit")});
    }
    await page.goto(origin+"/controls");
    await page.getByRole("button",{name:"Assign test"}).click();
    await page.locator('select[name="control"]').selectOption(Control);
    await page.getByLabel("Tester",{exact:true}).fill("Reviewer");
    await page.locator('[name="dueDate"]').fill(new Date().toISOString().slice(0,10));
    await page.getByText("Save run",{exact:true}).click();
    await page.getByText("Edit run",{exact:true}).waitFor();
    const assigned = (await db.list("control-tests")).find(t => t.source === "assigned");
    await page.locator("#run-"+assigned.id).getByRole("link",{name:"Inventory check test"}).waitFor();
    await page.goto(origin+"/overview");
    const [summary] = await Promise.all([page.waitForEvent("download"), page.locator("[data-exec-download]").click()]);
    expect(summary.suggestedFilename()).toMatch(/\.md$/);
    await page.getByText(/Download started for .*\.md/).waitFor();
    await page.locator('a[href="/controls#run-'+assigned.id+'"]').click();
    await page.locator("#run-"+assigned.id).getByText("Due today").waitFor();
    await page.goto(origin+"/auditor");
    await page.getByRole("combobox",{name:"Engagement",exact:true}).selectOption(audits[1]);
    await page.getByText("Fall request",{exact:true}).first().waitFor();
    expect(await page.getByText("Spring request",{exact:true}).count()).toBe(0);
    await page.goto(origin+"/audits");
    await page.getByRole("combobox",{name:"Engagement",exact:true}).selectOption(audits[1]);
    await page.getByRole("button",{name:"Show details"}).first().click();
    await page.getByText("No collection playbooks",{exact:false}).waitFor();
    expect(await page.getByRole("link",{name:"Open requests in Auditor Portal"}).getAttribute("href")).toBe("/auditor?engagement="+audits[1]);
    await page.getByRole("button",{name:"Edit",exact:true}).click();
    await page.getByRole("combobox",{name:"Prior audit",exact:true}).selectOption(audits[0]);
    await page.getByLabel("Period start",{exact:true}).fill("2026-01-01");
    await page.getByRole("button",{name:"Save record"}).click();
    await page.getByText("Enter both period dates in order or leave both blank.").waitFor();
    await page.getByRole("button",{name:"Cancel",exact:true}).click();
    await page.getByText("Sample tickets from CSV").click();
    const csv = text => ({name:"data.csv",mimeType:"text/csv",buffer:Buffer.from(text)});
    await page.getByLabel("Ticket population").setInputFiles(csv(tickets.csv));
    await page.getByLabel("Sample size",{exact:true}).fill("1");
    await page.getByText("Draw ticket sample",{exact:true}).click();
    await page.getByText("Recorded samples (1)").click();
    await page.getByText("Drawn tickets").click();
    expect((await db.list("audit-samples"))[0].audit).toBe(audits[1]);
    const invite = await db.put("invites",{role:"auditor",email:testAddress("audit"),audit:audits[1],expires:"2099-01-01"});
    const sid = randomUUID();
    await db.remember("session",sid,{invite});
    const reviewer = await browser.newPage();
    reviewer.setDefaultTimeout(10000);
    reviewer.setDefaultNavigationTimeout(30000);
    await reviewer.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await reviewer.context().addCookies([{name:"sid",value:sid,url:origin}]);
    await reviewer.goto(origin+"/auditor?engagement="+audits[0]);
    await reviewer.getByText("0 of 1 requests answered").waitFor();
    await reviewer.getByText("2 tickets",{exact:true}).waitFor();
    expect(await reviewer.locator("body").textContent()).not.toContain("Spring");
    await reviewer.close();
    await page.goto(origin+"/control-crosswalk");
    await page.getByText("Import a requirement library").click();
    for (const [label,value] of [["Pack title","Internal"],["Version","1"],["Source","Team"]])
      await page.getByLabel(label,{exact:true}).fill(value);
    await page.getByLabel("Library file").setInputFiles(csv(packInput.content));
    await page.getByText("Preview library",{exact:true}).click();
    await page.getByText("Confirm import",{exact:true}).click();
    await page.getByText("Map a custom requirement").click();
    await page.getByText("Save mapping",{exact:true}).click();
    await page.getByText("Mapping saved.").waitFor();
    const evidenceId = await save("evidence-vault",{title:"Agreement",file:Buffer.from("Document").toString("base64")});
    await call("public/request",{email:testAddress("reader"),title:"Company"},"");
    await page.goto(origin+"/trust");
    await page.getByText("Signed NDA documents").click();
    await page.getByRole("combobox",{name:"Vault file",exact:true}).selectOption(evidenceId);
    await page.getByRole("button",{name:"Link signed NDA"}).click();
    await page.locator('a[href="/api/file/'+evidenceId+'"]').waitFor();
    await page.goto(origin+"/access");
    await page.getByRole("button",{name:"Start a review campaign"}).click();
    await page.getByLabel("System to review").fill("  ");
    await page.getByRole("button",{name:"Start review"}).click();
    await page.getByText("Enter the system to review.").waitFor();
    await page.getByLabel("System to review").fill("Practice");
    await page.getByRole("button",{name:"Start review"}).click();
    await page.getByText(/No new entries/).waitFor();
    await page.goto(origin+"/system#cloud-migration");
    await page.getByRole("button",{name:"Export for CISOKit Cloud"}).waitFor();
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
},120000);

if (process.env.CISOKIT_BROWSER_TEST==="on") it("separates customer drafts from vendor rounds in the browser",async()=>{
  await serveWorkspace();
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({channel:process.env.CISOKIT_BROWSER_CHANNEL || undefined});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.context().addCookies([{name:"sid",value:admin.slice(4),url:origin}]);
    await db.put("setup",{title:"Workspace"});
    await save("vendors",{title:"Practice vendor",Decision:"Pending"});
    await page.goto(origin+"/trust");
    await page.getByRole("link",{name:"Security Questionnaires"}).click();
    await page.getByRole("button",{name:"Generate templated drafts"}).click();
    await page.getByText("0 of 20 approved",{exact:true}).waitFor();
    await page.getByText("Approve a reply to enable export.").waitFor();
    await page.getByRole("button",{name:"Approve reply"}).click();
    await page.getByText(/Reply approved\. It is now included/).waitFor();
    await page.getByRole("link",{name:"Export approved CSV"}).waitFor();
    await page.getByRole("textbox",{name:"Reply"}).fill("Revised customer reply");
    await page.getByRole("button",{name:"Save draft",exact:true}).click();
    await page.getByText("0 of 20 approved",{exact:true}).waitFor();
    expect(await page.getByRole("link",{name:"Export approved CSV"}).count()).toBe(0);
    await page.getByText(/Draft saved\. Review and approve/).waitFor();
    await page.getByLabel("Review question").selectOption("19");
    await page.getByRole("button",{name:"Next unapproved reply"}).click();
    expect(await page.getByRole("textbox",{name:"Reply"}).inputValue()).toBe("Revised customer reply");
    await page.getByRole("button",{name:"Show details"}).first().click();
    await Promise.all([
      page.waitForEvent("load"),
      page.getByRole("button",{name:"Start questionnaire"}).click(),
    ]);
    await page.getByTestId("page-ready").waitFor();
    await page.getByRole("button",{name:"Hide details",exact:true}).first().click();
    await page.getByRole("button",{name:"Show details"}).first().click();
    await page.getByText("Download questionnaire",{exact:true}).waitFor();
    expect((await db.list("questionnaire-runs"))[0].rows[0].reply).toBe("Revised customer reply");
  } finally { await browser.close(); }
},60000);

if (process.env.CISOKIT_BROWSER_TEST==="on") it("guides a mobile administrator from an empty workspace to customer drafts",async()=>{
  await serveWorkspace();
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({channel:process.env.CISOKIT_BROWSER_CHANNEL || undefined});
  try {
    const page=await browser.newPage({viewport:{width:375,height:812}});
    page.setDefaultTimeout(8000);
    await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.context().addCookies([{name:"sid",value:admin.slice(4),url:origin}]);
    await call("setup",{title:"Empty workspace",provider:"local"});
    await page.goto(origin+"/setup");
    await page.getByTestId("page-ready").waitFor();
    expect(await page.locator("[name=starter]").isChecked()).toBe(false);
    expect(await page.locator("[name=practice]").isDisabled()).toBe(true);
    const nav=page.getByRole("navigation",{name:"Workspace"});
    await page.getByRole("button",{name:"Menu",exact:true}).click();
    expect(await nav.locator("[aria-current=page]").getAttribute("href")).toBe("/setup");
    await page.keyboard.press("Escape");
    expect(await nav.isVisible()).toBe(false);
    await page.goto(origin+"/auditor");
    await page.getByRole("button",{name:"Open Audit Manager"}).waitFor();
    await page.goto(origin+"/evidence-mapping");
    await page.getByRole("button",{name:"Open Controls",exact:true}).waitFor();
    await page.goto(origin+"/overview");
    await page.getByText(/22 compliance frameworks plus Essentials/).first().waitFor();
    expect(await page.locator("[data-step=audit] a").getAttribute("href")).toBe("/audits");
    await page.getByRole("link",{name:/Draft customer replies/}).click();
    await page.getByText(/54 questions in all/).waitFor();
    expect(await page.evaluate(()=>document.body.scrollWidth)).toBeLessThanOrEqual(375);
    await page.getByRole("button",{name:"Generate templated drafts"}).click();
    await page.getByText("0 of 20 approved",{exact:true}).waitFor();
    expect(await page.evaluate(()=>document.body.scrollWidth)).toBeLessThanOrEqual(375);
  } finally { await browser.close(); }
},60000);

async function exerciseWorkspace() {
  const {encode}=await import("./operator.mjs");
  const password=randomUUID();
  vi.stubEnv("ADMIN_HASH",await encode(password));
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({channel:process.env.CISOKIT_BROWSER_CHANNEL || undefined});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on("pageerror",()=>errors.push("page error"));
    page.on("response",r=>{if(r.status()>=400) errors.push(new URL(r.url()).pathname)});
    await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.goto(origin);
    await page.locator('[name="password"]').fill(password);
    await page.getByRole("button",{name:"Sign in",exact:true}).click();
    await page.waitForURL(origin+"/setup");
    await page.goto(origin+"/risks");
    const field=name=>page.locator('[name="'+name+'"]');
    await page.getByRole("button",{name:"New risk",exact:true}).first().click();
    await field("title").fill("Recovery exercise");
    await field("Owner").fill("Platform");
    await field("Treatment").fill("Run regional drill");
    await field("Response").selectOption("Mitigate");
    await field("Likelihood").selectOption("High");
    await field("Impact").selectOption("Very High");
    await field("Residual likelihood").selectOption("Low");
    await field("Residual impact").selectOption("Medium");
    await field("Review date").fill("2020-01-01");
    await page.getByRole("button",{name:"Save record"}).click();
    await page.locator('[data-heatmap="inherent"] [data-score="20"] button').first().waitFor();
    await page.getByRole("button",{name:"Residual risk",exact:true}).click();
    await page.locator('[data-heatmap="residual"] [data-score="6"] button').first().waitFor();
    await page.getByText("Overdue treatment actions (1)").waitFor();
    await page.getByText("Compare assessed risks (1)").click();
    await page.getByText("1 decreased \u00b7 0 unchanged \u00b7 0 increased",{exact:true}).waitFor();
    await page.getByText("Overdue treatment actions (1)").click();
    await page.getByRole("link",{name:"Run regional drill"}).first().click();
    await page.locator('a[data-linked-to="risk"]').click();
    const risk=page.locator("article").filter({hasText:"Recovery exercise"});
    await risk.waitFor();
    expect(new URL(page.url()).hash).toBe("#"+await risk.getAttribute("id"));

    const post=async(path,body)=>page.evaluate(async({path,body})=>{
      const response=await fetch("/api/"+path,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify(body)});
      if (!response.ok) throw Error("Fixture request failed "+path);
      return response.json();
    },{path,body});
    await post("setup",{title:"Practice",provider:"local",starter:true,practice:true,practiceFormat:"file"});
    const [audit]=await page.evaluate(async()=> (await fetch("/api/data/audits")).json());
    await post("data/audits",{...audit,"Auditor email":testAddress("practice")});
    await page.goto(origin+"/audits");
    const expand=()=>page.getByRole("button",{name:"Show details",exact:true}).first().click();
    await expand();
    await page.getByRole("button",{name:"Draw a reproducible sample"}).click();
    await page.getByText("Recorded sample of 1 from 1 evidence item").waitFor();
    const pack=await page.evaluate(async id=>(await fetch("/api/pack/"+id)).json(),audit.id);
    const object=pack.requests[0].objectId;
    expect(Buffer.from(pack.files[object].base64,"base64").toString()).toContain("Practice only,Sample B,Revoke");
    if (storage) expect(await storage.objectIds()).toContain(object);

    await post("data/people",{title:"Sample reviewer",Email:testAddress("reviewer"),Status:"Active"});
    await page.goto(origin+"/access");
    await page.getByRole("button",{name:"Start a review campaign"}).click();
    await page.getByLabel("System to review").fill("Practice system");
    await page.getByRole("button",{name:"Start review"}).click();
    await page.getByRole("row").filter({hasText:"Sample reviewer"}).getByRole("button",{name:"Edit",exact:true}).click();
    await field("Decision").selectOption("Rejected");
    await field("Reviewer").fill("Practice team");
    await page.getByRole("button",{name:"Save record"}).click();
    await page.getByRole("row").filter({hasText:"Sample reviewer"}).getByText("Rejected",{exact:true}).waitFor();
    await page.goto(origin+"/actions");
    await page.locator('a[data-linked-to="access"]').click();
    const rejected=page.locator("article").filter({hasText:"Sample reviewer"});
    await page.getByRole("row").filter({has:rejected}).getByText("Rejected",{exact:true}).waitFor();
    expect(new URL(page.url()).hash).toBe("#"+await rejected.getAttribute("id"));

    await post("data/vendors",{title:"Practice vendor",Decision:"Pending"});
    await page.goto(origin+"/vendors");
    await expand();
    await Promise.all([page.waitForEvent("load"),page.getByRole("button",{name:"Start questionnaire"}).click()]);
    await page.getByRole("button",{name:"Hide details",exact:true}).first().click();
    await expand();
    const answers=page.getByRole("textbox",{name:"Answer",exact:true});
    await answers.first().waitFor();
    expect(await answers.count()).toBe(10);
    for (const answer of await answers.all()) await answer.fill("Confirmed for practice");
    for (const status of await page.getByLabel("Item status").all()) await status.selectOption("Accepted");
    await Promise.all([page.waitForEvent("load"),page.getByRole("button",{name:"Save answers and review"}).click()]);
    const vendor=page.getByRole("row").filter({hasText:"Practice vendor"});
    await vendor.getByText("Responded",{exact:true}).waitFor();
    await vendor.getByRole("button",{name:"Edit",exact:true}).click();
    await field("Decision").selectOption("Approved");
    await page.getByRole("button",{name:"Save record"}).click();
    await vendor.getByText("Reviewed",{exact:true}).waitFor();
    expect((await get("data/vendors"))[0].reviewedAt).toBeTruthy();

    await page.goto(origin+"/system");
    await page.locator("[data-migrate]").click();
    const passphrase=randomUUID();
    await field("passphrase").fill(passphrase);
    const [file]=await Promise.all([page.waitForEvent("download"),
      page.getByRole("button",{name:"Download encrypted migration file"}).click()]);
    expect(file.suggestedFilename()).toBe("cisokit.cskx");
    const chunks=[];
    for await (const chunk of await file.createReadStream()) chunks.push(chunk);
    const bundle=Buffer.concat(chunks);
    const checksum=createHash("sha256").update(bundle).digest("hex");
    await page.getByText(new RegExp(checksum)).waitFor();
    const restored=unpack(passphrase,bundle.toString());
    expect(restored.manifestVerified).toBe(true);
    expect(restored.files[object]).toBe(pack.files[object].base64);
    const [savedRisk]=restored.records.risks;
    expect(restored.records.actions.some(a=>a.risk===savedRisk.id && a.id===savedRisk.treatmentAction)).toBe(true);
    expect(restored.records.vendors[0]["Questionnaire status"]).toBe("Reviewed");
    expect(restored.records.access[0].Decision).toBe("Rejected");

    const {id}=await post("data/trust",{title:"Review statement",Audience:"NDA approved",
      Readers:"Every approved reader",Statement:"Restricted review text"});
    await post("trust/rules",{type:"domain",value:"example.test",mode:"auto"});
    vi.stubEnv("TRUST_CRM_PROVIDER","salesforce");
    vi.stubEnv("TRUST_CRM_URL","https://review.my.salesforce.com");
    vi.stubEnv("TRUST_CRM_TOKEN",randomUUID());
    vi.stubGlobal("fetch",async url=>{
      if (url.hostname!=="review.my.salesforce.com" || !url.searchParams.get("q")?.includes("example.test"))
        throw Error("Unexpected CRM query");
      return Response.json({records:[{IsWon:true}]});
    });
    const guest=await browser.newPage();
    guest.on("pageerror",()=>errors.push("guest page error"));
    guest.setDefaultTimeout(6000);
    await guest.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await guest.goto(origin+"/public");
    await guest.getByRole("button",{name:"Request Access",exact:true}).click();
    await guest.getByLabel("Work email").fill(testAddress("reader"));
    await guest.getByLabel("Company",{exact:true}).fill("Synthetic customer");
    await guest.getByRole("dialog").getByRole("button",{name:"Request access",exact:true}).click();
    await guest.getByText(/Request received/).waitFor();
    await page.goto(origin+"/trust-requests");
    await page.getByText("CRM: Customer").waitFor();
    await page.getByText("Preapproved",{exact:true}).first().waitFor();
    await page.getByRole("checkbox",{name:/Review statement/}).check();
    await page.getByRole("button",{name:"Approve for 30 days"}).click();
    const invite=await page.getByLabel("Invite link").inputValue();
    await guest.evaluate(url=>location.assign(url),invite);
    const agree=guest.getByRole("button",{name:"I agree to the confidentiality terms"});
    await agree.waitFor();
    expect(await guest.locator("article").count()).toBe(0);
    await agree.click();
    await guest.getByRole("button",{name:"Show details",exact:true}).first().click();
    await guest.getByRole("link",{name:"Download statement"}).waitFor();
    const download=()=>guest.evaluate(async id=>(await fetch("/api/trust/"+id+"/download")).status,id);
    expect(await download()).toBe(200);
    await page.getByRole("button",{name:"Revoke approved request"}).click();
    await page.getByRole("row").filter({hasText:"Synthetic customer"}).getByText("Revoked",{exact:true}).first().waitFor();
    expect(await download()).toBe(401);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}


it("requires a different evidence uploader to accept a response", async () => {
  const evidence = randomUUID(), request = randomUUID(), object = randomUUID();
  await db.put("evidence-vault", {title:"Evidence", object, uploadedBy:"Operator"}, evidence);
  await db.put("auditor", {title:"Review", Status:"Responded", evidenceId:evidence, objectId:object}, request);
  await call("auditor/"+request+"/accept", {}, admin, 400);
  await call("auditor/"+request+"/accept", {reason:"Reviewed"}, admin, 403);
  await db.put("evidence-vault", {title:"Evidence", object, uploadedBy:"other@example.test"}, evidence);
  await call("auditor/"+request+"/accept", {reason:"Reviewed"}, admin);
  expect(bucket("auditor").get(request)).toMatchObject({Status:"Accepted", acceptedBy:"Operator"});
  expect(bucket("auditor").get(request).acceptedAt).toBeTruthy();
});

if (process.env.CISOKIT_BROWSER_TEST==="on") it("keeps keyboard focus in dialogs and recovers from failed reads",async()=>{
  await serveWorkspace();
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({channel:process.env.CISOKIT_BROWSER_CHANNEL || undefined});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(5000);
    await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await page.context().addCookies([{name:"sid",value:admin.slice(4),url:origin}]);
    await db.put("setup",{title:"Workspace"});
    const control=await db.put("controls",{title:"Check access"});
    await page.route("**/api/config",r=>r.fulfill({status:503}),{times:1});
    await page.goto(origin+"/access");
    await page.getByRole("button",{name:"Retry"}).click();
    await page.getByTestId("page-ready").waitFor();
    const focused=locator=>locator.evaluate(el=>el===document.activeElement);
    await page.keyboard.press("Tab");
    expect(await focused(page.getByRole("link",{name:"Skip to main content"}))).toBe(true);
    await page.keyboard.press("Enter");
    expect(await focused(page.getByRole("main"))).toBe(true);
    const start=page.getByRole("button",{name:"Start a review campaign"});
    await start.focus();
    const dialog=page.getByRole("dialog");
    for (const shortcut of ["?","Control+k","Enter"]) {
      await page.keyboard.press(shortcut);
      await dialog.waitFor();
      const first=dialog.locator("button:visible,input:visible,a:visible").first();
      await first.focus();
      await page.keyboard.press("Shift+Tab");
      expect(await dialog.evaluate(el=>el.contains(document.activeElement))).toBe(true);
      await page.keyboard.press("Tab");
      expect(await focused(first)).toBe(true);
      expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
      await page.keyboard.press("Escape");
      await dialog.waitFor({state:"hidden"});
      await page.waitForFunction(()=>document.activeElement?.textContent==="Start a review campaign");
    }
    await page.route("**/api/data/policies",r=>r.fulfill({status:503}),{times:1});
    await page.goto(origin+"/controls?control="+control);
    await dialog.getByRole("button",{name:"Retry"}).click();
    await dialog.getByText("Check access",{exact:true}).first().waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
  } finally { await browser.close(); }
},60000);

if (process.env.CISOKIT_BROWSER_TEST==="on") it.each([320,390,1366])("fits workspace navigation destinations at %i pixels",async(width)=>{
  await serveWorkspace();
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({channel:process.env.CISOKIT_BROWSER_CHANNEL || undefined});
  try {
    const page=await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(page.url()+" "+error.message));
    page.on("console", message => {
      if (message.type() === "error") errors.push(page.url()+" "+message.text());
    });
    await page.setViewportSize({width,height:844});
    page.setDefaultTimeout(8000);
    await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await page.context().addCookies([{name:"sid",value:admin.slice(4),url:origin}]);
    await call("setup",{title:"Workspace",provider:"local",starter:true});
    const invitePosts = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname === "/api/invite/accept") invitePosts.push(request.method());
    });
    await page.goto(origin+"/invite#workspace-content");
    await page.getByTestId("page-ready").waitFor();
    expect(invitePosts).toEqual([]);
    await page.goto(origin+"/overview");
    await page.getByTestId("page-ready").waitFor();
    const paths=await page.locator("#workspace-nav a").evaluateAll(links=>links.map(link=>link.pathname));
    expect(paths).toContain("/vendors");
    expect(await page.getByText(/Email is not configured|Configure BYO AI/).count()).toBe(0);
    const passing = page.locator('[data-kpi="controls"] .kpi-link');
    await passing.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(url => url.pathname === "/controls" && url.searchParams.get("status") === "Passed");
    await page.getByTestId("page-ready").waitFor();
    await page.locator('[data-record-list] button[aria-pressed="true"]').filter({hasText:"Passed"}).waitFor();
    await page.goto(origin + "/overview");
    await page.locator('[data-kpi="evidence"] .kpi-link').click();
    await page.waitForURL(url => url.pathname === "/evidence-vault" && url.searchParams.get("status") === "Fresh");
    await page.getByTestId("page-ready").waitFor();
    if (width === 320) {
      for (const [kind,title,fields] of [
        ["actions","Outstanding",{Status:"Open"}], ["actions","Completed",{Status:"Done"}],
        ["risks","Due review",{"Review date":"2020-01-01"}], ["risks","Later review",{"Review date":"2099-01-01"}],
        ["evidence-vault","Needs attachment",{}],
      ]) await db.put(kind,{title,...fields});
      for (const [key,expected] of [["actions","Outstanding"],["risks","Due review"]]) {
        await page.goto(origin+"/overview");
        await page.locator('[data-kpi="'+key+'"] .kpi-link').click();
        await page.getByTestId("page-ready").waitFor();
        const matches = page.locator("[data-record-list] tbody[data-record]");
        expect(await matches.count(),key).toBe(1);
        expect(await matches.innerText()).toContain(expected);
      }
      await page.goto(origin+"/overview");
      await page.locator('[data-kpi="coverage"] .kpi-link').click();
      await page.getByTestId("page-ready").waitFor();
      expect(await page.getByRole("combobox",{name:"Status",exact:true}).inputValue()).toBe("Met");
      await page.goto(origin+"/overview");
      const card = page.locator("[data-framework-link]").first();
      const library = new URL(await card.getAttribute("href"),origin).searchParams.get("framework");
      await card.press("Enter");
      await page.getByTestId("page-ready").waitFor();
      expect(await page.getByLabel("Crosswalk view").inputValue()).toBe(library);
      await page.goto(origin+"/overview");
      await page.locator('a[href*="freshness=Missing"]').first().click();
      await page.getByTestId("page-ready").waitFor();
      expect(await page.locator("[data-record-list] tbody[data-record]").innerText()).toContain("Needs attachment");
      // The extra dashboard drills and full navigation sweep exceed one IP window.
      const resetAt = Number((await call("config")).headers.get("x-ratelimit-reset"));
      expect(resetAt).toBeGreaterThan(0);
      await new Promise(resolve=>setTimeout(resolve,Math.max(0,resetAt*1000-Date.now())));
    }
    if (width === 390) {
      await call("frameworks/load",{frameworks:["soc2"]});
      await page.goto(origin+"/overview");
      await page.locator('.fw-ready-card[data-framework="soc2"]').press("Enter");
      const pack = page.locator('[data-framework-view="soc2"]');
      await pack.locator(".fw-readiness").click();
      expect(await pack.getByRole("combobox",{name:"Status",exact:true}).inputValue()).toBe("Covered");
      await pack.locator(".fw-domain").first().click();
      expect(await pack.getByRole("combobox",{name:"Status",exact:true}).inputValue()).toBe("");
      expect(await pack.getByRole("combobox",{name:"Domain",exact:true}).inputValue()).toBeTruthy();
      await page.goto(origin+"/overview");
      await page.locator('[data-kpi="coverage"] .kpi-link').click();
      expect(await page.getByRole("combobox",{name:"Requirement status",exact:true}).inputValue()).toBe("Covered");
    }
    for (const path of paths) {
      await page.goto(origin+path);
      await page.getByTestId("page-ready").waitFor();
      if (path==="/system") await page.locator('[aria-labelledby="posture-title"] [aria-live]').waitFor();
      if (path==="/vendors") await page.getByText(/54 questions in all/).waitFor();
      const layout=await page.evaluate(async()=>{
        await document.fonts.ready;
        const fields=[...document.querySelectorAll("input,select,textarea,button")];
        const unnamed=fields.filter(el=>el.getClientRects().length && !el.labels?.length &&
          !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby") && !el.title &&
          !(el.tagName==="BUTTON" && el.textContent.trim()));
        return {width:Math.max(document.body.scrollWidth, document.documentElement.scrollWidth),unnamed:unnamed.map(el=>el.outerHTML.slice(0,100))};
      });
      expect(layout.width,path).toBeLessThanOrEqual(width);
      expect(layout.unnamed,path).toEqual([]);
      expect(await page.getByText(/Email is not configured|Configure BYO AI/).filter({visible:true}).count(),path).toBe(0);
    }
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
},120000);

it("exposes the session email only for staff assignment matching", async () => {
  for (const role of ["viewer","editor","auditor","guest"]) {
    const config = await (await call("config",undefined,await member(role))).json();
    expect(config.email).toBe(["viewer","editor"].includes(role) ? testAddress(role) : undefined);
  }
});

function mockAI() {
  const local = globalThis.fetch;
  const outbound = vi.fn(async () => Response.json({choices:[{message:{content:"Check retention."}}]}));
  vi.stubGlobal("fetch",(url,options) => String(url).startsWith(base) ? local(url,options) : outbound(url,options));
  return outbound;
}

it("keeps inference offline by default and enforces roles before reading records",async()=>{
  const outbound = mockAI();
  expect(await get("ai/status")).toEqual({enabled:false,provider:null,model:null});
  await call("ai/status",undefined,await member("guest"),403);
  for (const role of ["viewer","auditor"]) await call("ai/status",undefined,await member(role),403);
  for (const path of ["ai/advisor","ai/review-evidence"]) {
    const body = {question:"Check coverage",controlId:"control",AI_PROVIDER:"openai",AI_BASE_URL:"https://client.invalid"};
    expect(await (await call(path,body,admin,503)).json()).toMatchObject({message:"BYO AI is disabled."});
    for (const role of ["viewer","guest","auditor"]) await call(path,body,await member(role),403);
  }
  expect((await db.list("events")).filter(row => row.outcome === "failed")).toHaveLength(6);
  expect((await db.list("events")).filter(row => row.outcome === "disabled")).toHaveLength(2);
  expect(outbound).not.toHaveBeenCalled();
});

it("grounds advisory answers, excludes file contents and audits only metadata",async()=>{
  const outbound = mockAI();
  vi.stubEnv("AI_PROVIDER","openai");
  vi.stubEnv("AI_MODEL","sample");
  vi.stubEnv("AI_API_KEY","provider-private");
  const editor = await member("editor");
  expect(await get("ai/status")).toEqual({enabled:true,provider:"openai",model:"sample"});
  const controlId = await db.put("controls",{title:"MFA",Status:"Active","Test result":"Failed","Test procedure":"Check enrollment"});
  const Evidence = await db.put("evidence-vault",{title:"Access log",Description:"Bearer sensitive",
    object:"raw-file",content:"raw-content",uploadedAt:"2020-01-01"});
  await db.put("evidence-mapping",{Control:controlId,Evidence});
  await db.put("auditor",{evidenceId:Evidence,Status:"Accepted",acceptedBy:"private-reviewer"});
  await db.put("actions",{title:"Investigate",Status:"Open","Due date":"2020-01-01"});
  const advisory = "Advisory only: human review required";
  const review = await (await call("ai/review-evidence",{controlId},editor)).json();
  // The mock returns an unlabeled, uncited sentence. The harness must never present it as a cited fact.
  expect(review).toMatchObject({advisory,facts:expect.any(Array),gaps:expect.any(Array),nextSteps:expect.any(Array),
    validation:expect.objectContaining({stripped:expect.any(Number),flagged:expect.any(Number)})});
  expect(typeof review.answer).toBe("string");
  expect(review.facts.map(item => item.text).join("\n")).not.toContain("Check retention");
  for (const item of [...review.facts,...review.inferences ?? [],...review.gaps,...review.nextSteps]
    .filter(item => item.text.includes("Check retention"))) expect(item.label).toBe("Inference");
  expect(review.answer).not.toMatch(/Facts \(cited workspace records\)\n- Check retention/);
  expect(JSON.stringify(review)).not.toMatch(/raw-|sensitive|private-reviewer|provider-private/);
  const prompt = index => JSON.parse(JSON.parse(outbound.mock.calls[index][1].body).messages.at(-1).content);
  expect(prompt(0)).toMatchObject({control:{title:"MFA","Test procedure":"Check enrollment"},evidence:[{title:"Access log",freshness:"Stale","Review state":"Accepted"}]});
  expect(JSON.stringify(prompt(0))).not.toMatch(/raw-|sensitive|private-reviewer/);
  const question = "Which records need attention?";
  await call("ai/advisor",{question:"q".repeat(1001)},admin,400);
  await call("ai/advisor",{question});
  expect(prompt(1)).toMatchObject({question,facts:{overdueReminders:1,failing:1,staleEvidence:1,untested:0}});
  outbound.mockRejectedValueOnce(Error("provider-private"));
  const failure = await (await call("ai/advisor",{question},admin,502)).text();
  const run = await (await call("questionnaires",{csv:"Question\nMFA?"})).json();
  outbound.mockResolvedValueOnce(Response.json({choices:[{message:{content:"We record {0} as Active."}}]}));
  const polished = await (await call("questionnaires/"+run.id+"/polish",{index:0,revision:1})).json();
  expect(polished).toMatchObject({advisory,rows:[{state:"Drafted",reply:'We record "MFA" as Active. Recorded test result: Failed.'}]});
  const events = await db.list("events");
  expect(events).toEqual(expect.arrayContaining([
    expect.objectContaining({action:"ai.review_evidence",record:controlId,actor:testAddress("editor"),provider:"openai",model:"sample",outcome:"ok"}),
    expect.objectContaining({action:"ai.advisor",record:"workspace",outcome:"failed"}),
    expect.objectContaining({action:"ai.questionnaire_polish",record:run.id,outcome:"ok"}),
  ]));
  expect(JSON.stringify([failure,events,await db.list("instance-logs")])).not.toMatch(/provider-private|Check retention|Which records|Access log/);
});

it("limits inference by actor across routes",async()=>{
  const outbound = mockAI();
  for (let i=0; i<12; i++) await call("ai/advisor",{question:"Check"},admin,503);
  await call("ai/review-evidence",{controlId:"control"},admin,429);
  await call("ai/advisor",{question:"Check"},await member("editor"),503);
  expect(outbound).not.toHaveBeenCalled();
});

it("rejects missing sessions and cross-origin requests before inference",async()=>{
  const outbound = mockAI();
  vi.stubEnv("AI_PROVIDER","openai-compatible");
  vi.stubEnv("AI_BASE_URL","http://localhost:8000/v1");
  vi.stubEnv("AI_MODEL","sample");
  await call("ai/status",undefined,"",401);
  const controlId = await db.put("controls",{title:"MFA",Status:"Active"});
  const run = await (await call("questionnaires",{csv:"Question\nMFA?"})).json();
  const body = {question:"Review",controlId,index:0,revision:1};
  for (const path of ["ai/advisor","ai/review-evidence","questionnaires/"+run.id+"/polish"]) {
    await call(path,body,"",401);
    for (const role of ["guest","auditor","viewer"]) await call(path,body,await member(role),403);
    for (const origin of ["","https://other.invalid"]) {
      const response = await fetch(base+path,{method:"POST",headers:{cookie:admin,origin,"content-type":"application/json"},
        body:JSON.stringify(body)});
      expect(response.status).toBe(403);
    }
  }
  await call("questionnaires/bad-id/polish",body,admin,400);
  expect(JSON.stringify(await db.list("instance-logs"))).not.toContain("bad-id");
  await call("ai/review-evidence",{controlId:"bad-id"},admin,400);
  expect(outbound).not.toHaveBeenCalled();
});

it("rechecks the revision even when inference falls back to identical wording",async()=>{
  const outbound = mockAI();
  vi.stubEnv("QUESTIONNAIRE_LLM_URL","https://legacy.invalid/chat");
  await db.put("controls",{title:"MFA",Status:"Active"});
  const run = await (await call("questionnaires",{csv:"Question\nMFA?"})).json();
  const path = "questionnaires/"+run.id;
  const body = {index:0,revision:1};
  outbound.mockImplementationOnce(async()=>{
    await call(path+"/edit",{...body,reply:"New manual reply"});
    return Response.json({});
  });
  await call(path+"/polish",body,admin,409);
  expect((await get(path)).rows[0].reply).toBe("New manual reply");
  expect(await db.list("events")).toContainEqual(expect.objectContaining({
    record:run.id,action:"ai.questionnaire_polish",outcome:"failed",provider:"questionnaire",
  }));
});

it("audits a failed projection without logging exception details or calling a provider",async()=>{
  const outbound = mockAI();
  vi.stubEnv("AI_PROVIDER","openai");
  vi.stubEnv("AI_MODEL","sample");
  vi.stubEnv("AI_API_KEY","provider-private");
  const list = vi.spyOn(db,"list").mockRejectedValueOnce(Error("provider-private"));
  try {
    const response = await call("ai/advisor",{question:"Investigate"},admin,500);
    expect(await response.json()).toMatchObject({message:"AI request failed."});
    expect(await db.list("events")).toContainEqual(expect.objectContaining({action:"ai.advisor",outcome:"failed"}));
    expect(JSON.stringify(await db.list("instance-logs"))).not.toContain("provider-private");
    expect(outbound).not.toHaveBeenCalled();
  } finally { list.mockRestore(); }
});
