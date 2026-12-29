/**
 * Periodic customer key verification.
 *
 * Every 5 minutes in the API and the worker (and on demand from the admin status
 * route) this re-reads the tenant key row for the version the process uses, unwraps it
 * with the configured wrapper (KMS_KEY_ID or the local key file) and compares the result
 * with the cached data key using timingSafeEqual. A revoked, disabled, deleted or
 * mismatched key locks the process: every cached key buffer is zeroed, repository and
 * object calls throw KeyLocked (HTTP 423) and the encryption guard reports protected.
 * One transient failure is tolerated; two in a row lock. Recovery requires restoring key
 * access and restarting the process. Nothing here logs a key id or key material.
 */
import { timingSafeEqual } from "node:crypto";
import { armKeyDeadline, keyLockState, lockKeys, trackedRings } from "../../keyring.mjs";

export const VERIFY_INTERVAL_MS = 5 * 60 * 1000;
export const TRANSIENT_LIMIT = 2;

const fatalNames = {
  AccessDeniedException: "access-denied",
  AccessDenied: "access-denied",
  DisabledException: "disabled",
  KMSInvalidStateException: "invalid-state",
  NotFoundException: "not-found",
  InvalidCiphertextException: "mismatch",
  IncorrectKeyException: "mismatch",
  InvalidKeyUsageException: "invalid-state",
  UnrecognizedClientException: "access-denied",
};

/** Maps a wrapper failure to a lock code, or null for a transient failure such as a timeout. */
export function classifyFailure(error) {
  const name = String(error?.name || "");
  if (fatalNames[name]) return fatalNames[name];
  if (error?.code === "ENOENT" || error?.code === "EACCES") return "local-key-missing";
  const message = String(error?.message || "");
  if (message === "Key unavailable") return "local-key-missing";
  // AES-GCM authentication failure: the local key or KMS ciphertext does not match.
  if (/unable to authenticate data|Invalid sealed value/i.test(message)) return "mismatch";
  return null;
}

const state = { lastVerifiedAt: null, lastAttemptAt: null, lastFailureCode: null, transientFailures: 0, newestVersion: null };
export const verifyState = () => ({ ...state, ...keyLockState() });
export function resetVerifyStateForTests() {
  Object.assign(state, { lastVerifiedAt: null, lastAttemptAt: null, lastFailureCode: null, transientFailures: 0, newestVersion: null });
}

/** Each database read and unwrap is bounded so a stalled call counts as a failure. */
export const CALL_TIMEOUT_MS = 30 * 1000;
/** Cached keys stay usable for at most this long after the last successful verification. */
export const MAX_VERIFIED_AGE_MS = 3 * VERIFY_INTERVAL_MS;
function bounded(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(Error("Verification timed out"), { name: "TimeoutError" })), ms); });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

/**
 * One verification pass.
 * deps.readKeyRow(version) -> {version, wrapped} | null for that version.
 * deps.readNewestVersion() -> number (optional, reported as restart needed when newer).
 * deps.unwrap(version, wrapped) -> Buffer.
 * deps.ring defaults to the rings tracked by db.mjs. deps.timeoutMs bounds each call.
 * Returns {state:"ok"|"locked"|"unverified", code}.
 * Database failures, timeouts and transient unwrap failures all count toward TRANSIENT_LIMIT,
 * so blocking only the key table cannot keep cached keys usable.
 */
export async function verifyKeys(deps, now = new Date()) {
  if (keyLockState().locked) return { state: "locked", code: keyLockState().code };
  const ring = deps.ring ?? trackedRings()[0];
  if (!ring?.keys) return { state: "unverified", code: "no-ring" };
  state.lastAttemptAt = now.toISOString();
  const ms = deps.timeoutMs ?? CALL_TIMEOUT_MS;
  const version = ring.version;
  const cached = ring.keys.get(version);
  let row;
  try {
    row = await bounded(deps.readKeyRow(version), ms);
    if (row && deps.readNewestVersion) state.newestVersion = await bounded(deps.readNewestVersion(), ms);
  } catch { return transient("database-unavailable", now); }
  // A missing row means the key version was shredded or retired while this process ran.
  if (!row) return lock("key-row-missing", now);
  let unwrapped;
  try {
    unwrapped = Buffer.from(await bounded(deps.unwrap(version, row.wrapped), ms));
  } catch (error) {
    const code = classifyFailure(error);
    if (code) return lock(code, now);
    return transient("transient", now);
  }
  const same = Buffer.isBuffer(cached) && cached.length === unwrapped.length && timingSafeEqual(cached, unwrapped);
  unwrapped.fill(0);
  if (!same) return lock("mismatch", now);
  state.transientFailures = 0;
  state.lastFailureCode = null;
  state.lastVerifiedAt = now.toISOString();
  armKeyDeadline(MAX_VERIFIED_AGE_MS, deps.clock);
  return { state: "ok", code: null };
}

function transient(code, now) {
  state.transientFailures += 1;
  state.lastFailureCode = code;
  if (state.transientFailures >= TRANSIENT_LIMIT) return lock(code === "transient" ? "transient" : code, now);
  return { state: "unverified", code };
}

function lock(code, now) {
  state.lastFailureCode = code;
  lockKeys(code, now);
  return { state: "locked", code };
}

/** Runs verifyKeys at most once per interval. Used by both worker and API jobs. */
export function periodicVerifier(depsFactory, { every = VERIFY_INTERVAL_MS, clock } = {}) {
  let last = 0;
  return async (_db, ctx = {}) => {
    const now = Number(ctx.now ?? Date.now());
    if (now - last < every) return null;
    // No ring yet means no repository was built from initialize(); there is no cached key to check.
    const ring = ctx.ring ?? trackedRings()[0];
    if (!ring?.keys) return { state: "unverified", code: "no-ring" };
    // First run arms the cached key deadline; it is independent of this job loop completing.
    if (!last) armKeyDeadline(MAX_VERIFIED_AGE_MS, clock);
    last = now;
    return verifyKeys({ ...(await depsFactory()), ring, clock }, new Date(now));
  };
}
/** Real dependencies, imported lazily so modules that mock db.mjs never load it here. */
export async function liveVerifyDeps() {
  const { tx, tenant, wrappingKey } = await import("../../db.mjs");
  return {
    readKeyRow: async (version) => {
      const { rows } = await tx(c => c.query("SELECT version,wrapped FROM tenant_keys WHERE tenant=$1 AND version=$2", [tenant, version]));
      return rows[0] ?? null;
    },
    readNewestVersion: async () => {
      const { rows } = await tx(c => c.query("SELECT max(version)::int AS version FROM tenant_keys WHERE tenant=$1", [tenant]));
      return rows[0]?.version ?? null;
    },
    unwrap: async (version, wrapped) => wrappingKey(version).unwrap(wrapped),
  };
}
