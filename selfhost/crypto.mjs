/**
 * Seal application data and wrap tenant keys locally or with AWS KMS.
 * Opening a sealed box requires the same JSON context bytes, including field order.
 * Key wrapping binds the tenant, version and purpose to the wrapped key.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, hkdfSync } from "node:crypto";
import {
  KMSClient,
  EncryptCommand,
  DecryptCommand,
  GetKeyRotationStatusCommand,
} from "@aws-sdk/client-kms";

export function seal(key, context, data) {
  // The base64 box has no length fields. Readers expect a 12-byte IV and a trailing 16-byte tag.
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  c.setAAD(Buffer.from(JSON.stringify(context)));
  return Buffer.concat([iv, c.update(data), c.final(), c.getAuthTag()]).toString("base64");
}
export function open(key, context, box) {
  const b = Buffer.from(box, "base64");
  if (b.length < 28 || b.toString("base64") !== box) throw Error("Invalid sealed value");
  const c = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12), { authTagLength: 16 });
  c.setAAD(Buffer.from(JSON.stringify(context)));
  c.setAuthTag(b.subarray(-16));
  return Buffer.concat([c.update(b.subarray(12, -16)), c.final()]);
}
export function index(key, value) {
  const derived = hkdfSync("sha256", key, "", "directory-index", 32);
  return createHmac("sha256", derived).update(value.trim().toLowerCase()).digest("hex");
}
export function wrapper(tenant, version, local, keyId, kms = new KMSClient({})) {
  const ctx = { tenant, version: String(version), purpose: "cisokit-data" };
  if (keyId) {
    const options = { KeyId: keyId, EncryptionContext: ctx };
    return {
      wrap: async (Plaintext) =>
        Buffer.from((await kms.send(new EncryptCommand({ ...options, Plaintext }))).CiphertextBlob),
      unwrap: async (CiphertextBlob) =>
        Buffer.from((await kms.send(new DecryptCommand({ ...options, CiphertextBlob }))).Plaintext),
    };
  }
  if (local?.length !== 32) throw Error("Key unavailable");
  return {
    wrap: (data) => Buffer.from(seal(local, ctx, data)),
    unwrap: (box) => open(local, ctx, box.toString()),
  };
}
export async function rotationEnabled(KeyId, kms = new KMSClient({})) {
  return !!(await kms.send(new GetKeyRotationStatusCommand({ KeyId }))).KeyRotationEnabled;
}

// Logging accepts a fixed event name plus optional fields. Field names on the deny list and values that
// look like credentials, personal data or key material are replaced before anything is written.
export const events = [
  "ready",
  "collection",
  "rejected",
  "failed",
  "write",
  "login",
  "denied",
  "export",
  "export-cloud",
  "invite",
  "rotation",
  "shred",
];
const deniedKey =
  /pass(word|phrase)?|secret|token|key|cookie|authori[sz]ation|session|^sid$|dek|kek|credential|evidence|e-?mail|saml|assertion|(?:auth|authorization|recovery|backup)[_-]?code|^code$|verifier|nonce|^state$|client[_-]?assertion|id[_-]?token|redirect[_-]?uri|callback[_-]?url|tenant|^sub$|scim|blind.?index|^claims$|signature|relaystate|refresh|assertion|connection.?string|database.?url|private.?pem|body|header|ciphertext|plaintext|file|name|address|phone|contact|query|description|notes/i;
const secretValue = (s) =>
  /(?:^|\s)[A-Za-z0-9+/=_.-]{24,}(?:$|\s)/.test(s) ||
  /@|<\/?(?:\w+:)?(?:saml\w*|Assertion)\b|[A-Za-z0-9+/=_-]{64,}/i.test(s) ||
  /-----BEGIN/.test(s) ||
  /\b(bearer|basic)\s|\b(password|secret|token|signature|code|session|sig)\s*[=:]|[?&][^\s=]+=|:\/\/[^/\s]+:[^/\s]+@/i.test(s) ||
  /^eyJ/.test(s);
export function redact(value, depth = 0) {
  if (depth > 4) return "[nested]";
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Error) return "[redacted]";
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 40)
        .map(([k, v]) => [secretValue(k) ? "[redacted field]" : k, deniedKey.test(k) || secretValue(k) ? "[redacted]" : redact(v, depth + 1)]),
    );
  if (typeof value === "string")
    return value.length > 200 ? "[long text]" : secretValue(value) ? "[redacted]" : value;
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  return "[unsupported]";
}
export function log(event, write = console.info, fields) {
  write(
    JSON.stringify({
      event: events.includes(event) ? event : "unknown",
      at: new Date().toISOString(),
      ...(fields && typeof fields === "object" ? { fields: redact(fields) } : {}),
    }),
  );
}
