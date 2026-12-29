/**
 * Customer keys slice entry point registered in ../assurance/registry.mjs.
 *
 * - Registers the real encryption guard check: a locked data key protects everything
 *   (code key-locked); a locked evidence key protects evidence-vault content.
 * - GET /api/keys/status (admin only) reports modes, labels, versions and verification
 *   state with no key material and no full key ids.
 * - POST /api/keys/verify (admin only) runs the key check now.
 * - workerJobs and apiJobs re-verify the data key every 5 minutes in each process.
 * Rotation, rewrap, evidence rekey and shredding stay in the offline operator tool
 * (selfhost/key-maintenance.mjs); the UI shows the commands and never runs them.
 */
import { registerProtectionCheck } from "../../encryption-guard.mjs";
import { keyLockState } from "../../keyring.mjs";
import { rotationEnabled } from "../../crypto.mjs";
import { isKeyId } from "../../key-ids.mjs";
import { assuranceKinds } from "../assurance/kinds.mjs";
import { keyStatus } from "./status.mjs";
import { liveVerifyDeps, periodicVerifier, verifyKeys } from "./verify.mjs";

/** Guard check used by AI and content features. Exported for tests. */
export function keyProtection({ kind } = {}) {
  const state = keyLockState();
  if (state.locked) return { protected: true, code: "key-locked", reason: "Customer key unavailable." };
  if (state.evidenceLocked && (kind === "evidence-vault" || kind === "objects"))
    return { protected: true, code: "evidence-key-locked", reason: "Evidence key unavailable." };
  return null;
}
let registered = false;
export function registerKeyProtection() {
  if (!registered) { registerProtectionCheck(keyProtection); registered = true; }
}
registerKeyProtection();

// KMS rotation status is cached for an hour so the status page does not call KMS on every view.
let rotationCache = { at: 0, value: null };
async function kmsRotation(env, lookup) {
  if (!env.KMS_KEY_ID || !isKeyId(env.KMS_KEY_ID)) return null;
  if (Date.now() - rotationCache.at < 3600000) return rotationCache.value;
  let value = null;
  try { value = await lookup(env.KMS_KEY_ID); } catch { value = null; }
  rotationCache = { at: Date.now(), value };
  return value;
}

async function rotations(db) {
  if (keyLockState().locked) return [];
  try {
    const rows = await db.list(assuranceKinds.keyRotations);
    return rows.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
  } catch { return []; }
}

/** deps: {db, env, ring, verifyDeps?, kmsRotationLookup?} */
export function mount(app, deps) {
  const env = deps.env ?? process.env;
  const lookup = deps.kmsRotationLookup ?? (id => rotationEnabled(id));
  const status = async () => keyStatus({ env, ring: deps.ring, rotations: await rotations(deps.db), kmsRotationEnabled: await kmsRotation(env, lookup) });
  app.get("/api/keys/status", async (req, res) => {
    if (req.user?.role !== "admin") return res.sendStatus(403);
    res.set("Cache-Control", "no-store");
    res.json(await status());
  });
  let lastManual = 0;
  app.post("/api/keys/verify", async (req, res) => {
    if (req.user?.role !== "admin") return res.sendStatus(403);
    if (Date.now() - lastManual < 30000) return res.sendStatus(429);
    lastManual = Date.now();
    const verifyDeps = deps.verifyDeps ?? await liveVerifyDeps();
    const result = await verifyKeys({ ...verifyDeps, ring: deps.ring });
    res.set("Cache-Control", "no-store");
    res.json({ result: { state: result.state, code: result.code }, status: await status() });
  });
}

const workerVerify = periodicVerifier(liveVerifyDeps);
const apiVerify = periodicVerifier(liveVerifyDeps);
export const workerJobs = [(db, ctx) => workerVerify(db, ctx)];
export const apiJobs = [(db, ctx) => apiVerify(db, ctx)];
