import { it, expect, vi } from "vitest";
import { checks, runChecks, record } from "./collectors.mjs";
import { buildPopulation, canonical, digest, receipt, recordReceipts, incomplete } from "./collectors-receipts.mjs";
import { directoryChecks, entraReader, googleReader } from "./collectors-adapters.mjs";
import { testConnection } from "./collectors-connections.mjs";
import { runDue } from "./uplift/scheduled-collection/schedule.mjs";
import { awsFixture } from "./sample-replay.mjs";

const now = Date.UTC(2026,10,8);
const env = {ENTRA_CHECKS_TOKEN:"private-credential",GOOGLE_CHECKS_TOKEN:"private-credential"};
const sample = {id:"github-review",collector:"github",label:"Review",result:"Failed",total:3,failures:1};
function memory() {
  const data = new Map();
  const db = {put:vi.fn(async(k,v,id)=>data.set(k+id,{...v,id,kind:k})),
    list:async k=>[...data.values()].filter(row=>row.kind===k),
    lockRecord:async(k,id)=>data.get(k+id),withCollectionLock:f=>f(db)};
  return db;
}
it("canonicalizes nested artifacts, verifies the manifest and separates failures from exceptions",()=>{
  expect(canonical({z:[{b:0,a:true}],a:null})).toBe('{"a":null,"z":[{"a":true,"b":0}]}');
  expect(digest({a:1,b:2})).toBe(digest({b:2,a:1}));
  const {sha256,...body} = receipt({...sample,detail:"private-response"},"bound",now);
  expect(sha256).toBe(digest(body));
  expect(sha256).toBe(receipt(sample,"bound",now).sha256);
  expect(JSON.stringify(body)).not.toContain("private");
  for (const {name,sha256} of body.manifest) expect(digest(body[name])).toBe(sha256);
  expect(body.population).toEqual([{result:"Pass",count:2},{result:"Fail",count:1}]);
  expect(receipt({...sample,result:"Exception",exceptions:1},"x",now).assertion).toMatchObject({result:"Exception",exceptions:1,failures:0});
  for (const result of ["Error","Not run","Skipped"])
    expect(receipt({...sample,result},"x",now).assertion).toMatchObject({result:"Not run",total:0});
});
it("upserts one receipt per bound control per UTC day and retains both run types",async()=>{
  const db=memory();
  for (const id of ["one","two"]) await db.put("controls",{check:sample.id},id);
  const rows=[{...sample,detail:"1 of 3 need review"},{...sample,id:"github-scanning",detail:"1 of 3 need review"}];
  await record(db,rows,now);
  await runDue(db,"collection",async store=>{
    await record(store,rows,now+1);
    return {state:"Failed"};
  },now+1);
  const [day]=await db.list("collection-receipts");
  expect(day.receipts.map(r=>r.control)).toEqual(["one","two","github-scanning"]);
  expect(day.receipts[0].collectedAt).toBe(new Date(now+1).toISOString());
  expect((await db.list("collection-runs"))[0].history.map(r=>r.source)).toEqual(["Scheduled","On demand"]);
  await recordReceipts(db,rows,[],now+86400000);
  expect(await db.list("collection-receipts")).toHaveLength(2);
});
it("applies current approvals only to failed items on the bound control",async()=>{
  const db=memory();
  const controls=["active","expired"].map(id=>({id,check:sample.id}));
  await db.put("exceptions",{State:"Approved",Control:"active",Expires:"2026-11-08"},"a");
  await db.put("exceptions",{State:"Approved",Control:"expired",Expires:"2026-11-07"},"b");
  await recordReceipts(db,[sample],controls,now);
  const [day]=await db.list("collection-receipts");
  expect(day.receipts.map(r=>r.assertion.result)).toEqual(["Exception","Fail"]);
  expect(day.receipts[0].population).toEqual([{result:"Pass",count:2},{result:"Exception",count:1}]);
  await recordReceipts(db,[{...sample,result:"Error"}],controls,now+1);
  expect((await db.list("collection-receipts"))[0].receipts[0].assertion.result).toBe("Not run");
});
function fixture(ok) {
  return vi.fn(async (url,opts)=>{
    const u=new URL(url);
    expect(opts).toMatchObject({method:"GET",redirect:"error"});
    expect(opts.signal).toBeInstanceOf(AbortSignal);
    expect(["graph.microsoft.com","admin.googleapis.com"]).toContain(u.hostname);
    const principalId="private-person";
    const responses={
      policies:{value:[{state:ok?"enabled":"disabled"}]},
      userRegistrationDetails:{value:[{id:"synthetic-user-1",isMfaRegistered:ok,principalId}]},
      roleAssignments:{value:ok?[{principalId,roleDefinitionId:"62e90394-69f5-4237-9190-012177145e10"}]:[]},
      identitySecurityDefaultsEnforcementPolicy:{isEnabled:ok},
      authorizationPolicy:{guestUserRoleId:ok?"2af84b1e-32c8-42b7-82bc-daa82404023b":"10dae51f-b6af-4016-8d66-8c2a99b929b3"},
      users:{users:[{suspended:true},{id:"synthetic-user-2",suspended:false,isAdmin:false,isDelegatedAdmin:ok,isEnrolledIn2Sv:ok}]},
      mobile:{mobiledevices:[{resourceId:"synthetic-device-1",lastSync:new Date(now-(ok?1:31)*86400000).toISOString()}]},
    };
    return Response.json(responses[u.pathname.split("/").pop()]);
  });
}
const run = (request,list=directoryChecks)=>runChecks({now,entra:entraReader(env,request),google:googleReader(env,request)},list);
it.each([true,false])("evaluates all eight directory rules with safe results (%s)",async ok=>{
  const rows=await run(fixture(ok));
  expect(rows.map(r=>r.result)).toEqual(Array(8).fill(ok?"Passed":"Failed"));
  for (const row of rows) {
    const file=buildPopulation(row,"2026-11-08",new Date(now).toISOString());
    expect(file.items).toHaveLength(row.total);
    expect(file.failures).toBe(ok ? 0 : 1);
  }
  expect(JSON.stringify(rows)).not.toContain("private");
});
it("keeps absent connections and empty populations distinct from passing policies",async()=>{
  expect((await runChecks({},directoryChecks)).every(r=>r.result==="Not run")).toBe(true);
  const [mfa]=await run(async()=>Response.json({value:[]}),[directoryChecks[1]]);
  expect(mfa.result).toBe("Not run");
  expect((await run(async()=>Response.json({value:[{}]}),[directoryChecks[1]]))[0].result).toBe("Error");
});
it.each([401,403])("never stores permission responses or secrets for HTTP %i",async status=>{
  const denied=async()=>new Response("private-body",{status});
  const rows=await run(denied);
  expect(rows.every(r=>r.result==="Error")).toBe(true);
  const db=memory();
  for (const name of ["entra","google"])
    expect(await testConnection(name,env,db,denied)).toMatchObject({reachable:true,permission:"Denied"});
  expect(db.put).not.toHaveBeenCalled();
  await record(db,rows,now);
  expect(JSON.stringify(db.put.mock.calls)).not.toContain("private");
  expect((await db.list("collection-receipts"))[0].receipts.every(r=>r.assertion.result==="Not run")).toBe(true);
});
it("validates continuations before forwarding authorization and rejects repeated or failed pages",async()=>{
  for (const next of ["https://other.test/v1.0/users","https://graph.microsoft.com/v1.0/users","",null]) {
    const request=vi.fn(async()=>Response.json({value:[{isMfaRegistered:true}],"@odata.nextLink":next}));
    expect((await run(request,[directoryChecks[1]]))[0].detail).toBe(incomplete);
    expect(request).toHaveBeenCalledOnce();
  }
  for (const second of [()=>Response.json({users:[],nextPageToken:"repeat"}),()=>new Response("private",{status:500}),()=>Response.json({})]) {
    const request=vi.fn().mockImplementationOnce(()=>Response.json({users:[{suspended:false,isEnrolledIn2Sv:true}],nextPageToken:"repeat"})).mockImplementation(second);
    expect((await run(request,[directoryChecks[5]]))[0].result).toBe("Error");
    expect(request).toHaveBeenCalledTimes(2);
  }
});
it("includes second page violations and bounds unique continuations",async()=>{
  const request=vi.fn(async url=>Response.json({value:[{id:url.includes("skip=")?"second":"first",isMfaRegistered:!url.includes("skip=")}],
    ...(!url.includes("skip=")?{"@odata.nextLink":url+"&skip=1"}:{})}));
  expect((await run(request,[directoryChecks[1]]))[0]).toMatchObject({result:"Failed",total:2,failures:1});
  const short=async()=>Response.json({"@odata.count":2,value:[{isMfaRegistered:true}]});
  expect((await run(short,[directoryChecks[1]]))[0].result).toBe("Error");
  let i=0;
  const endless=async()=>Response.json({mobiledevices:[{lastSync:new Date(now).toISOString()}],nextPageToken:String(++i)});
  expect((await run(endless,[directoryChecks[7]]))[0].result).toBe("Error");
  expect(i).toBe(30);
});
it("tests live read permissions independently of policy failures without evidence writes",async()=>{
  const db=memory();
  for (const name of ["google","entra"]) {
    expect(await testConnection(name,{},db)).toMatchObject({configured:false,reachable:null});
    expect(await testConnection(name,env,db,fixture(false))).toMatchObject({configured:true,reachable:true,permission:"Granted"});
    const error=await testConnection(name,env,db,async()=>{throw Error("private")});
    expect(error).toMatchObject({reachable:false,permission:"Unknown"});
    expect(JSON.stringify(error)).not.toContain("private");
  }
  expect(db.put).not.toHaveBeenCalled();
});
it("rejects invalid configured hosts and targets without contacting a provider",async()=>{
  const request=vi.fn();
  const db=memory();
  const idp={SSO_PROVIDER:"okta",SSO_DOMAIN:"example.test",OKTA_ISSUER:"https://127.0.0.1",OKTA_CHECKS_TOKEN:"private"};
  const github={GITHUB_ORG:"example",GITHUB_REPOS:"../private",GITHUB_TOKEN:"private"};
  for (const [name,config] of [["idp",idp],["github",github]]) {
    const status=await testConnection(name,config,db,request);
    expect(status.permission).toBe("Unknown");
    expect(JSON.stringify(status)).not.toContain("private");
  }
  expect(request).not.toHaveBeenCalled();
});
it("records AWS, code hosting and identity checks and fails closed on truncated AWS pages",async()=>{
  const list=checks.filter(c=>["github","aws","idp"].includes(c.collector));
  const rows=await runChecks({now,aws:awsFixture(now,false),github:async()=>[true,false],
    idp:async()=>({total:1,result:{factors:[true,"1 of 1 with an enrolled second factor",1,0],roles:[true,"1 administrators, limit 5"],stale:[true,"0 of 1 inactive for at least 90 days",1,0],drift:[true,"0 unmatched accounts",1,0]}})},list);
  const db=memory();
  await recordReceipts(db,rows,[],now);
  const [day]=await db.list("collection-receipts");
  expect(day.receipts).toHaveLength(list.length);
  expect(day.receipts.find(r=>r.control==="aws-s3-account-block").assertion).toMatchObject({total:4,failures:1});
  expect(day.receipts.find(r=>r.control==="idp-mfa-enrolled").assertion.result).toBe("Pass");
  const aws=async()=>({DetectorIds:["private"],IsTruncated:true});
  expect((await runChecks({aws},list.filter(c=>c.id==="aws-guardduty")))[0].result).toBe("Error");
});
