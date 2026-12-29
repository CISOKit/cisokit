/**
 * Schedule collections and directory reconciliation without overlapping runs.
 * The heartbeat tracks liveness independently of collector success.
 */
import { initialize, repository } from "./db.mjs";
import { log } from "./crypto.mjs";
import { writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { googleDirectoryReader } from "./idp-checks.mjs";
import { reconcileGoogleSessions } from "./auth.mjs";
import { collect } from "./monitor.mjs";
import { collectorContext } from "./runtime.mjs";
import { runDue, health } from "./uplift/scheduled-collection/schedule.mjs";
import { verifyDirectory } from "./uplift/scheduled-collection/directory.mjs";
import { runAssuranceWorkerJobs } from "./uplift/assurance/registry.mjs";

async function runCollectionCycle(db, context, collectNow, heartbeat) {
  try {
    const work = async store => {
      const result = await collectNow(store, context);
      return {...health(result), failing:result.failing, drift:result.drift};
    };
    const result = db.withCollectionLock ? await runDue(db,"collection",work) : await work(db);
    if (result?.state==="Error") log("failed", console.info, {source:"collection",error:"CollectionError"});
    else if (result) log("collection", console.info, { failing: result.failing, drift: result.drift });
  } catch {
    // Collector exceptions may include provider credentials.
    log("failed", console.info, {source:"collection", error:"CollectionError"});
  }
  heartbeat("/tmp/heartbeat", String(Date.now()));
}

async function run() {
  const ring = await initialize();
  const db = repository(ring);
  const context = collectorContext(ring);
  const readDirectory = googleDirectoryReader(process.env);
  await workerLoop(db, context, readDirectory);
}

export async function workerLoop(db, context, readDirectory, {collectNow = collect, heartbeat = writeFileSync, pause = wait, assurance = runAssuranceWorkerJobs} = {}) {
  for (;;) {
    try { await db.policies?.sweep(); }
    catch { log("failed", console.info, {source:"policy-expiry"}); }
    const tasks = {
      sessions:async store=>{
        if (!readDirectory) return {state:"Skipped",detail:"Workspace session reader is not configured."};
        const count=await reconcileGoogleSessions(store,readDirectory);
        return {state:"Completed",detail:count+" accounts had sessions revoked"};
      },
      removals:verifyDirectory,
    };
    if (db.withCollectionLock) for (const [job,work] of Object.entries(tasks)) {
      try {
        const result=await runDue(db,job,work);
        if (result?.state==="Error") log("failed",console.info,{source:job});
      } catch {
        log("failed", console.info, {source:job});
      }
    }
    // Deterministic assurance jobs. Each job catches and logs its own failures.
    await assurance(db, {context});
    await runCollectionCycle(db, context, collectNow, heartbeat);
    await pause(60000);
  }
}
if (import.meta.main) run().catch((error) => {
  // initialize() names a wrapping key mismatch with fixed text and no key id; show only that text.
  const message = String(error?.message || "");
  log("failed", console.error, /cannot unwrap tenant key version \d+/.test(message) ? { source: "startup", reason: message.slice(0, 200) } : { source: "startup" });
  process.exit(1);
});
