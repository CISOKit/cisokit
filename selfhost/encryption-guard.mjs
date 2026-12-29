/**
 * Encryption guard for AI and content features.
 *
 * Every feature that reads record or file content for inference asks this
 * guard first. A protected answer means the caller must refuse, fall back to
 * nothing (not to metadata from a cached copy) and record a refused outcome.
 * The keys slice owns the real checks (key access verified recently, ring not
 * locked after a failed KMS or local key check). Until it registers a check,
 * the guard reports "not protected".
 *
 * One install is one tenant, so the scope is the instance plus an optional
 * record kind and id.
 */
const checks = [];

/** Keys slice registers one async check: ({kind, id, purpose}) => {protected, reason, code} | null. */
export function registerProtectionCheck(check) {
  if (typeof check !== "function") throw TypeError("Protection check must be a function");
  checks.push(check);
  return () => { const at = checks.indexOf(check); if (at >= 0) checks.splice(at, 1); };
}

/**
 * Result: {protected:boolean, reason:string|null, code:string|null}.
 * A check that throws counts as protected (fail closed).
 */
export async function protectionStatus({ kind = null, id = null, purpose = "ai" } = {}) {
  for (const check of checks) {
    let result;
    try { result = await check({ kind, id, purpose }); }
    catch { return { protected: true, reason: "Key status could not be verified.", code: "key-check-failed" }; }
    if (result?.protected) return { protected: true, reason: result.reason || "Protected data is locked.", code: result.code || "protected" };
  }
  return { protected: false, reason: null, code: null };
}

/** Throws a GuardRefusal when protected. Routes map it to HTTP 423. */
export class GuardRefusal extends Error {
  constructor(status) { super(status.reason || "Protected data is locked."); this.code = status.code; this.status = 423; }
}
export async function assertNotProtected(scope) {
  const status = await protectionStatus(scope);
  if (status.protected) throw new GuardRefusal(status);
  return status;
}
