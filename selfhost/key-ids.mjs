/**
 * Validate AWS KMS key identifiers and derive display labels.
 * Key ids are identifiers, not secrets, but full ARNs reveal the account and
 * region, so status screens and logs show only an alias or the last 6 characters.
 * Used by config-check, setup, the key maintenance tool and the status route.
 */
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MRK = "mrk-[0-9a-f]{32}";
const ALIAS = "alias/(?!aws/)[A-Za-z0-9/_-]{1,250}";
const ARN = "arn:aws(?:-[a-z]+)*:kms:[a-z]{2}(?:-[a-z]+)+-\\d:\\d{12}:";
const patterns = [
  ["key-arn", new RegExp("^" + ARN + "key/(?:" + UUID + "|" + MRK + ")$")],
  ["alias-arn", new RegExp("^" + ARN + ALIAS + "$")],
  ["key-id", new RegExp("^(?:" + UUID + "|" + MRK + ")$")],
  ["alias", new RegExp("^" + ALIAS + "$")],
];

/** Returns {ok:true, type} or {ok:false, reason}. Never echoes the value. */
export function validateKeyId(value) {
  if (typeof value !== "string" || !value || value.length > 2048 || value !== value.trim())
    return { ok: false, reason: "Key id must be a key ARN, alias ARN, key id or alias/name." };
  for (const [type, pattern] of patterns) if (pattern.test(value)) return { ok: true, type };
  return { ok: false, reason: "Key id must be a key ARN, alias ARN, key id or alias/name." };
}
export const isKeyId = (value) => validateKeyId(value).ok;

/** Alias names are shown as is; key ids and key ARNs show only the last 6 characters. */
export function keyLabel(value) {
  if (!isKeyId(value)) return null;
  const alias = value.match(/(?:^|:)(alias\/[A-Za-z0-9/_-]+)$/);
  if (alias) return alias[1].slice(0, 64);
  return "..." + value.slice(-6);
}

/** Bare key id portion of a key ARN or key id, or null for aliases. */
export function keyIdPart(value) {
  const match = isKeyId(value) && value.match(new RegExp("(" + UUID + "|" + MRK + ")$"));
  return match ? match[1] : null;
}

/**
 * True when an S3 HeadObject SSEKMSKeyId (always a key ARN) names the configured key.
 * Aliases cannot be compared without a KMS lookup, so they never match.
 */
export function sameKey(reported, configured) {
  if (typeof reported !== "string" || !reported) return false;
  if (reported === configured) return true;
  const a = keyIdPart(reported), b = keyIdPart(configured);
  return !!a && a === b;
}
