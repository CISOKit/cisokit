import { initialize, repository } from "./db.mjs";
import { log } from "./crypto.mjs";
import { writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { googleDirectoryReader } from "./idp-checks.mjs";
import { reconcileGoogleSessions } from "./auth.mjs";
import { collect } from "./monitor.mjs";
import { collectorContext } from "./runtime.mjs";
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
    const result = await collect(db, context);
    writeFileSync("/tmp/heartbeat", String(Date.now()));
    log("collection", console.info, { failing: result.failing, drift: result.drift });
    await wait(60000);
  }
}
run().catch(() => {
  log("failed");
  process.exit(1);
});
