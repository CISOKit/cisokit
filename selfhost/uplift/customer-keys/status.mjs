/**
 * Admin key status. Reports modes, labels, versions and verification state only.
 * Never key material, wrapped keys or full key ids: labels are an alias or the
 * last 6 characters. One install is one tenant, so there is one status per instance.
 */
import { keyLabel, isKeyId } from "../../key-ids.mjs";
import { verifyState } from "./verify.mjs";

const rotationFields = ["id", "kind", "fromVersion", "toVersion", "fromKeyLabel", "toKeyLabel", "startedAt", "objectsDone", "objectsTotal", "verifiedAt", "retiredAt", "state"];
const label = (value) => (typeof value === "string" ? value.slice(0, 64) : null);

export function projectRotation(row) {
  const out = {};
  for (const field of rotationFields) {
    const value = row?.[field];
    out[field] = typeof value === "number" && Number.isFinite(value) ? value
      : field.endsWith("Label") ? label(value)
      : typeof value === "string" ? value.slice(0, 64) : null;
  }
  return out;
}

/** deps: {env, ring, rotations:[], kmsRotationEnabled:boolean|null} */
export function keyStatus({ env, ring, rotations = [], kmsRotationEnabled = null }) {
  const verify = verifyState();
  const kms = !!env.KMS_KEY_ID;
  const evidenceKey = env.EVIDENCE_BUCKET && env.EVIDENCE_KMS_KEY_ID ? env.EVIDENCE_KMS_KEY_ID : null;
  const state = verify.locked ? "locked" : verify.lastVerifiedAt ? "ok" : "unverified";
  return {
    oneTenant: "One install is one tenant. These keys protect this instance only.",
    mode: kms ? "kms" : "local",
    keyLabel: kms ? (isKeyId(env.KMS_KEY_ID) ? keyLabel(env.KMS_KEY_ID) : "invalid key id") : "local key file",
    evidence: {
      mode: evidenceKey ? "sse-kms" : "none",
      keyLabel: evidenceKey ? (isKeyId(evidenceKey) ? keyLabel(evidenceKey) : "invalid key id") : null,
      state: verify.evidenceLocked ? "locked" : evidenceKey ? "ok" : "none",
    },
    dekVersion: Number.isInteger(ring?.version) ? ring.version : null,
    dekCreated: typeof ring?.created === "string" ? ring.created : null,
    newestVersion: verify.newestVersion,
    restartRecommended: Number.isInteger(verify.newestVersion) && Number.isInteger(ring?.version) && verify.newestVersion > ring.version,
    kmsRotationEnabled: kms ? kmsRotationEnabled : null,
    lastVerifiedAt: verify.lastVerifiedAt,
    lastAttemptAt: verify.lastAttemptAt,
    state,
    lockedCode: verify.locked ? verify.code : null,
    lockedAt: verify.locked ? verify.at : null,
    verifyEveryMinutes: 5,
    rotations: rotations.slice(0, 20).map(projectRotation),
  };
}
