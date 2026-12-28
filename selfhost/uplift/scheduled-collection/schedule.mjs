import { randomUUID } from "node:crypto";
import { scheduledAttempt } from "../../collectors-receipts.mjs";
import { testConnection, providers } from "../../collectors-connections.mjs";
import { singleton } from "../../model.mjs";
import { summarizeChecks } from "../../coverage.mjs";
import { configured, directoryPreview, startCampaign } from "./directory.mjs";

const minute=60000;
export const jobs={collection:1, sessions:15, removals:15};
const kind=job=>"scheduled-"+job;
const read=async(store,job)=>(await store.list(kind(job))).find(row=>row.id===singleton) ??
  {minutes:jobs[job],revision:null,next:0,history:[]};

export function health(result) {
  const groups=new Map();
  for (const check of Object.values(result.checks ?? {})) {
    const name=check.collector || "internal";
    if (!groups.has(name)) groups.set(name,[]);
    groups.get(name).push(check);
  }
  const connectors=Array.from(groups,([name,checks])=>({name,...summarizeChecks(checks).counts}));
  const {counts,title}=summarizeChecks(Object.values(result.checks ?? {}));
  const state=counts.errored?"Error":counts.failed?"Failed":!counts.passed?"Skipped":
    counts.skipped || counts.unavailable?"Incomplete":"Passed";
  return {state,detail:title,connectors};
}

async function finish(store,job,current,outcome,now) {
  const attempt=(current.retry ?? 0)+1;
  const retry=outcome.state==="Error" && attempt<3 ? attempt : 0;
  const delay=retry ? 2**(attempt-1) : current.minutes;
  const entry={...outcome,at:now,attempt};
  await store.put(kind(job),{minutes:current.minutes,revision:randomUUID(),retry,next:now+delay*minute,
    history:[entry,...current.history].slice(0,12)},singleton);
  return entry;
}

// A provider exception rolls back all collector writes. Record the failure in a
// fresh transaction only if another worker has not already advanced the slot.
export async function runDue(db,job,work,now=Date.now()) {
  let revision;
  try {
    return await db.withCollectionLock(async store=>{
      const current=await read(store,job);
      if (current.next>now) return;
      revision=current.revision;
      const outcome=job==="collection" ?
        await scheduledAttempt.run((current.retry ?? 0)+1,()=>work(store,now)) : await work(store,now);
      return finish(store,job,current,outcome,now);
    });
  } catch (error) {
    if (revision===undefined) throw error;
    return db.withCollectionLock(async store=>{
      const current=await read(store,job);
      if (revision!==current.revision) return;
      return finish(store,job,current,{state:"Error",detail:"Run failed. Check service availability and permissions."},now);
    });
  }
}

export function mountSchedules(app,{db,adminOnly,actorOf,env}) {
  // Directory membership is immutable. Only the worker can supply this proof.
  app.post("/api/access/:id/verify",async(req,res,next)=>{
    if (!["admin","editor"].includes(req.user.role)) return res.sendStatus(403);
    const row=(await db.list("access")).find(r=>r.id===req.params.id);
    if (row?.roster?.directoryId) return res.sendStatus(409);
    next();
  });
  app.post("/api/access/schedules/test",adminOnly,async(req,res)=>{
    const name=req.body?.collector;
    if (!providers.includes(name)) return res.sendStatus(400);
    res.json(await testConnection(name,env,db,fetch,actorOf(req.user)));
  });
  app.get("/api/access/schedules",adminOnly,async(req,res)=>{
    const schedules=[];
    for (const job of Object.keys(jobs)) {
      const {minutes,revision,next,history,retry,queuedAt}=await read(db,job);
      schedules.push({job,minutes,revision,next,history,retry,queuedAt});
    }
    const [latest]=db.listRecent ? await db.listRecent("collection-receipts",1) : await db.list("collection-receipts");
    const runs=(await db.list("collection-runs")).find(r=>r.id===singleton)?.history ?? [];
    res.json({schedules,directory:configured(env),now:Date.now(),providers,runs,receipts:latest?.receipts ?? []});
  });
  app.post("/api/access/schedules",adminOnly,async(req,res)=>{
    const {job,minutes,revision}=req.body ?? {};
    if (typeof job!=="string" || !Object.hasOwn(jobs,job) ||
        !(job==="sessions"?[1,5,15]:[1,5,15,60,360,1440]).includes(minutes)) return res.sendStatus(400);
    const saved=await db.withCollectionLock(async store=>{
      const current=await read(store,job);
      if (revision!==current.revision) return false;
      await store.put(kind(job),{minutes,revision:randomUUID(),next:0,queuedAt:Date.now(),retry:0,history:current.history},singleton);
      await store.put("events",{title:"Queued scheduled run",kind:"access",action:"schedule",
        actor:actorOf(req.user),job,minutes});
      return true;
    });
    if (!saved) return res.sendStatus(409);
    res.json({queued:true});
  });
  for (const action of ["preview","start"]) {
    app.post("/api/access/directory/"+action,adminOnly,async(req,res)=>{
      if (!configured(env)) return res.sendStatus(409);
      if (action==="preview") return res.json(await directoryPreview(db,req.body));
      const result=await db.withCollectionLock(store=>startCampaign(store,req.body,actorOf(req.user)));
      if (!result) return res.sendStatus(409);
      res.json(result);
    });
  }
}
