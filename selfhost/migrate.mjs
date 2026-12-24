import { initialize } from "./db.mjs";
import { log } from "./crypto.mjs";

// One-off task: applies ordered migrations under the advisory lock, creates the first data key if missing and
// backfills blind indexes. Exits non-zero on any failure so the rollout stops before new code serves traffic.
initialize()
  .then((ring) => {
    log("ready", console.info, { version: ring.version });
    process.exit(0);
  })
  .catch(() => {
    log("failed");
    process.exit(1);
  });
