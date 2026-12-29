/**
 * Rotate records and rewrap tenant data keys during maintenance.
 * The caller supplies the tenant and holds the exclusive transaction for bulk updates.
 * Rotation rebuilds keyed indexes. Rewrapping keeps key bytes and versions intact
 * so existing records and evidence remain readable.
 */
import { recordTerms } from "./search.mjs";
import { seal, open, index } from "./crypto.mjs";
import { timingSafeEqual } from "node:crypto";

// Field that carries the blind index for each kind. Lookups match on HMAC digests, never plaintext.
const contactField = {
  people: "Email",
  access: "Account",
  trust: "Approved email",
  "trust-requests": "Email",
  audits: "Auditor email",
  auditor: "Auditor email",
  vendors: "Contact email",
  invites: "email",
  Users: "userName",
  Groups: "displayName",
};
export const indexedKinds = Object.keys(contactField);
export function contact(kind, row) {
  const value = row?.[contactField[kind]];
  return typeof value === "string" && value.trim() ? value : undefined;
}

// DEK rotation: opens every row with its own version and seals it under the next version.
// AAD stays [tenant, kind, id, version], so a row cannot be replayed under another version.
export function reencrypt({ tenant, rows, keys, nextVersion, nextKey }) {
  return rows.map((r) => {
    const key = keys.get(r.version);
    if (!key) throw Error("Key version unavailable");
    const plain = open(key, [tenant, r.kind, r.id, r.version], r.ciphertext);
    const data = JSON.parse(plain);
    const value = contact(r.kind, data);
    return {
      kind: r.kind,
      id: r.id,
      version: nextVersion,
      ciphertext: seal(nextKey, [tenant, r.kind, r.id, nextVersion], plain),
      terms: recordTerms(nextKey, r.kind, data),
      lookup: value ? index(nextKey, value) : null,
    };
  });
}

// Run only inside the caller's exclusive maintenance transaction. A failed
// authentication, stale version or missing update aborts the entire transaction.
export async function reencryptAllPending(c, {tenant, keys, nextVersion, nextKey}) {
  const {rows} = await c.query(
    "SELECT kind,id,version,ciphertext FROM records WHERE tenant=$1 AND version<>$2 FOR UPDATE",
    [tenant,nextVersion]);
  for (const row of rows) {
    const [r] = reencrypt({tenant,rows:[row],keys,nextVersion,nextKey});
    const result = await c.query(
      "UPDATE records SET version=$1,ciphertext=$2,lookup=$3,search_terms=$7 WHERE tenant=$4 AND kind=$5 AND id=$6 AND version=$8",
      [r.version,r.ciphertext,r.lookup,tenant,r.kind,r.id,r.terms,row.version]);
    if (result.rowCount!==1) throw Error("Incomplete record rotation");
  }
  return rows.length;
}

// KEK rotation: unwraps each DEK with the old wrapping key and wraps it with the new one.
// No record is decrypted, so this is safe to run on large tenants. Each new wrapping is
// unwrapped again with the new wrapper and compared before the caller commits, so a key
// policy that allows Encrypt but not Decrypt aborts the transaction instead of locking data out.
export async function rewrap(rows, from, to) {
  const out = [];
  for (const r of rows) {
    const key = Buffer.from(await from(r.version).unwrap(r.wrapped));
    try {
      const wrapped = await to(r.version).wrap(key);
      let check;
      try { check = Buffer.from(await to(r.version).unwrap(wrapped)); }
      catch { throw Error("Rewrap verification failed"); }
      const same = check.length === key.length && timingSafeEqual(check, key);
      check.fill(0);
      if (!same) throw Error("Rewrap verification failed");
      out.push({ version: r.version, wrapped });
    } finally { key.fill(0); }
  }
  return out;
}

// Process key lock. One install is one tenant, so the state is per process.
// When a periodic check finds the KEK revoked, disabled or mismatched, every cached DEK
// buffer is zeroed and every repository and object call throws KeyLocked (HTTP 423).
// Nothing falls back to plaintext or to a cached copy. Recovery requires a restart.
export class KeyLocked extends Error {
  constructor(scope = "data") {
    super("Customer key unavailable");
    this.name = "KeyLocked";
    this.status = 423;
    this.scope = scope;
  }
}
const lockState = { locked: false, code: null, at: null, evidenceLocked: false, evidenceCode: null, evidenceAt: null };
const rings = new Set();
/** db.mjs registers every ring it builds a repository for, so a lock can zero them all. */
export function trackRing(ring) {
  if (ring && typeof ring === "object") rings.add(ring);
  return ring;
}
export const trackedRings = () => [...rings];
export function zeroizeRing(ring) {
  for (const value of ring?.keys?.values?.() ?? []) if (Buffer.isBuffer(value)) value.fill(0);
  if (Buffer.isBuffer(ring?.key)) ring.key.fill(0);
}
/** code: key-locked reason such as access-denied, disabled, invalid-state, not-found, mismatch, local-key-missing, transient. */
export function lockKeys(code, at = new Date()) {
  if (!lockState.locked) Object.assign(lockState, { locked: true, code: String(code || "locked"), at: at.toISOString() });
  for (const ring of rings) zeroizeRing(ring);
  return keyLockState();
}
export function lockEvidenceKey(code, at = new Date()) {
  if (!lockState.evidenceLocked) Object.assign(lockState, { evidenceLocked: true, evidenceCode: String(code || "locked"), evidenceAt: at.toISOString() });
  return keyLockState();
}
export const keyLockState = () => ({ ...lockState, verifiedUntil: deadline.until ? new Date(deadline.until).toISOString() : null });
// Cached key authorization expires unless a verification succeeds in time. The periodic
// verifier arms this on its first run and extends it on every success, so a hung or
// starved check cannot keep cached keys usable indefinitely.
const deadline = { until: 0, clock: () => Date.now() };
export function armKeyDeadline(maxAgeMs, clock = deadline.clock) {
  deadline.clock = clock;
  deadline.until = clock() + maxAgeMs;
}
/** Called at the top of every repository operation and object read or write, and at each key use. */
export function assertKeyUsable(scope = "data") {
  if (!lockState.locked && deadline.until && deadline.clock() > deadline.until) lockKeys("verification-overdue", new Date(deadline.clock()));
  if (lockState.locked) throw new KeyLocked("data");
  if (scope === "evidence" && lockState.evidenceLocked) throw new KeyLocked("evidence");
}
/** Test support only: clears process lock state and tracked rings. */
export function resetKeyLockForTests() {
  Object.assign(lockState, { locked: false, code: null, at: null, evidenceLocked: false, evidenceCode: null, evidenceAt: null });
  Object.assign(deadline, { until: 0, clock: () => Date.now() });
  rings.clear();
}

// Resumable object reseal after a DEK rotation. Objects whose stored version prefix is
// already the newest version are skipped, so a repeated run only moves what is left.
// deps: {ids, objectVersion(id), reseal(id), version, progress, save(progress)}
export async function resealPending({ ids, objectVersion, reseal, version, progress, save = async () => {} }) {
  const record = { ...progress, objectsTotal: ids.length, objectsDone: 0, state: "resealing" };
  for (const id of ids) {
    try {
      if (await objectVersion(id) !== version) await reseal(id);
      record.objectsDone++;
      if (record.objectsDone % 25 === 0) await save(record);
    } catch {
      record.state = "interrupted";
      await save(record);
      return record;
    }
  }
  record.state = "resealed";
  await save(record);
  return record;
}

// Verification before retiring old key versions: every record must already be at the newest
// version and open with it, and every object must carry the newest version prefix and open.
// deps: {tenant, rows:[{kind,id,version,ciphertext}], keys, version, ids, objectVersion(id), readObject(id)}
export async function verifyRotation({ tenant, rows, keys, version, ids, objectVersion, readObject }) {
  const key = keys.get(version);
  if (!key) return { ok: false, reason: "Newest key version unavailable" };
  let stale = 0, failed = 0;
  for (const r of rows) {
    if (r.version !== version) { stale++; continue; }
    try { open(key, [tenant, r.kind, r.id, r.version], r.ciphertext); } catch { failed++; }
  }
  let objectsStale = 0, objectsFailed = 0;
  for (const id of ids) {
    try {
      if (await objectVersion(id) !== version) { objectsStale++; continue; }
      await readObject(id);
    } catch { objectsFailed++; }
  }
  const ok = !stale && !failed && !objectsStale && !objectsFailed;
  return { ok, records: rows.length, stale, failed, objects: ids.length, objectsStale, objectsFailed };
}

// Retire is allowed only after a passing verify for the newest version with no later rotation.
export function retireAllowed(progress, newestVersion) {
  return !!progress && progress.kind === "dek" && progress.state === "verified" && progress.toVersion === newestVersion && !!progress.verifiedAt;
}

// Key maintenance exit status: an interrupted reseal or rekey, a failed verify and a refused
// retire all exit nonzero so a scripted guided sequence stops before the next step.
export const failedMaintenanceStates = ["interrupted", "verify-failed", "refused"];
export const maintenanceExitCode = (state) => failedMaintenanceStates.includes(state) ? 2 : 0;

// Key versions still referenced by policy exception and policy audit history. Audit rows are
// immutable and cannot be resealed, so retire keeps these key rows. Field values are "<version>:<sealed>".
export const policyHistoryVersionsSql = `SELECT DISTINCT split_part(x,':',1)::int AS version FROM (
  SELECT unnest(ARRAY[p.owner,p.compensating_controls,p.rationale,p.revocation_reason,p.approver,p.revoked_by]) AS x
    FROM policy_exceptions p WHERE p.tenant=$1
  UNION ALL
  SELECT unnest(ARRAY[a.actor_label,a.reason,a.metadata->>'owner',a.metadata->>'compensating_controls'])
    FROM policy_check_audit_log a WHERE a.tenant=$1
) s WHERE x ~ '^[0-9]{1,9}:'`;

// Crypto-shredding runs in one transaction. Records reference key rows, so they go first; the commit
// removes the wrapped DEKs and every remaining ciphertext or object becomes unreadable.
export const shredOrder = ["transient", "records", "tenant_keys"];
