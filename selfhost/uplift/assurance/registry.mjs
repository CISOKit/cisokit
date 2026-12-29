/**
 * One registration point for the assurance slices so shared files change once.
 * api.mjs calls mountAssurance and startAssuranceApiJobs. worker.mjs calls
 * runAssuranceWorkerJobs once per loop. Each slice owns its routes.mjs.
 */
import { log } from "../../crypto.mjs";
import { mountAISettings } from "../../ai-invoke.mjs";
import * as evidence from "../evidence-verdict/routes.mjs";
import * as policy from "../policy-monitoring/routes.mjs";
import * as keys from "../customer-keys/routes.mjs";
import * as owners from "../owner-evidence/routes.mjs";

// Keys first so its protection check is registered before AI routes run.
export const slices = [["keys", keys], ["evidence", evidence], ["policy", policy], ["owners", owners]];

/** deps: {db, env, ring, actorOf, adminOnly, staffOnly, readObject, rateLimit} */
export function mountAssurance(app, deps) {
  mountAISettings(app, deps);
  for (const [, slice] of slices) slice.mount(app, deps);
}

async function runAll(list, source, db, ctx) {
  for (const [name, slice] of slices) for (const job of slice[list] ?? []) {
    try { await job(db, ctx); }
    catch { log("failed", console.info, { source: source + ":" + name }); }
  }
}

/** Worker loop hook. ctx: {now, ring}. Jobs must not need AI provider settings. */
export const runAssuranceWorkerJobs = (db, ctx = {}) => runAll("workerJobs", "assurance-worker", db, { now: Date.now(), ...ctx });

/** API process interval for jobs that need the AI provider. Returns a stop function. */
export function startAssuranceApiJobs(deps, { every = 60000 } = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await runAll("apiJobs", "assurance-api", deps.db, { ...deps, now: Date.now() }); }
    finally { running = false; }
  }, every);
  timer.unref?.();
  return () => clearInterval(timer);
}
