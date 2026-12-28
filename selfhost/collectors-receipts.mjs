import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { singleton } from "./model.mjs";

export const scheduledAttempt = new AsyncLocalStorage();

export function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return "{" + Object.keys(value).sort().map(k => JSON.stringify(k)+":"+canonical(value[k])).join(",") + "}";
  if (value === null || ["boolean","string"].includes(typeof value) || Number.isFinite(value))
    return JSON.stringify(value);
  throw Error("Invalid artifact");
}
export const digest = value => createHash("sha256").update(canonical(value)).digest("hex");

export const permission = "Permission missing for this check";
export const incomplete = "Collection incomplete. Check connectivity and permissions.";
export function diagnostic(row) {
  if (row.detail === permission) return permission;
  if (row.result === "Error") return incomplete;
  if (row.result === "Not run") return row.detail === "No records reported" ? row.detail :
    row.detail === "Directory larger than this check reads" ? incomplete : "Source unavailable or no eligible records.";
  return "";
}

// A run-length encoding of anonymous item outcomes. Aggregate policy rules
// evaluate one configuration, even when many records inform that decision.
export function receipt(row, control, now) {
  const result = row.total===0 ? "Not run" : ({Passed:"Pass",Failed:"Fail",Exception:"Exception"})[row.result] ?? "Not run";
  const total = result === "Not run" ? 0 : row.total ?? 1;
  const failures = result === "Fail" ? row.failures ?? total : 0;
  const exceptions = result === "Exception" ? row.exceptions ?? total : 0;
  if (![total, failures, exceptions].every(n=>Number.isSafeInteger(n) && n>=0) ||
      failures+exceptions>total || (result!=="Not run" && !total) ||
      (result==="Fail" && !failures) || (result==="Exception" && !exceptions)) throw Error("Invalid population");
  const population = [
    {result:"Pass",count:total-failures-exceptions},
    {result:"Fail",count:failures}, {result:"Exception",count:exceptions},
  ].filter(group=>group.count);
  const collectedAt = new Date(now).toISOString();
  const assertion = {rule:row.id,version:1,result,total,failures,exceptions};
  const scope = {population:row.scope ?? "Configured account policy",include:row.label,
    exclude:"Outside the configured source and rule population"};
  const adminCount = /^\d+ administrators, limit \d+$/.test(row.detail) ? " " + row.detail + "." : "";
  const summary = result==="Not run" ? (row.total===0 ? "No records reported" : diagnostic(row) || incomplete) :
    row.label + " — " + result + " (" + total + " evaluated, " + failures + " failed, " + exceptions + " exceptions)." + adminCount;
  const artifacts = {scope,assertion,summary,population};
  const manifest = Object.entries(artifacts).map(([name,data])=>({name,sha256:digest(data)}));
  const body = {control,period:collectedAt.slice(0,10),collector:row.collector,collectorVersion:1,
    collectedAt,...artifacts,manifest};
  return {...body,sha256:digest(body)};
}

export async function recordReceipts(db, rows, controls, now) {
  const providers = rows.filter(row=>["aws","github","idp","entra","google"].includes(row.collector));
  if (!providers.length) return;
  const approved = new Set((await db.list("exceptions"))
    .filter(e=>e.State==="Approved" && Date.parse(e.Expires)+86400000>now).map(e=>e.Control));
  const receipts = [];
  for (const row of providers) {
    const bound = controls.filter(c=>c.check===row.id).map(c=>c.id);
    // Starter control keys mirror registered check IDs.
    for (const control of bound.length ? bound : [row.id]) {
      // Acceptance applies only to this bound control. Never waive missing evidence.
      const accepted = bound.length && approved.has(control) && row.result==="Failed";
      receipts.push(receipt(accepted ? {...row,result:"Exception",exceptions:row.failures} : row,control,now));
    }
  }
  const period = receipts[0].period;
  const hex = digest(["receipts",period]);
  const id = [hex.slice(0,8),hex.slice(8,12),"5"+hex.slice(13,16),"8"+hex.slice(17,20),hex.slice(20,32)].join("-");
  const prior = await db.lockRecord?.("collection-receipts",id);
  const daily = new Map((prior?.receipts ?? []).map(r=>[r.control,r]));
  for (const item of receipts) daily.set(item.control,item);
  await db.put("collection-receipts",{period,receipts:[...daily.values()]},id);
  const history = (await db.list("collection-runs")).find(r=>r.id===singleton)?.history ?? [];
  const checks = providers.map(r=>({
    collector:r.collector,rule:r.id,result:r.result,diagnostic:diagnostic(r),
  }));
  const attempt = scheduledAttempt.getStore();
  await db.put("collection-runs",{history:[{at:now,checks,attempt:attempt ?? 1,source:attempt?"Scheduled":"On demand"},...history].slice(0,12)},singleton);
}
