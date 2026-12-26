import { fileDeadlines } from "./coverage.mjs";
import { singleton } from "./model.mjs";
import { vendorDue, runChecks, record, checks as allChecks } from "./collectors.mjs";

// ctx: { inspect, canary, keyVersion, keyCreated, kmsRotation, now }. Storage and key access stay injected
// so this module has no side effects on import and can be tested with fakes.
export async function collect(db, ctx = {}, list = allChecks) {
  if (db.withCollectionLock) return db.withCollectionLock(scoped => collectLocked(scoped, ctx, list));
  return collectLocked(db, ctx, list);
}

async function collectLocked(db, ctx, list) {
  const now = ctx.now ?? Date.now();
  const files = (await db.list("evidence-vault")).filter(file=>!file.archivedAt && !file.supersededBy && !file.practice && file.source!=="replay");
  const results = await runChecks({ ...ctx, now, inspect: ctx.inspect ?? (async () => null), list: (k) => db.list(k) }, list);
  const { state, drift } = await record(db, results, now);
  const controls = await db.list("controls");
  const stale = fileDeadlines(files, controls, await db.list("evidence-mapping"), now)
    .filter(file => file.freshness === "Stale");
  const actions = await db.list("actions");
  const alerted = new Set(actions.map(action => action.expiredObject));
  for (const action of reminders(await db.list("vendors"), await db.list("policies"),
    await db.list("acknowledgements"), actions, now, await db.list("people"))) await db.put("actions",action);
  for (const file of stale) {
    if (alerted.has(file.object)) continue;
    await db.put("actions", {
      title: "Refresh evidence: " + file.title, Owner: file.Owner || "", Status: "Open",
      "Due date": new Date(now).toISOString().slice(0, 10), expiredObject: file.object, evidence: file.id,
    });
  }
  const failing = results.filter((r) => r.result === "Failed" || r.result === "Error");
  const storage = results.find((r) => r.id === "instance-sealed");
  const result = {
    title: failing.length
      ? failing.length + (failing.length === 1 ? " automated check needs" : " automated checks need") + " attention"
      : "All automated checks passed",
    reachable: storage ? storage.result !== "Error" : true,
    controls: controls.length,
    untested: controls.filter((c) => !c["Test procedure"] || !c["Test result"] || c["Test result"] === "Not run").length,
    failed: controls.filter((c) => c["Test result"] === "Failed" || c["Test result"] === "Error").length,
    staleFiles: stale.length,
    missingFiles: files.filter((f) => !f.object).length,
    failing: failing.length,
    drift,
    checks: state,
  };
  await db.put("snapshot", result, singleton);
  return result;
}

export function reminders(vendors, policies, acknowledgements, actions, now, people = []) {
  const day = 86400000, result = [];
  const add = (row,reminder,title) => {
    if (!actions.some(a=>a.reminder===reminder))
      result.push({title:title+row.title,Owner:row.Owner||"",Status:"Open","Due date":new Date(now).toISOString().slice(0,10),reminder});
  };
  for (const vendor of vendors || []) {
    const due = vendorDue(vendor);
    if (due && due < new Date(now).toISOString().slice(0,10))
      add(vendor,"vendor:"+vendor.id+":"+due,"Review supplier: ");
  }
  const audience = people.filter(p=>!/^(left|inactive|departed)$/i.test(p.Status?.trim() || ""));
  for (const p of policies || []) {
    const actors = new Set(acknowledgements.filter(a=>a.policy===p.id && a.version===p.version)
      .map(a=>a.actor?.trim().toLowerCase()));
    if (p["Review state"]==="Approved" && Date.parse(p.updated)+14*day<=now &&
        audience.some(person=>!person.Email || !actors.has(person.Email.trim().toLowerCase())))
      add(p,"policy:"+p.id+":"+p.version,"Collect acknowledgements: ");
  }
  return result;
}
