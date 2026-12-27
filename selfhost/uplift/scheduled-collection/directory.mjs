import { createHash, randomUUID } from "node:crypto";
import { normalize, preview } from "../access-certification/roster.mjs";
import { certificationStore, decisionRows } from "../access-certification/routes.mjs";
import { scimConfigured } from "../../sso-presets.mjs";

export const configured = env => scimConfigured(env) && Boolean(env.SCIM_SOURCE_CIDRS);
const System = "Provisioned directory";
const quote = value => '"' + String(value ?? "").replaceAll('"','""') + '"';

export async function directoryPreview(store, input, lock=false) {
  const users = await store.list("Users");
  if (users.some(u => typeof u.active !== "boolean" || !u.id || typeof u.userName !== "string"))
    return {errors:["Resolve incomplete provisioning records before starting a review."],rows:[]};
  const active = users.filter(u=>u.active).sort((a,b)=>a.id.localeCompare(b.id));
  if (!active.length || active.length>500)
    return {errors:["A campaign requires 1 to 500 active provisioned accounts."],rows:[]};
  if (lock) {
    for (const [i,user] of active.entries()) {
      const current=await store.lockRecord("Users",user.id);
      if (current?.active!==true) return {errors:["Directory changed."],rows:[]};
      active[i]=current;
    }
  }
  const csv = ["account,name,role,department", ...active.map(u=>
    [u.userName,u.displayName,u.title,u.enterprise?.department].map(quote).join(","))].join("\n");
  const result = preview({System,csv,Reviewer:input?.Reviewer,campaign:input?.campaign,days:90,requireMfa:false},
    await store.list("access"));
  if (!result.revision) return result;
  result.rows.forEach((row,i)=>{ row.directoryId=active[i].id; });
  result.revision=createHash("sha256").update(JSON.stringify([result.revision,result.rows])).digest("hex");
  return result;
}

export async function startCampaign(store,input,actor) {
  const {revision,rows,scope}=await directoryPreview(store,input,true);
  if (!revision || revision!==input?.revision) return null;
  const campaignId=randomUUID();
  for (const row of rows) {
    await store.put("access",{title:"Review "+row.account+" on "+System,System,Account:row.account,
      Reviewer:scope.Reviewer,campaign:scope.campaign,campaignId,Decision:"Pending",Exception:"",
      revision:randomUUID(),roster:{...row,days:90,requireMfa:false}});
  }
  await store.put("events",{title:"Started directory review",kind:"access",action:"campaign",
    record:campaignId,actor,count:rows.length,revision});
  return {campaignId,count:rows.length};
}

// Reuse the signed review transaction so proof and linked action closure commit together.
export async function verifyDirectory(store,now) {
  const actor="SCIM reconciliation";
  let verified=0, active=0, unmatched=0, unsigned=0;
  // The certification handler rechecks each linked task under a row lock.
  // Share the candidate list across removals in this transaction.
  const batch={...store,withCollectionLock:work=>store.withCollectionLock(scoped=>{
    let actions;
    return work({...scoped,list:kind=>kind==="actions" ? (actions ??= scoped.list(kind)) : scoped.list(kind)});
  })};
  const status=await certificationStore(batch).withCollectionLock(async tx=>{
    const rows=await tx.list("access");
    const eligible=new Set(decisionRows(rows,{role:"admin"},actor).filter(r=>r.canVerify).map(r=>r.id));
    for (const row of rows) {
      if (row.System!==System || !row.campaignId || !row.roster?.directoryId ||
          row.Decision!=="Rejected" || row.reconciliation) continue;
      if (!eligible.has(row.id)) { unsigned++; continue; }
      const user=await tx.lockRecord("Users",row.roster.directoryId,true);
      if (!user || normalize(user.userName)!==normalize(row.Account) || typeof user.active!=="boolean") {
        unmatched++;
        continue;
      }
      if (user.active) { active++; continue; }
      const {id,updated,...data}=row;
      const proof={verifiedBy:actor,at:new Date(now).toISOString(),directoryUpdated:user.updated,
        note:"The matching provisioned account is inactive in this instance. External application access was not checked."};
      await tx.put("history",{kind:"access",previous:row});
      await tx.put("access",{...data,reconciliation:proof},id);
      await tx.put("events",{title:"Verified directory deactivation",action:"verify",kind:"access",record:id,actor});
      verified++;
    }
    return 200;
  });
  if (status!==200) throw Error("Review changed");
  if (!verified && !active && !unmatched && !unsigned)
    return {state:"Skipped",detail:"No directory removals awaiting verification."};
  return {state:unmatched?"Incomplete":active || unsigned?"Pending":"Verified",
    detail:verified+" verified, "+active+" active, "+unmatched+" unmatched, "+unsigned+" awaiting signature"};
}
