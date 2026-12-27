import { randomUUID } from "node:crypto";
import { candidate, hash, supported, uuid } from "./source.mjs";
import { validateRisk } from "../../risk-register.mjs";
import { contact } from "../../keyring.mjs";

const fingerprint = row => hash(JSON.stringify(row));
const references = {Control:"controls",Evidence:"evidence-vault","Parent risk":"risks",risk:"risks",
  "Linked evidence":"evidence-vault","Mitigating controls":"controls",prior_audit_id:"audits"};

export async function preview(store, source, readObject) {
  const modules = Object.create(null);
  const risks = [], evidence = [], audits = new Map();
  const issues = [];
  const available = new Set(), pending = [], unchanged = [];
  const contacts = new Set();
  const summary = {organization:source.organization,modules,discovered:source.rows.length,
    files:0,bytes:0,unmapped:0,owners:0,create:0,issues};
  function flag(kind,id,reason) {
    modules[kind][reason]++;
    issues.push({kind,id,reason});
  }
  for (const row of source.rows) {
    const kind = row.collection;
    const counts = modules[kind] ??= {create:0,unchanged:0,conflict:0,excluded:0,unresolved:0};
    const item = candidate(row);
    if (!item) { flag(kind,row.record_id,"excluded"); continue; }
    const {id,data,sourceHash} = item;
    if (kind==="risks") risks.push({...data,id});
    if (kind==="evidence-vault") evidence.push({id});
    if (kind==="audits") audits.set(id,data.prior_audit_id);
    const current = await store.lockRecord(kind,id,true);
    const prior = await store.lockRecord("cloud-map-"+kind,id);
    if (current || prior) {
      if (current && prior?.organization === source.organization && prior.sourceHash === sourceHash &&
          prior.applied === fingerprint(current)) {
        if (item.file && (!current.object || hash(await readObject(current.object))!==data.digest))
          throw Error("Stored evidence failed verification");
        counts.unchanged++;
        unchanged.push({kind,id,applied:prior.applied});
        available.add(kind+"/"+id);
      } else flag(kind,id,"conflict");
      continue;
    }
    const lookup = contact(kind,data);
    if (lookup) {
      const identity = kind+"/"+lookup.trim().toLowerCase();
      if (contacts.has(identity) || (await store.list(kind,lookup)).length) {
        flag(kind,id,"conflict");
        continue;
      }
      contacts.add(identity);
    }
    pending.push(item);
    available.add(kind+"/"+id);
  }

  // Propagate missing links through the import graph. A collision never grants
  // permission to bind a source reference to an unrelated destination record.
  const dependencies = new Map();
  const blocked = [];
  const checked = new Set();
  for (const id of audits.keys()) {
    const path = new Set();
    let cursor = id;
    while (cursor && !checked.has(cursor)) {
      if (path.has(cursor)) { blocked.push("audits/"+cursor); break; }
      path.add(cursor);
      cursor = audits.get(cursor);
    }
    for (const step of path) checked.add(step);
  }
  for (const {kind,id,data} of pending) {
    const key = kind+"/"+id;
    if ((kind==="evidence-mapping" && (!data.Control || !data.Evidence)) ||
        (kind==="control-crosswalk" && (!data.Control || !data.Requirement)) ||
        (kind==="risks" && validateRisk({...data},{id,risks,evidence}))) blocked.push(key);
    for (const [field,target] of Object.entries(references)) {
      if (!data[field]) continue;
      const ids = data[field].split(",").map(x=>x.trim());
      if (ids.length > (["Linked evidence","Mitigating controls"].includes(field) ? 100 : 1)) {
        blocked.push(key);
        continue;
      }
      for (const ref of ids) {
        const dependency = target+"/"+ref;
        if (!available.has(dependency)) blocked.push(key);
        if (!dependencies.has(dependency)) dependencies.set(dependency,[]);
        dependencies.get(dependency).push(key);
      }
    }
  }
  while (blocked.length) {
    const key = blocked.pop();
    if (available.delete(key)) for (const child of dependencies.get(key) || []) blocked.push(child);
  }
  const items = [];
  for (const item of pending) {
    const {kind,id,data} = item;
    if (!available.has(kind+"/"+id)) { flag(kind,id,"unresolved"); continue; }
    if (item.file) { summary.files++; summary.bytes += data.fileBytes; }
    if (item.unmapped) summary.unmapped++;
    if (data.Owner) summary.owners++;
    modules[kind].create++;
    summary.create++;
    items.push(item);
  }
  return {summary,items,unchanged};
}

export async function apply(store, plan, actor, objects) {
  const run = randomUUID(), entries = [];
  for (const {kind,id,applied} of plan.unchanged) {
    if (fingerprint(await store.lockRecord(kind,id,true)) !== applied) throw Error("Stale reference");
  }
  for (const {kind,id,data,file,sourceHash} of plan.items) {
    if (await store.lockRecord(kind,id) || await store.lockRecord("cloud-map-"+kind,id))
      throw Error("Stale preview");
    const saved = {...data,revision:randomUUID()};
    if (file) {
      saved.object = randomUUID();
      saved.uploadedAt = new Date().toISOString();
      const bytes = Buffer.from(file,"base64");
      await objects.put(saved.object,bytes);
      if (!(await objects.get(saved.object)).equals(bytes)) throw Error("Evidence verification failed");
    }
    await store.put(kind,saved,id);
    const after = await store.lockRecord(kind,id,true);
    const applied = fingerprint(after);
    if (fingerprint({...saved,id,updated:after.updated}) !== applied) throw Error("Write mismatch");
    await store.put("cloud-map-"+kind,{run,organization:plan.summary.organization,sourceHash,applied},id);
    entries.push({kind,id,sourceHash,applied,object:saved.object});
  }
  if (!entries.length || entries.length !== plan.summary.create) throw Error("Count mismatch");
  await store.put("cloud-import",{actor,summary:plan.summary,entries},run);
  await audit(store,actor,"import-cloud",run);
  return run;
}

export async function audit(store,actor,action,record) {
  await store.put("events",{title:action,actor,actorRole:"admin",kind:"cloud-import",action,record,outcome:"success"});
}

export async function undoPlan(store,run,scan) {
  const receipt = await store.lockRecord("cloud-import",run);
  if (!Array.isArray(receipt?.entries) || !receipt.entries.length || receipt.entries.length>10000 ||
      receipt.entries.length!==receipt.summary?.create || await store.lockRecord("cloud-undo",run))
    throw Error("Unknown import");
  const own = new Set(), pins = new Set();
  let changed = 0, linked = 0;
  for (const {kind,id,applied,object,sourceHash} of receipt.entries) {
    if (!supported.includes(kind) || typeof id!=="string" || !uuid.test(id) || own.has(kind+"/"+id))
      throw Error("Invalid receipt");
    const current = await store.lockRecord(kind,id,true);
    const mapping = await store.lockRecord("cloud-map-"+kind,id);
    if (!current || fingerprint(current)!==applied || mapping?.run!==run ||
        mapping.applied!==applied || mapping.sourceHash!==sourceHash ||
        mapping.organization!==receipt.summary.organization || current.object!==object) changed++;
    own.add(kind+"/"+id);
    pins.add(id);
    if (object) pins.add(object);
  }
  for await (const {kind,id,data} of scan()) {
    if (own.has(kind+"/"+id) || kind==="events" || kind==="instance-logs" || kind.startsWith("cloud-map-") ||
        ["cloud-import","cloud-undo"].includes(kind)) continue;
    const ids = JSON.stringify(data).match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi);
    if (pins.has(id) || ids?.some(value=>pins.has(value.toLowerCase()))) linked++;
  }
  return {entries:receipt.entries,summary:{run,changed,linked,count:receipt.entries.length,ready:!changed && !linked}};
}

export async function undo(store, plan, actor, erase) {
  if (!plan.summary.ready) throw Error("Undo blocked");
  for (const {kind,id} of plan.entries) {
    await erase(kind,id);
    await erase("cloud-map-"+kind,id);
  }
  // Keep the original receipt and sealed objects for retention and audit.
  await store.put("cloud-undo",{actor,count:plan.entries.length},plan.summary.run);
  await audit(store,actor,"undo-cloud",plan.summary.run);
}
