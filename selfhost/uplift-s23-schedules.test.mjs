import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { expect, it, vi } from "vitest";
import { testAddress } from "./test-address.mjs";
import { singleton } from "./model.mjs";
import { mountSchedules, runDue, health } from "./uplift/scheduled-collection/schedule.mjs";
import { verifyDirectory } from "./uplift/scheduled-collection/directory.mjs";
import { mountCertification, certificationStore, decisionRows } from "./uplift/access-certification/routes.mjs";
import { mountReviews } from "./reviews.mjs";
import { workerLoop } from "./worker.mjs";

vi.mock("./db.mjs",()=>({}));
vi.mock("./runtime.mjs",()=>({}));
vi.mock("./monitor.mjs",()=>({}));

function repository() {
  const records=new Map();
  const bucket=kind=>records.get(kind) ?? records.set(kind,new Map()).get(kind);
  const db={
    list:async kind=>[...bucket(kind).values()],
    put:async(kind,data,id=randomUUID())=>{
      bucket(kind).set(id,{...structuredClone(data),id,updated:new Date()});
      return id;
    },
    lockRecord:async(kind,id)=>bucket(kind).get(id),
    withCollectionLock:work=>work(db),
  };
  return db;
}

it("runs each schedule once across worker restarts and keeps liveness separate",async()=>{
  const db=repository(),heartbeat=vi.fn();
  const collectNow=vi.fn(async()=>({checks:{a:{collector:"program",result:"Passed"}},failing:0,drift:0}));
  const stop=Error("stop");
  const pause=async()=>{throw stop;};
  for (let i=0;i<2;i++)
    await expect(workerLoop(db,{},null,{collectNow,heartbeat,pause})).rejects.toBe(stop);
  expect(heartbeat).toHaveBeenCalledTimes(2);
  expect(collectNow).toHaveBeenCalledTimes(1);
  for (const [job,state] of [["collection","Passed"],["sessions","Skipped"],["removals","Skipped"]]) {
    const [record]=await db.list("scheduled-"+job);
    expect(record.history).toMatchObject([{state}]);
  }
});

it("persists bounded retries, skips duplicate slots and redacts thrown errors",async()=>{
  const db=repository(), now=100000;
  const work=vi.fn(async()=>{ throw Error("private response"); });
  await db.put("scheduled-collection",{minutes:60,revision:null,next:0,history:[]},singleton);
  expect(await runDue(db,"collection",work,now)).toMatchObject({state:"Error",attempt:1});
  expect(await runDue(db,"collection",work,now+59999)).toBeUndefined();
  expect(await runDue(db,"collection",work,now+60000)).toMatchObject({attempt:2});
  expect(await runDue(db,"collection",work,now+120000)).toBeUndefined();
  expect(await runDue(db,"collection",work,now+180000)).toMatchObject({attempt:3});
  expect(work).toHaveBeenCalledTimes(3);
  const [state]=await db.list("scheduled-collection");
  expect(state.next).toBe(now+180000+3600000);
  expect(JSON.stringify(state)).not.toContain("private response");
  for(let i=0;i<15;i++)
    await runDue(db,"collection",()=>({state:"Passed"}),state.next+3600000*i);
  expect((await db.list("scheduled-collection"))[0].history).toHaveLength(12);
});

it("distinguishes coverage gaps, policy failures and connector errors",()=>{
  const check=result=>({result,collector:"directory",detail:"private response"});
  expect(health({checks:{}}).state).toBe("Skipped");
  expect(health({checks:{a:check("Not run")}}).state).toBe("Skipped");
  expect(health({checks:{a:check("Passed"),b:check("Skipped")}}).state).toBe("Incomplete");
  expect(health({checks:{a:check("Failed")}}).state).toBe("Failed");
  const report=health({checks:{a:check("Error"),b:check("Failed"),c:check("Passed")}});
  expect(report).toMatchObject({state:"Error",connectors:[{name:"directory",errored:1,failed:1,passed:1}]});
  expect(JSON.stringify(report)).not.toContain("private response");
});

async function fixture(onTestFinished) {
  const app=express(),db=repository();
  const adminOnly=(req,res,next)=>req.user.role==="admin"?next():res.sendStatus(403);
  const actorOf=()=>testAddress("reviewer");
  const env={SSO_PROVIDER:"okta",SCIM_SOURCE_CIDRS:"127.0.0.1/32",SCIM_TOKEN_HASH:"a".repeat(64)};
  app.use(express.json(),(req,res,next)=>{req.user={role:req.get("role")};next();});
  mountSchedules(app,{db,adminOnly,actorOf,env});
  mountCertification(app,{db,adminOnly,actorOf});
  mountReviews(app,{db:certificationStore(db),actorOf});
  const server=app.listen(0,"127.0.0.1");
  await once(server,"listening");
  onTestFinished(()=>new Promise(resolve=>server.close(resolve)));
  const request=async(path,body,status=200,role="admin")=>{
    const response=await fetch("http://127.0.0.1:"+server.address().port+"/api/"+path,
      {method:body?"POST":"GET",headers:{role,"content-type":"application/json"},body:JSON.stringify(body)});
    expect(response.status,path).toBe(status);
    if (response.ok) return response.json();
  };
  return {request,db,env,actorOf};
}

it("restricts dry runs to known sources and admins without recording evidence",async({onTestFinished})=>{
  const {request,db}=await fixture(onTestFinished);
  const path="access/schedules/test";
  await request(path,{collector:"entra"},403,"editor");
  await request(path,{collector:"unknown"},400);
  expect(await request(path,{collector:"google"})).toMatchObject({configured:false,permission:"Unknown"});
  expect(await request("access/schedules")).toMatchObject({runs:[],receipts:[]});
  for (const kind of ["collection-runs","collection-receipts","snapshot","scheduled-collection","control-tests"])
    expect(await db.list(kind)).toEqual([]);
});

it("limits schedules and campaign sources to admins and rejects stale updates",async({onTestFinished})=>{
  const {request,env}=await fixture(onTestFinished);
  const path="access/schedules";
  await request(path,undefined,403,"editor");
  await request("access/directory/preview",{},403,"editor");
  const input={job:"sessions",minutes:5,revision:null};
  await request(path,input,403,"editor");
  await request(path,{...input,minutes:60},400);
  await request(path,input);
  await request(path,input,409);
  expect((await request(path)).schedules.find(s=>s.job==="sessions")).toMatchObject({minutes:5,next:0,history:[]});
  delete env.SCIM_SOURCE_CIDRS;
  await request("access/directory/start",{},409);
});

it("pins the roster, requires a signature and closes linked actions once on explicit deactivation",async({onTestFinished})=>{
  const {request,db,actorOf}=await fixture(onTestFinished);
  const input={campaign:"Winter review",Reviewer:actorOf()};
  const preview="access/directory/preview", start="access/directory/start";
  expect((await request(preview,input)).errors.length).toBeGreaterThan(0);
  const user={userName:testAddress("member"),active:true};
  const id=await db.put("Users",user);
  await db.put("Users",{userName:testAddress("inactive"),active:false});
  const first=await request(preview,input);
  expect(first.rows).toHaveLength(1);
  await db.put("Users",{...user,title:"Owner"},id);
  await request(start,{...input,revision:first.revision},409);
  const draft={...input,revision:(await request(preview,input)).revision};
  expect(await request(start,draft)).toMatchObject({count:1});
  await request(start,draft,409);
  const [row]=await db.list("access");
  await request("bulk/access",{ids:[row.id],set:{Decision:"Rejected"},revisions:{[row.id]:row.revision}});
  const verify=()=>verifyDirectory(db,Date.now());
  expect((await verify()).detail).toContain("1 awaiting signature");
  const [review]=decisionRows(await db.list("access"),{role:"admin"},actorOf());
  await request("access/"+row.id+"/attest",{revision:review.review.revision,statement:"Reviewed the roster."});
  await request("access/"+row.id+"/verify",{revision:review.revision,note:"Manual"},409);
  expect((await verify()).state).toBe("Pending");
  await db.put("Users",{userName:testAddress("other"),active:false},id);
  expect((await verify()).state).toBe("Incomplete");
  expect((await db.list("actions"))[0].Status).toBe("Open");
  await db.put("Users",{...user,active:false},id);
  expect((await verify()).state).toBe("Verified");
  expect((await db.list("actions"))[0].Status).toBe("Done");
  expect((await db.list("access"))[0].reconciliation.revision).toBe(review.revision);
  expect((await verify()).state).toBe("Skipped");
  expect((await db.list("events")).filter(e=>e.action==="verify")).toHaveLength(2);
});
