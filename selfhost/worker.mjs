import { initialize, repository } from "./db.mjs";
import { log } from "./crypto.mjs";
import { writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { googleDirectoryReader } from "./idp-checks.mjs";
import { reconcileGoogleSessions } from "./auth.mjs";
import { collect } from "./monitor.mjs";
import { collectorContext } from "./runtime.mjs";
export async function runCollectionCycle(db, context, collectNow = collect, heartbeat = writeFileSync) {
  try {
    const result = await collectNow(db, context);
    log("collection", console.info, { failing: result.failing, drift: result.drift });
  } catch {
    // Collector exceptions may include provider credentials.
    log("failed", console.info, {source:"collection", error:"CollectionError"});
  }
  // The heartbeat indicates worker liveness even during provider outages.
  heartbeat("/tmp/heartbeat", String(Date.now()));
}

async function run() {
  const ring = await initialize();
  const db = repository(ring);
  const context = collectorContext(ring);
  const readDirectory = googleDirectoryReader(process.env);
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
    await runCollectionCycle(db, context);
    await wait(60000);
  }
}
if (import.meta.main) run().catch(() => {
  log("failed");
  process.exit(1);
});
