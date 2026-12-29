import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { log, wrapper } from "./crypto.mjs";
import { tx, tenant, wrappingKey, repository } from "./db.mjs";
import { requireRestrictedRole } from "./database-role.mjs";
import { reencryptAllPending, rewrap, shredOrder, resealPending, verifyRotation, retireAllowed, maintenanceExitCode, policyHistoryVersionsSql } from "./keyring.mjs";
import { objectIds, reseal, remove, download, objectVersion, headObjectKey, rawObject, putRawObject, removeRawObject } from "./storage.mjs";
import { keyLabel, validateKeyId, sameKey } from "./key-ids.mjs";
import { ROTATIONS_KIND, keyDigest, rekeyEvidence, retireEvidenceKey, validateEvidenceTarget } from "./uplift/customer-keys/evidence-rekey.mjs";

// Offline operator tool. Input is JSON on stdin so nothing sensitive appears in arguments or logs:
//   {"action":"rotate","confirm":"<tenant id>","version":<current version>}
//   {"action":"resume","confirm":"<tenant id>","version":<current version>}
//   {"action":"verify","confirm":"<tenant id>","version":<current version>}
//   {"action":"retire","confirm":"<tenant id>","version":<current version>}
//   {"action":"rewrap","confirm":"<tenant id>","version":<current version>,"nextKey":"<64 hex>"}
//   {"action":"rewrap","confirm":"<tenant id>","version":<current version>,"nextKmsKeyId":"<key arn>"}
//   {"action":"evidence-rekey","confirm":"<tenant id>","version":<current version>,"nextEvidenceKmsKeyId":"<key arn>"}
//   {"action":"evidence-retire","confirm":"<tenant id>","version":<current version>,"nextEvidenceKmsKeyId":"<key arn>"}
//   {"action":"shred","confirm":"<tenant id>","version":<current version>}
// Data key rotation is rotate, then resume until objects are resealed, then verify, then retire.
// Retire deletes older tenant key rows only after verify passed for the newest version AND a fresh
// verification of every record and object passes inside the exclusive maintenance transaction.
// Stop the API and worker before retire so no object is written during that check.
// Key versions referenced by policy exception or policy audit history are always kept.
// Interrupted, verify-failed and refused outcomes exit with status 2.
// Output is counts, states and key labels only (alias or last 6 characters).
const actions = ["rotate", "resume", "verify", "retire", "rewrap", "evidence-rekey", "evidence-retire", "shred"];
const resets = ["rotate", "resume", "rewrap"];

async function latestProgress(db, kind, match = () => true) {
  const rows = (await db.list(ROTATIONS_KIND)).filter(r => r.kind === kind && r.state !== "retired" && match(r));
  return rows.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))[0] ?? null;
}
const saver = (db) => async (progress) => {
  progress.id ??= randomUUID();
  const { id, updated: _updated, ...data } = progress;
  await db.put(ROTATIONS_KIND, { ...data, updatedAt: new Date().toISOString() }, id);
};
const currentKeyLabel = () => process.env.KMS_KEY_ID ? keyLabel(process.env.KMS_KEY_ID) : "local key";

async function maintain() {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const { action, confirm, version } = input;
  if (confirm !== tenant || !actions.includes(action)) throw Error("Confirmation mismatch");
  if (action === "rewrap" && input.nextKmsKeyId && !validateKeyId(input.nextKmsKeyId).ok) throw Error("Invalid next KMS key id");
  if (action.startsWith("evidence-")) {
    if (!process.env.EVIDENCE_BUCKET) throw Error("Evidence key rotation requires S3 evidence storage");
    const check = validateEvidenceTarget(input.nextEvidenceKmsKeyId);
    if (!check.ok) throw Error("Invalid next evidence key id");
  }
  let ring, recordRows = [], callbackDone = false;
  pendingCommit = () => callbackDone;
  const counts = await tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(728161)");
    await requireRestrictedRole(c);
    await c.query("LOCK TABLE tenant_keys,records,transient IN ACCESS EXCLUSIVE MODE");
    const { rows } = await c.query(
      "SELECT version,wrapped FROM tenant_keys WHERE tenant=$1 ORDER BY version DESC",
      [tenant],
    );
    if (!rows.length || version !== rows[0].version) throw Error("Version mismatch");
    // Every key change ends sessions and sign-in flows, which are sealed with the current key.
    if (resets.includes(action)) await c.query("DELETE FROM transient WHERE tenant=$1", [tenant]);
    if (action === "shred") {
      const result = {};
      const statements = {
        transient: "DELETE FROM transient WHERE tenant=$1",
        records: "DELETE FROM records WHERE tenant=$1",
        tenant_keys: "DELETE FROM tenant_keys WHERE tenant=$1",
      };
      for (const table of shredOrder) {
        const deleted = await c.query(statements[table], [tenant]);
        result[table] = deleted.rowCount;
      }
      return result;
    }
    if (action === "rewrap") {
      const local = input.nextKey ? Buffer.from(String(input.nextKey), "hex") : null;
      if (!input.nextKmsKeyId && local?.length !== 32) throw Error("Next wrapping key required");
      // rewrap unwraps every new wrapping with the new wrapper before this transaction commits.
      const wrapped = await rewrap(rows, wrappingKey, (v) =>
        wrapper(tenant, v, input.nextKmsKeyId ? null : local, input.nextKmsKeyId),
      );
      for (const w of wrapped) {
        const result = await c.query("UPDATE tenant_keys SET wrapped=$1 WHERE tenant=$2 AND version=$3", [
          w.wrapped,
          tenant,
          w.version,
        ]);
        if (result.rowCount !== 1) throw Error("Incomplete rewrap");
      }
      local?.fill(0);
      const keys = new Map();
      for (const r of rows) keys.set(r.version, await wrappingKey(r.version).unwrap(r.wrapped));
      ring = { keys, key: keys.get(version), version };
      // The progress record commits with the wrapping updates, never separately.
      await saver(repository(ring, fn => fn(c)))({ kind: "kek", fromVersion: version, toVersion: version, fromKeyLabel: currentKeyLabel(),
        toKeyLabel: input.nextKmsKeyId ? keyLabel(input.nextKmsKeyId) : "local key", startedAt: new Date().toISOString(),
        objectsDone: 0, objectsTotal: 0, verifiedAt: new Date().toISOString(), retiredAt: null, state: "verified" });
      callbackDone = true;
      return { keyRows: wrapped.length };
    }
    const keys = new Map();
    for (const r of rows) keys.set(r.version, await wrappingKey(r.version).unwrap(r.wrapped));
    if (action === "verify" || action === "retire") {
      ring = { keys, key: keys.get(version), version };
      const { rows: records } = await c.query("SELECT kind,id,version,ciphertext FROM records WHERE tenant=$1", [tenant]);
      recordRows = records;
      if (action === "retire") {
        await c.query("LOCK TABLE policy_exceptions,policy_check_audit_log IN SHARE MODE");
        const progress = await latestProgress(repository(ring, fn => fn(c)), "dek");
        if (!retireAllowed(progress, version)) throw Error("Verify required before retire");
        if (records.some(r => r.version !== version)) throw Error("Records remain on older key versions");
        // A historical verified row is not enough: objects may have been restored under an older
        // version since. Re-verify every current record and object now; a failed listing aborts.
        let fresh;
        try {
          fresh = await verifyRotation({ tenant, rows: records, keys, version, ids: await objectIds(),
            objectVersion, readObject: id => download(ring, id) });
        } catch { throw Error("Fresh verification failed"); }
        if (!fresh.ok) throw Error("Fresh verification failed");
        const { rows: history } = await c.query(policyHistoryVersionsSql, [tenant]);
        const keep = history.map(r => r.version).filter(v => Number.isInteger(v) && v < version);
        const deleted = await c.query("DELETE FROM tenant_keys WHERE tenant=$1 AND version<$2 AND NOT (version = ANY($3::int[]))", [tenant, version, keep]);
        await saver(repository(ring, fn => fn(c)))({ ...progress, retiredAt: new Date().toISOString(), state: "retired", retainedForHistory: keep.length });
        return { retiredKeyRows: deleted.rowCount, retainedForPolicyHistory: keep.length, version };
      }
      return { version };
    }
    if (action !== "rotate") {
      ring = { keys, key: keys.get(version), version };
      return { records: 0, version };
    }
    const nextKey = randomBytes(32),
      nextVersion = version + 1;
    const nextWrapped = await wrappingKey(nextVersion).wrap(nextKey);
    // The new version must unwrap with the configured wrapper before any record moves to it,
    // so a key policy that allows Encrypt but not Decrypt for this context rolls back here.
    let check;
    try { check = Buffer.from(await wrappingKey(nextVersion).unwrap(nextWrapped)); }
    catch { throw Error("Rotation verification failed"); }
    const same = check.length === nextKey.length && timingSafeEqual(check, nextKey);
    check.fill(0);
    if (!same) throw Error("Rotation verification failed");
    await c.query("INSERT INTO tenant_keys(tenant,version,wrapped) VALUES ($1,$2,$3)", [tenant, nextVersion, nextWrapped]);
    const records = await reencryptAllPending(c,{tenant,keys,nextVersion,nextKey});
    keys.set(nextVersion, nextKey);
    ring = { keys, key: nextKey, version: nextVersion };
    return { records, version: nextVersion };
  });
  callbackDone = false;
  const db = ring ? repository(ring) : null;
  const save = db ? saver(db) : async () => {};
  // Objects move after the database commit. Older key rows remain until retire, so a partial run
  // stays readable and resume skips objects already at the newest version.
  if (action === "rotate" || action === "resume") {
    const prior = action === "resume" ? await latestProgress(db, "dek", p => p.toVersion === ring.version) : null;
    const progress = prior ?? { kind: "dek", fromVersion: action === "rotate" ? version : null, toVersion: ring.version,
      fromKeyLabel: currentKeyLabel(), toKeyLabel: currentKeyLabel(), startedAt: new Date().toISOString(),
      objectsDone: 0, objectsTotal: 0, verifiedAt: null, retiredAt: null, state: "running" };
    const result = await resealPending({ ids: await objectIds(), objectVersion, reseal: id => reseal(ring, id),
      version: ring.version, progress, save });
    Object.assign(counts, { objects: result.objectsDone, objectsTotal: result.objectsTotal, state: result.state });
  }
  if (action === "verify") {
    // Invalidate any earlier success first, so a verify that cannot list objects leaves nothing to retire on.
    const prior = await latestProgress(db, "dek", p => p.toVersion === ring.version);
    if (prior) await save({ ...prior, verifiedAt: null, state: "verifying" });
    const ids = await objectIds();
    const result = await verifyRotation({ tenant, rows: recordRows, keys: ring.keys, version: ring.version, ids,
      objectVersion, readObject: id => download(ring, id) });
    const progress = await latestProgress(db, "dek", p => p.toVersion === ring.version) ?? { kind: "dek", fromVersion: null,
      toVersion: ring.version, fromKeyLabel: currentKeyLabel(), toKeyLabel: currentKeyLabel(), startedAt: new Date().toISOString(),
      objectsDone: 0, objectsTotal: ids.length, verifiedAt: null, retiredAt: null, state: "running" };
    await save({ ...progress, objectsTotal: ids.length, objectsDone: ids.length - result.objectsStale - result.objectsFailed,
      verifiedAt: result.ok ? new Date().toISOString() : null, state: result.ok ? "verified" : "verify-failed" });
    const { ok: _ok, ...rest } = result;
    Object.assign(counts, rest, { state: result.ok ? "verified" : "verify-failed" });
  }
  if (action === "rewrap") {
    counts.next = input.nextKmsKeyId
      ? "Set KMS_KEY_ID to the new key id in the protected env file, then restart the API and worker."
      : "Replace the local key file with the new key, then restart the API and worker.";
  }
  if (action === "evidence-rekey" || action === "evidence-retire") {
    const target = input.nextEvidenceKmsKeyId;
    const ids = await objectIds();
    const progress = await latestProgress(db, "evidence", p => p.toKeyDigest === keyDigest(target));
    if (action === "evidence-rekey") {
      const configured = process.env.EVIDENCE_KMS_KEY_ID || null;
      // The source is the key objects are on now. When the writer already uses the target (second pass
      // after restart), there is no separate source to restore to.
      const fromKeyId = configured && !sameKey(configured, target) ? configured : null;
      const result = await rekeyEvidence({ ids, head: headObjectKey, getRaw: rawObject, putRaw: putRawObject, removeRaw: removeRawObject, target,
        fromKeyId, progress, save });
      Object.assign(counts, { objects: result.objectsDone, objectsTotal: result.objectsTotal, moved: result.objectsMoved,
        skipped: result.objectsSkipped, state: result.state });
    } else {
      const result = await retireEvidenceKey({ ids, head: headObjectKey, getRaw: rawObject, target,
        configuredKeyId: process.env.EVIDENCE_KMS_KEY_ID || null, progress, save });
      Object.assign(counts, result.ok ? { state: "retired", next: "Disable the old evidence key only after backups that reference it expire." }
        : { state: "refused", remaining: result.remaining ?? null, reason: result.reason });
    }
  }
  if (action === "shred") {
    let objects = 0;
    try {
      for (const id of await objectIds()) {
        await remove(id);
        objects++;
      }
    } catch {
      counts.objectsNote = "Object deletion not permitted for this role; objects are unreadable without the key rows";
    }
    counts.objects = objects;
  }
  for (const value of ring?.keys?.values?.() ?? []) value.fill(0);
  const code = maintenanceExitCode(counts.state);
  log(action === "shred" ? "shred" : code ? "failed" : "rotation", console.info, { action, ...counts });
  process.stdout.write(JSON.stringify({ action, ...counts }) + "\n");
  return code;
}
let pendingCommit = () => false;
maintain()
  .then((code) => process.exit(code))
  .catch((error) => {
    log("failed");
    if (pendingCommit()) {
      // The transaction body finished but COMMIT did not confirm. The new wrapper may or may not be active.
      process.stderr.write("Rewrap commit outcome uncertain. Keep both wrapping keys. See docs/BYOK.md, Identify the active wrapper.\n");
      process.exit(3);
    }
    // Only fixed messages from this tool are shown; provider errors may carry identifiers.
    const safe = /^(Confirmation mismatch|Version mismatch|Invalid next KMS key id|Invalid next evidence key id|Evidence key rotation requires S3 evidence storage|Next wrapping key required|Rewrap verification failed|Rotation verification failed|Fresh verification failed|Incomplete rewrap|Verify required before retire|Records remain on older key versions|Evidence rekey target matches the current evidence key)$/;
    if (safe.test(error?.message || "")) process.stderr.write(error.message + "\n");
    process.exit(1);
  });
