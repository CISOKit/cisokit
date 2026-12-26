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

async function runCollectionCycle(db, context, collectNow, heartbeat) {
  try {
    const result = await collectNow(db, context);
    log("collection", console.info, { failing: result.failing, drift: result.drift });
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

export async function workerLoop(db, context, readDirectory, {collectNow = collect, heartbeat = writeFileSync, pause = wait} = {}) {
  let nextPoll = 0;
  for (;;) {
    if (readDirectory && Date.now() >= nextPoll) {
      try {
        await reconcileGoogleSessions(db, readDirectory);
        nextPoll = Date.now() + 15*60000;
      } catch {
        log("failed", console.info, {source:"directory"});
      }
    }
    await runCollectionCycle(db, context, collectNow, heartbeat);
    await pause(60000);
  }
}
if (import.meta.main) run().catch(() => {
  log("failed");
  process.exit(1);
});
