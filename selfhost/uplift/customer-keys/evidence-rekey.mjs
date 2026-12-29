/**
 * Evidence SSE key rotation for the offline key maintenance tool.
 *
 * EVIDENCE_KMS_KEY_ID is S3 server side encryption layered over application sealing
 * with the tenant data key. Rotating it copies each sealed object body unchanged and
 * puts it again with the new SSE key, then confirms the change with HeadObject.
 * Objects already under the new key are skipped, so a failed run can be repeated and
 * resumes where it stopped. Retiring the old key is allowed only when every object
 * reports the new key. Progress records store key labels only, never key material.
 */
import { keyLabel, sameKey, validateKeyId } from "../../key-ids.mjs";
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

/**
 * deps: {ids:string[], head(id)->{keyId}, getRaw(id)->string, putRaw(id, body, keyId),
 *        target, fromKeyId?, progress?, save(progress), now?}
 * Returns the progress record. state is "verified" when every object reports the target key,
 * "interrupted" when a step failed (repeat the action to resume).
 */
export async function rekeyEvidence({ ids, head, getRaw, putRaw, target, fromKeyId = null, progress = null, save = async () => {}, now = () => new Date() }) {
  const valid = validateEvidenceTarget(target);
  if (!valid.ok) throw Error(valid.reason);
  const record = {
    id: progress?.id ?? null,
    kind: "evidence",
    fromVersion: null,
    toVersion: null,
    fromKeyLabel: progress?.fromKeyLabel ?? (fromKeyId ? keyLabel(fromKeyId) : null),
    toKeyLabel: keyLabel(target),
    startedAt: progress?.startedAt ?? now().toISOString(),
    objectsTotal: ids.length,
    objectsDone: 0,
    objectsSkipped: 0,
    objectsMoved: 0,
    verifiedAt: null,
    retiredAt: null,
    state: "running",
  };
  for (const id of ids) {
    try {
      const before = await head(id);
      if (sameKey(before?.keyId, target)) { record.objectsSkipped++; record.objectsDone++; continue; }
      await putRaw(id, await getRaw(id), target);
      const after = await head(id);
      if (!sameKey(after?.keyId, target)) throw Error("Object did not report the new key");
      record.objectsMoved++;
      record.objectsDone++;
      if (record.objectsMoved % 25 === 0) await save(record);
    } catch {
      record.state = "interrupted";
      record.updatedAt = now().toISOString();
      await save(record);
      return record;
    }
  }
  record.state = "verified";
  record.verifiedAt = now().toISOString();
  await save(record);
  return record;
}

/** Re-checks every object by HEAD. Retire is refused unless all report the target key. */
export async function retireEvidenceKey({ ids, head, target, progress, save = async () => {}, now = () => new Date() }) {
  const valid = validateEvidenceTarget(target);
  if (!valid.ok) throw Error(valid.reason);
  if (!progress || progress.kind !== "evidence" || progress.state !== "verified" || progress.toKeyLabel !== keyLabel(target))
    return { ok: false, reason: "Run evidence-rekey to completion for this key before retiring the old key." };
  let remaining = 0;
  for (const id of ids) {
    let reported = null;
    try { reported = (await head(id))?.keyId; } catch { reported = null; }
    if (!sameKey(reported, target)) remaining++;
  }
  if (remaining) return { ok: false, remaining, reason: "Some objects do not report the new key yet. Run evidence-rekey again." };
  const retired = { ...progress, retiredAt: now().toISOString(), state: "retired", objectsTotal: ids.length, objectsDone: ids.length };
  await save(retired);
  return { ok: true, progress: retired };
}
