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
import { unpack, archiveNotice } from "./archive.mjs";
import { GUEST_AGREEMENT_VERSION, guestAgreementText } from "./guest-agreement.mjs";

// Exercise the actual Express middleware and routes on loopback. Only the
// persistence, storage transport and collector connections are fixtures.
const tenant=randomUUID(), key=randomBytes(32), objects=new Map(), rows=new Map(), sessions=new Map();
const bucket=kind=>rows.get(kind) ?? rows.set(kind,new Map()).get(kind);
const db={
  reserveLogin:async()=>true,
  resetLogin:async()=>{},
  list:async kind=>[...bucket(kind).values()],
  lockRecord:async (kind,id)=>bucket(kind).get(id),
  put:async (kind,data,id=randomUUID())=>{
    bucket(kind).set(id,{...data,id,updated:new Date()});
    return id;
  },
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
  const {createApi}=await import("./api.mjs");
  app=await createApi();
  rows.clear();
  objects.clear();
  sessions.clear();
  await db.remember("session",admin.slice(4),{local:true});
});
afterEach(async()=>{
  storage=undefined;
  vi.unstubAllGlobals();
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

// Build the SPA in memory and sign in from an empty browser context.
if (process.env.CISOKIT_BROWSER_TEST==="on") it("signs in and follows risk matrices, POAM, campaigns, questionnaires, sealed sampling and NDA access",async({onTestFinished})=>{
  if(process.env.CISOKIT_TEST_STORE_PORT) await localStore(onTestFinished);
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
    await page.getByText("1 decreased Â· 0 unchanged Â· 0 increased",{exact:true}).waitFor();
    await page.locator("article").getByRole("link",{name:"Run regional drill"}).click();
    await page.getByRole("link",{name:"View linked risk"}).click();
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
    await page.getByRole("button",{name:"Draw a reproducible sample"}).click();
    await page.getByText("Recorded sample of 1 from 1 evidence item").waitFor();
    const pack=await page.evaluate(async id=>(await fetch("/api/pack/"+id)).json(),audit.id);
    const object=pack.requests[0].objectId;
    expect(Buffer.from(pack.files[object].base64,"base64").toString()).toContain("Practice only,Sample B,Revoke");
    if (storage) expect(await storage.objectIds()).toContain(object);

    await post("data/people",{title:"Sample reviewer",Email:testAddress("reviewer"),Status:"Active"});
    await page.goto(origin+"/access");
    await page.getByLabel("System to review").fill("Practice system");
    await page.getByRole("button",{name:"Start review"}).click();
    await page.locator("article").filter({hasText:"Sample reviewer"}).getByRole("button",{name:"Edit"}).click();
    await field("Decision").selectOption("Rejected");
    await field("Reviewer").fill("Practice team");
    await page.getByRole("button",{name:"Save record"}).click();
    await page.locator("article").getByText("Decision Rejected",{exact:true}).waitFor();
    await page.goto(origin+"/actions");
    await page.getByRole("link",{name:"View access decision"}).click();
    const rejected=page.locator("article").filter({hasText:"Sample reviewer"});
    await rejected.getByText("Decision Rejected",{exact:true}).waitFor();
    expect(new URL(page.url()).hash).toBe("#"+await rejected.getAttribute("id"));

    await post("data/vendors",{title:"Practice vendor",Decision:"Pending"});
    await page.goto(origin+"/vendors");
    await page.getByRole("button",{name:"Start questionnaire"}).click();
    const answers=page.locator("article fieldset textarea");
    await answers.first().waitFor();
    for (const answer of await answers.all()) await answer.fill("Confirmed for practice");
    for (const status of await page.getByLabel("Item status").all()) await status.selectOption("Accepted");
    await page.getByRole("button",{name:"Save answers and review"}).click();
    await page.getByText("Questionnaire status Responded",{exact:true}).waitFor();
    await page.locator("article").getByRole("button",{name:"Edit",exact:true}).click();
    await field("Decision").selectOption("Approved");
    await page.getByRole("button",{name:"Save record"}).click();
    await page.getByText("Questionnaire status Reviewed",{exact:true}).waitFor();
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
    await guest.getByLabel("Work email").fill(testAddress("reader"));
    await guest.locator('[name="title"]').fill("Synthetic customer");
    await guest.getByRole("button",{name:"Send request"}).click();
    await guest.getByText(/Request sent/).waitFor();
    await page.goto(origin+"/trust-requests");
    await page.getByText("CRM check: Customer").waitFor();
    await page.getByRole("button",{name:"Create preapproved invite"}).click();
    const invite=await page.getByLabel("Invite link").inputValue();
    await guest.evaluate(url=>location.assign(url),invite);
    const agree=guest.getByRole("button",{name:"I agree to the confidentiality terms"});
    await agree.waitFor();
    expect(await guest.locator("article").count()).toBe(0);
    await agree.click();
    await guest.getByRole("link",{name:"Download statement"}).waitFor();
    const download=()=>guest.evaluate(async id=>(await fetch("/api/trust/"+id+"/download")).status,id);
    expect(await download()).toBe(200);
    await page.getByRole("button",{name:"Revoke approved request"}).click();
    await page.locator("article").getByText("Status Revoked",{exact:true}).waitFor();
    expect(await download()).toBe(401);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
},120000);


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
