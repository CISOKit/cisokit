/**
 * Evidence SSE key rotation for the offline key maintenance tool.
 *
 * EVIDENCE_KMS_KEY_ID is S3 server side encryption layered over application sealing
 * with the tenant data key. Rotating it copies each sealed object body unchanged and
 * puts it again with the new SSE key, then confirms the change with HeadObject and a read back.
 * Objects already under the new key are skipped, so a failed run can be repeated and
 * resumes where it stopped. Retiring the old key is allowed only when every object
 * reports the new key. Progress records store key labels only, never key material.
 */
import { createHash } from "node:crypto";
import { keyIdPart, keyLabel, sameKey, validateKeyId } from "../../key-ids.mjs";
import { assuranceKinds } from "../assurance/kinds.mjs";

export const ROTATIONS_KIND = assuranceKinds.keyRotations;

/** The new evidence key must be a key ARN or key id so HeadObject results can be compared. */
export function validateEvidenceTarget(value) {
  const check = validateKeyId(value);
  if (!check.ok) return check;
  if (check.type === "alias" || check.type === "alias-arn")
    return { ok: false, reason: "Use the key ARN or key id for evidence rekey; S3 reports the key ARN, so an alias cannot be verified." };
  return check;
}

/** Full, nonreversible binding of a progress record to one canonical key id (same suffix keys differ). */
export function keyDigest(value) {
  const part = keyIdPart(value) ?? String(value ?? "");
  return createHash("sha256").update("cisokit-evidence-key:" + part).digest("hex").slice(0, 32);
}
export const ROTATION_CANARY = "00000000-0000-4000-8000-0000000000c2";
const digestOf = (body) => createHash("sha256").update(String(body)).digest("hex");

/**
 * deps: {ids:string[], head(id)->{keyId}, getRaw(id)->string, putRaw(id, body, keyId), removeRaw?(id),
 *        target, fromKeyId?, progress?, save(progress), now?}
 * Before touching any original, a canary is written with the target key, read back and removed,
 * so a grant that allows Encrypt but not Decrypt stops the run. Each moved object is checked by
 * HEAD and then read back and compared with the source body; on failure the source body is put back
 * under the source key. Skipped objects are read too, proving the service can decrypt them.
 * Returns the progress record. state is "verified" when every object reports and reads with the
 * target key, "interrupted" when a step failed (repeat the action to resume).
 */
export async function rekeyEvidence({ ids, head, getRaw, putRaw, removeRaw = async () => {}, target, fromKeyId = null, progress = null, save = async () => {}, now = () => new Date() }) {
  const valid = validateEvidenceTarget(target);
  if (!valid.ok) throw Error(valid.reason);
  if (fromKeyId && sameKey(fromKeyId, target)) throw Error("Evidence rekey target matches the current evidence key");
  const record = {
    id: progress?.id ?? null,
    kind: "evidence",
    fromVersion: null,
    toVersion: null,
    fromKeyLabel: progress?.fromKeyLabel ?? (fromKeyId ? keyLabel(fromKeyId) : null),
    toKeyLabel: keyLabel(target),
    toKeyDigest: keyDigest(target),
    startedAt: progress?.startedAt ?? now().toISOString(),
    objectsTotal: ids.length,
    objectsDone: 0,
    objectsSkipped: 0,
    objectsMoved: 0,
    verifiedAt: null,
    retiredAt: null,
    state: "running",
  };
  const fail = async (reason) => {
    record.state = "interrupted";
    record.reason = reason;
    record.updatedAt = now().toISOString();
    await save(record);
    return record;
  };
  try {
    const probe = "rotation-canary-" + now().toISOString();
    await putRaw(ROTATION_CANARY, probe, target);
    const ok = sameKey((await head(ROTATION_CANARY))?.keyId, target) && await getRaw(ROTATION_CANARY) === probe;
    await removeRaw(ROTATION_CANARY);
    if (!ok) return fail("canary");
  } catch { return fail("canary"); }
  for (const id of ids) {
    if (id === ROTATION_CANARY) { record.objectsDone++; continue; }
    let source = null, moved = false;
    try {
      const before = await head(id);
      source = await getRaw(id);
      if (sameKey(before?.keyId, target)) { record.objectsSkipped++; record.objectsDone++; continue; }
      await putRaw(id, source, target);
      moved = true;
      const after = await head(id);
      if (!sameKey(after?.keyId, target)) throw Error("Object did not report the new key");
      if (digestOf(await getRaw(id)) !== digestOf(source)) throw Error("Object did not read back");
      record.objectsMoved++;
      record.objectsDone++;
      if (record.objectsMoved % 25 === 0) await save(record);
    } catch {
      // Keep a recoverable source: put the original body back under the source key.
      if (moved && source !== null && fromKeyId) { try { await putRaw(id, source, fromKeyId); } catch { /* reported as interrupted */ } }
      return fail("object");
    }
  }
  record.state = "verified";
  record.verifiedAt = now().toISOString();
  await save(record);
  return record;
}

/**
 * Re-checks every object by HEAD and by reading it. Retire is refused unless the writer
 * configuration (configuredKeyId, normally EVIDENCE_KMS_KEY_ID) already names the target,
 * progress is bound to the full target digest, and every object reports and reads with it.
 */
export async function retireEvidenceKey({ ids, head, getRaw, target, configuredKeyId, progress, save = async () => {}, now = () => new Date() }) {
  const valid = validateEvidenceTarget(target);
  if (!valid.ok) throw Error(valid.reason);
  if (!configuredKeyId || !sameKey(configuredKeyId, target))
    return { ok: false, reason: "Set EVIDENCE_KMS_KEY_ID to the new key and restart the API and worker, then run evidence-rekey again before retiring." };
  if (!progress || progress.kind !== "evidence" || progress.state !== "verified" || progress.toKeyDigest !== keyDigest(target))
    return { ok: false, reason: "Run evidence-rekey to completion for this key before retiring the old key." };
  let remaining = 0;
  for (const id of ids) {
    let readable = false;
    try { readable = sameKey((await head(id))?.keyId, target) && typeof (await getRaw(id)) === "string"; } catch { readable = false; }
    if (!readable) remaining++;
  }
  if (remaining) return { ok: false, remaining, reason: "Some objects do not report or read with the new key yet. Run evidence-rekey again." };
  const retired = { ...progress, retiredAt: now().toISOString(), state: "retired", objectsTotal: ids.length, objectsDone: ids.length };
  await save(retired);
  return { ok: true, progress: retired };
}