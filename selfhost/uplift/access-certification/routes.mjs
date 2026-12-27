import { randomUUID } from "node:crypto";
import { accessEdit, accessRows, invalidateReviews } from "../../reviews.mjs";
import { bulkChanges, BULK_LIMIT } from "../../interactivity.mjs";
import { revocationAction } from "../../workflows.mjs";
import { stampActionLifecycle } from "../../risk-register.mjs";
import { can } from "../../policy.mjs";
import { normalize, preview } from "./roster.mjs";

const sameGroup = (a,b) => a.System===b.System && normalize(a.Reviewer)===normalize(b.Reviewer)
  && (a.campaignId || a.campaign || "")===(b.campaignId || b.campaign || "");
const managed = row => !!(row.campaignId || row.campaign || row.Account?.includes("@"));
const self = (row,actor) => normalize(row.Account)===normalize(actor);

export function decisionRows(rows,user,actor) {
  const reviews=accessRows(rows,user,actor);
  const signed=new Set(reviews.flatMap(r=>r.review?.attestation ? r.review.members : []));
  return reviews.map(row=>({...row,
    canDecide:!signed.has(row.id) && (user.role==="admin" ||
      user.role==="editor" && normalize(row.Reviewer)===normalize(actor) && !self(row,actor)),
    canVerify:row.canVerify && (!row.campaignId || signed.has(row.id))
  }));
}

export function editStatus(previous, data, user, actor, revision) {
  const changed = !previous || previous.revision!==data.revision;
  if (changed && user.role!=="admin" && (!previous || normalize(previous.Reviewer)!==normalize(actor) || self(previous,actor))) return 403;
  if (data.Decision!=="Pending" && (self(data,actor) || !data.Account || !data.System)) return 403;
  if (!previous) return 0;
  // Older administrator forms for standalone account labels had no revision.
  // An identical retry also leaves the decision and its remediation unchanged.
  const legacyLabel = user.role==="admin" && !previous.campaignId && !previous.campaign &&
    (!previous.Account?.includes("@") || !data.Account.includes("@")) && revision===undefined;
  if (!legacyLabel && (changed || managed(previous) && data.title!==previous.title) && revision!==(previous.revision ?? null)) return 409;
  if (previous.roster && (data.Account!==previous.Account || data.System!==previous.System ||
      normalize(data.Reviewer)!==normalize(previous.Reviewer))) return 409;
  return 0;
}

// Called with the tenant collection lock, including when a different member holds the signature.
export function frozen(rows, previous, next) {
  if (previous && previous.revision===next.revision) return false;
  return rows.some(r=>r.attestation && (managed(r) || managed(next) || previous && managed(previous)) &&
    (sameGroup(r,next) || previous && sameGroup(r,previous)));
}

export async function retireRemoval(store,previous,data,actor) {
  if (previous?.Decision!=="Rejected" || (data.Decision==="Rejected" &&
      previous.Account===data.Account && previous.System===data.System)) return false;
  for (const linked of (await store.list("actions")).filter(a=>a.access===previous.id)) {
    const current=await store.lockRecord("actions",linked.id);
    if (current?.access!==previous.id || current.verifiedAt) continue;
    const {id,updated,access,...rest}=current;
    await store.put("history",{kind:"actions",previous:current});
    await store.put("actions",{...rest,Status:"Superseded",supersededAccess:access},id);
    await store.put("events",{title:"Removal decision changed",kind:"actions",action:"supersede",record:id,access,actor});
  }
  return true;
}

async function reconcile(store,id,proof) {
  for (const linked of (await store.list("actions")).filter(a=>a.access===id)) {
    const current = await store.lockRecord("actions",linked.id);
    if (current?.access!==id || current.verifiedAt) continue;
    const {id:record,updated,...data} = current;
    data.Status="Done";
    data.Verification=proof.note;
    stampActionLifecycle(data,current,proof.verifiedBy,proof.at);
    Object.assign(data,{verifiedAt:proof.at,verifiedBy:proof.verifiedBy,verificationNote:proof.note});
    await store.put("history",{kind:"actions",previous:current});
    await store.put("actions",data,record);
    await store.put("events",{title:"Verified access removal",kind:"actions",action:"verify",record,access:id,actor:proof.verifiedBy});
  }
}

// Extend the existing review transaction before its post-commit read-back.
// A signature retains the exact facts even when a legacy review is superseded.
export function certificationStore(db) {
  return {...db,withCollectionLock:work=>db.withCollectionLock(async store=>{
    const rows = await store.list("access");
    // Stage the review handler's history, record and event until all guards pass.
    const writes=[];
    const status=await work({...store,list:kind=>kind==="access"?Promise.resolve(rows):store.list(kind),
      put:async (...args)=>{writes.push(args);}});
    if (status!==200) return status;
    for (const write of writes) {
      const [kind,data,id]=write;
      if (kind==="access") {
        const previous = rows.find(r=>r.id===id);
        const group = rows.filter(r=>sameGroup(r,previous)).sort((a,b)=>a.id.localeCompare(b.id));
        if (data.attestation && !previous.attestation) {
          if (!previous.System || new Set(group.map(r=>normalize(r.Account))).size!==group.length) return 409;
          const decisions = group.map(({id,revision,Account,System,Reviewer,Decision,Exception,campaign,campaignId,roster})=>
            ({id,revision,Account,System,Reviewer,Decision,Exception,campaign,campaignId,roster}));
          write[1] = {...data,attestation:{...data.attestation,decisions:JSON.parse(JSON.stringify(decisions))}};
        }
        if (data.reconciliation && !previous.reconciliation) {
          if (previous.campaignId && !accessRows(group,{role:"admin"},data.reconciliation.verifiedBy)[0].review.attestation) return 409;
          const proof = {...data.reconciliation,revision:previous.revision ?? null};
          write[1] = {...data,reconciliation:proof};
          await reconcile(store,id,proof);
        }
      }
    }
    for (const args of writes) await store.put(...args);
    return status;
  })};
}

export function mountCertification(app,{db,adminOnly,actorOf}) {
  app.post("/api/access/roster/preview",adminOnly,async(req,res)=>{
    res.json(preview(req.body,await db.list("access")));
  });
  app.post("/api/access/roster/import",adminOnly,async(req,res)=>{
    const result = await db.withCollectionLock(async store=>{
      const {rows,scope,revision,errors} = preview(req.body,await store.list("access"));
      if (errors.length || !revision || req.body.revision!==revision) return null;
      const campaignId=randomUUID(), actor=actorOf(req.user);
      const {System,Reviewer,campaign,days,requireMfa}=scope;
      for (const row of rows) {
        await store.put("access",{title:"Review "+row.account+" on "+System,Account:row.account,
          System,Reviewer,campaign,campaignId,Decision:"Pending",Exception:"",revision:randomUUID(),
          roster:{...row,days,requireMfa}});
      }
      await store.put("events",{title:"Imported access roster",kind:"access",action:"campaign",
        record:campaignId,actor,revision,count:rows.length});
      return {campaignId,count:rows.length};
    });
    if (!result) return res.sendStatus(409);
    res.json(result);
  });

  // Handle access before the general bulk handler so validation and writes share one lock.
  app.post("/api/bulk/:kind",async(req,res,next)=>{
    if (req.params.kind!=="access") return next();
    if (!can(req.user.role,"write","access")) return res.sendStatus(403);
    const {ids,set,revisions}=req.body ?? {};
    const changes=bulkChanges("access",set);
    if (!changes || !Array.isArray(ids) || !ids.length || ids.length>BULK_LIMIT ||
        ids.some(id=>typeof id!=="string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) ||
        new Set(ids).size!==ids.length) return res.sendStatus(400);
    const actor=actorOf(req.user);
    const status=await db.withCollectionLock(async store=>{
      const rows=await store.list("access"), edits=[];
      for (const id of ids) {
        const previous=rows.find(r=>r.id===id);
        if (!previous) return 404;
        const {id:record,updated,...data}=previous;
        Object.assign(data,changes);
        accessEdit(data,previous);
        const error=editStatus(previous,data,req.user,actor,revisions?.[id]);
        if (error || frozen(rows,previous,data)) return error || 409;
        if (previous.revision!==data.revision) edits.push({record,previous,data});
      }
      for (const {record,previous,data} of edits) {
        await store.put("history",{kind:"access",previous});
        await store.put("access",data,record);
        await retireRemoval(store,previous,data,actor);
        const action=revocationAction(data,previous);
        if (action) {
          const task=await store.put("actions",{...action,access:record});
          await store.put("events",{title:"Access remediation",action:"create",kind:"actions",record:task,access:record,actor});
        }
        await store.put("events",{title:"bulk update access",action:"bulk-update",kind:"access",record,fields:["Decision"],actor});
      }
      await invalidateReviews(store,edits.map(e=>e.previous),actor);
      return 200;
    });
    if (status!==200) return res.sendStatus(status);
    res.json({updated:ids.length});
  });
}
