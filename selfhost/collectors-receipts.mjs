import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { singleton } from "./model.mjs";
import { populationDigest } from "./sampling.mjs";
import { formulaPrefix } from "./inventory-import.mjs";

export const scheduledAttempt = new AsyncLocalStorage();
// Item level outcomes travel on a symbol so JSON logs, snapshots and API
// projections of a result row can never serialize identifiers by accident.
export const AWS_SCOPE = Symbol("awsScope");
export const POPULATION = Symbol("population");
export const populationKind = "collection-populations";
export const populationFormat = "cisokit-population/1";
export const MAX_POPULATION = 20000;
// Checks attach their items with this so no JSON view of a raw outcome can include them.
export const withPopulation = (row, items) => (Array.isArray(items) ? Object.assign(row, {[POPULATION]:items}) : row);

export function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return "{" + Object.keys(value).sort().map(k => JSON.stringify(k)+":"+canonical(value[k])).join(",") + "}";
  if (value === null || ["boolean","string"].includes(typeof value) || Number.isFinite(value))
    return JSON.stringify(value);
  throw Error("Invalid artifact");
}
export const digest = value => createHash("sha256").update(canonical(value)).digest("hex");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
export function stableUuid(parts) {
  const hex = digest(parts);
  return [hex.slice(0,8),hex.slice(8,12),"5"+hex.slice(13,16),"8"+hex.slice(17,20),hex.slice(20,32)].join("-");
}

export const permission = "Permission missing for this check";
export const incomplete = "Collection incomplete. Check connectivity and permissions.";
export const unsealed = "Population file could not be sealed";
export function diagnostic(row) {
  if (row.detail === permission) return permission;
  if (row.detail === unsealed) return unsealed;
  if (row.result === "Error") return incomplete;
  if (row.result === "Not run") return row.detail === "No records reported" ? row.detail :
    row.detail === "Directory larger than this check reads" ? incomplete : "Source unavailable or no eligible records.";
  return "";
}

const safeText = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);
// Validates the item list a check attached to its row and returns a sorted copy.
// Counts must agree exactly with the aggregate result, otherwise nothing is sealed.
export function populationItems(row) {
  const items = row[POPULATION];
  if (!Array.isArray(items) || !items.length || items.length > MAX_POPULATION || items.length !== row.total)
    throw Error("Invalid population");
  const seen = new Set();
  const rows = items.map(item => {
    if (!item || typeof item !== "object" || !safeText(item.id, 512) || seen.has(item.id) ||
        !["Pass","Fail"].includes(item.result)) throw Error("Invalid population item");
    seen.add(item.id);
    const out = {id:item.id, result:item.result};
    if (item.members !== undefined) {
      if (!Array.isArray(item.members) || item.members.length > 5000 || !item.members.every(m => safeText(m, 512)))
        throw Error("Invalid population members");
      out.members = [...new Set(item.members)].sort();
    }
    return out;
  }).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  if ((row.result === "Passed") !== (row.failures === 0) || rows.filter(item => item.result === "Fail").length !== row.failures) throw Error("Population count mismatch");
  return rows;
}

const csvCell = value => {
  let s = String(value ?? "");
  if (formulaPrefix(s)) s = "'" + s;
  return '"' + s.replaceAll('"','""') + '"';
};
// The JSON file is canonical so its bytes, and therefore its SHA-256, are reproducible.
export function populationFiles(record) {
  const {fileSha256, csvSha256, contentSha256, id, updated, ...body} = record;
  const json = Buffer.from(canonical(body) + "\n");
  const csv = Buffer.from([["id","result","members"], ...body.items.map(i => [i.id, i.result, (i.members ?? []).join(" ")])]
    .map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n");
  return {json, csv, fileSha256:sha(json), csvSha256:sha(csv)};
}

export function buildPopulation(row, period, collectedAt) {
  const items = populationItems(row);
  const body = {format:populationFormat, rule:row.id, ruleVersion:1, collector:row.collector, label:row.label,
    scope:row.scope ?? "Configured account policy", ...(row[AWS_SCOPE] ? {awsScope:row[AWS_SCOPE]} : {}), period, collectedAt, total:items.length,
    failures:items.filter(i => i.result === "Fail").length,
    populationSha256:populationDigest(items.map(i => i.id)), items};
  const {fileSha256, csvSha256} = populationFiles(body);
  return {...body, fileSha256, csvSha256,
    contentSha256:digest({...body,collectedAt:null})};
}

export const populationId = (period, rule) => stableUuid(["population", period, rule]);
const reference = (record, id) => ({status:"Sealed", record:id, sha256:record.fileSha256, csvSha256:record.csvSha256,
  populationSha256:record.populationSha256, items:record.total, collectedAt:record.collectedAt});

function retentionDays(env) {
  const days = Number(env.COLLECTION_POPULATION_DAYS || 400);
  return Number.isSafeInteger(days) && days >= 30 && days <= 3650 ? days : 400;
}

// Seal one population file per rule per UTC day. A later run on the same day
// replaces it only when the population changed, so the 60 second loop does not
// rewrite unchanged files. A row whose population cannot be validated, written
// and read back is downgraded in place to Error before any control is updated.
export async function sealPopulations(db, rows, now, env = process.env) {
  const files = new Map();
  const collectedAt = new Date(now).toISOString(), period = collectedAt.slice(0,10);
  let created = false;
  for (const row of rows) {
    if (!["Passed","Failed"].includes(row.result) || !row[POPULATION]) continue;
    const id = populationId(period, row.id);
    const downgrade = () => {
      Object.assign(row, {result:"Error", detail:unsealed});
      delete row.total; delete row.failures; delete row[POPULATION];
    };
    let record;
    try { record = buildPopulation(row, period, collectedAt); } catch { downgrade(); continue; }
    if (!db.lockRecord) { downgrade(); continue; }
    // Store errors propagate and roll back the whole collection transaction.
    const prior = await db.lockRecord(populationKind, id);
    let verified = false;
    try { verified = !!prior && prior.contentSha256 === record.contentSha256 && prior.csvSha256 === record.csvSha256 &&
      prior.populationSha256 === record.populationSha256 && prior.fileSha256 === populationFiles(prior).fileSha256 &&
      prior.fileSha256 === populationFiles({...record,collectedAt:prior.collectedAt}).fileSha256; }
    catch { verified = false; }
    if (verified) {
      files.set(row.id, reference(prior, id));
      continue;
    }
    created ||= !prior;
    await db.put(populationKind, record, id);
    const stored = await db.lockRecord(populationKind, id);
    let intact = false;
    try { intact = !!stored && stored.fileSha256 === record.fileSha256 && stored.csvSha256 === record.csvSha256 &&
      stored.contentSha256 === record.contentSha256 && populationFiles(stored).fileSha256 === record.fileSha256; }
    catch { intact = false; }
    if (!intact) { downgrade(); continue; }
    files.set(row.id, reference(record, id));
  }
  // Bound storage: prune by last write time once per new day, never on every loop.
  if (created && db.prunePopulations)
    await db.prunePopulations(new Date(now - retentionDays(env) * 86400000).toISOString());
  return files;
}

// A run-length encoding of anonymous item outcomes. Aggregate policy rules
// evaluate one configuration, even when many records inform that decision.
export function receipt(row, control, now, file) {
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
  // Receipts reference the sealed file by digest and never embed identifiers.
  const populationFile = result === "Not run" ? {status:"Not collected"} :
    file && file.items === total ? file : {status:"Not provided"};
  const body = {control,period:collectedAt.slice(0,10),collector:row.collector,collectorVersion:1,
    collectedAt,...artifacts,manifest,populationFile};
  return {...body,sha256:digest(body)};
}

export async function recordReceipts(db, rows, controls, now, files = new Map(), decisions) {
  const providers = rows.filter(row=>["aws","github","idp","entra","google"].includes(row.collector));
  if (!providers.length) return;
  // Standalone historical receipt reconstruction uses the original date-only register.
  const approved = decisions ? null : new Set((await db.list("exceptions"))
    .filter(e=>e.State==="Approved" && Date.parse(e.Expires)+86400000>now).map(e=>e.Control));
  const receipts = [];
  for (const row of providers) {
    const bound = controls.filter(c=>c.check===row.id).map(c=>c.id);
    // Starter control keys mirror registered check IDs.
    for (const control of bound.length ? bound : [row.id]) {
      // Acceptance applies only to this bound control. Never waive missing evidence.
      const accepted = row.result==="Failed" && (decisions
        ? decisions.some(d => d.policy_key === row.id && d.control_id === (bound.length ? control : null) && d.decision === "excepted")
        : bound.length && approved.has(control));
      receipts.push(receipt(accepted ? {...row,result:"Exception",exceptions:row.failures} : row,control,now,files.get(row.id)));
    }
  }
  const period = receipts[0].period;
  const id = stableUuid(["receipts",period]);
  const prior = await db.lockRecord?.("collection-receipts",id);
  const daily = new Map((prior?.receipts ?? []).map(r=>[r.control,r]));
  for (const item of receipts) daily.set(item.control,item);
  await db.put("collection-receipts",{period,receipts:[...daily.values()]},id);
  const history = (await db.list("collection-runs")).find(r=>r.id===singleton)?.history ?? [];
  const checks = providers.map(r=>({
    collector:r.collector,rule:r.id,result:r.result,diagnostic:diagnostic(r),
    ...(r.accounts ? {accounts:r.accounts} : {}),
  }));
  const attempt = scheduledAttempt.getStore();
  await db.put("collection-runs",{history:[{at:now,checks,attempt:attempt ?? 1,source:attempt?"Scheduled":"On demand"},...history].slice(0,12)},singleton);
}
