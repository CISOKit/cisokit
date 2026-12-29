/**
 * Seal evidence before it crosses the S3 boundary and authenticate it on read.
 * The stored version selects the key. GCM authenticates that version alongside
 * the tenant and requested object ID, so moving a box to another ID fails.
 */
import {
  S3Client,
  CreateBucketCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { randomBytes } from "node:crypto";
import { MAX_FILE_BYTES } from "./attachment.mjs";
import { inspectBucket } from "./bucket-checks.mjs";
import { secret, tenant } from "./db.mjs";
import { seal, open } from "./crypto.mjs";
import { assertKeyUsable, lockEvidenceKey, KeyLocked } from "./keyring.mjs";
const Bucket = process.env.EVIDENCE_BUCKET || "cisokit";
const local = !process.env.EVIDENCE_BUCKET;
const client = new S3Client(
  local
    ? {
        endpoint: "http://store:8333",
        forcePathStyle: true,
        region: "us-east-1",
        credentials: { accessKeyId: "cisokit", secretAccessKey: secret("storage") },
      }
    : {},
);
export const CANARY = "00000000-0000-4000-8000-0000000000c1";
export async function check() {
  if (!local && !process.env.EVIDENCE_KMS_KEY_ID) throw Error("EVIDENCE_KMS_KEY_ID is required for S3 evidence storage");
  try {
    await client.send(new HeadBucketCommand({ Bucket }));
  } catch (e) {
    if (!local || e.$metadata?.httpStatusCode !== 404) throw e;
    await client.send(new CreateBucketCommand({ Bucket }));
  }
}
export async function inspect() {
  await check();
  return local ? null : inspectBucket(client, Bucket, process.env.EVIDENCE_KMS_KEY_ID);
}
// Objects are stored as "<key version>.<sealed box>" so a rotated ring can still open older objects.
export async function upload({ key, version }, id, data) {
  assertKeyUsable("evidence");
  if (!data.length || data.length > MAX_FILE_BYTES) throw Error("Invalid object size");
  await client.send(
    new PutObjectCommand({
      Bucket,
      Key: tenant + "/" + id,
      ...(process.env.EVIDENCE_KMS_KEY_ID ? { ServerSideEncryption: "aws:kms", SSEKMSKeyId: process.env.EVIDENCE_KMS_KEY_ID } : {}),
      Body: version + "." + seal(key, [tenant, "objects", id, version], data),
    }),
  );
}
// S3 errors that mean the evidence SSE key is revoked, disabled or not usable by this role.
export const evidenceKeyFailure = (e) => {
  const name = String(e?.name || e?.Code || "");
  return name === "AccessDenied" || name === "AccessDeniedException" || /^KMS\./.test(name) ||
    /^(KMSDisabledException|KMSInvalidStateException|KMSNotFoundException|KMSAccessDeniedException)$/.test(name);
};
export async function download({ keys }, id) {
  assertKeyUsable("evidence");
  let result;
  try { result = await client.send(new GetObjectCommand({ Bucket, Key: tenant + "/" + id })); }
  catch (e) {
    // Fail closed for every later file read in this process. Records stay readable.
    if (!local && evidenceKeyFailure(e)) { lockEvidenceKey("evidence-key-unavailable"); throw new KeyLocked("evidence"); }
    throw e;
  }
  const body = await result.Body.transformToString();
  const [version, box] = body.includes(".") ? body.split(".") : [1, body];
  const key = keys.get(Number(version));
  if (!key) throw Error("Key version unavailable");
  return open(key, [tenant, "objects", id, Number(version)], box);
}
// Round-trips a random canary so the worker proves the store, the data key and AEAD binding all work.
export async function canary(ring) {
  const value = randomBytes(16).toString("hex");
  await upload(ring, CANARY, Buffer.from(value));
  return (await download(ring, CANARY)).toString() === value;
}
export async function objectIds() {
  const ids = [];
  let ContinuationToken;
  do {
    const page = await client.send(
      new ListObjectsV2Command({ Bucket, Prefix: tenant + "/", ContinuationToken }),
    );
    for (const item of page.Contents ?? []) ids.push(item.Key.slice(tenant.length + 1));
    ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (ContinuationToken);
  return ids;
}
export async function remove(id) {
  await client.send(new DeleteObjectCommand({ Bucket, Key: tenant + "/" + id }));
}
// Re-seals one object under the newest key version. Older key rows stay until every object moved.
export async function reseal(ring, id) {
  await upload(ring, id, await download(ring, id));
}
// Key version prefix of a stored object without opening it, so resumable reseal can skip moved objects.
export async function objectVersion(id) {
  const result = await client.send(new GetObjectCommand({ Bucket, Key: tenant + "/" + id }));
  const body = await result.Body.transformToString();
  return body.includes(".") ? Number(body.slice(0, body.indexOf("."))) : 1;
}
// Evidence SSE key helpers for the offline evidence-rekey action. The sealed body is copied
// as is; only the S3 server side encryption key changes. Returns the reported key ARN only.
export async function headObjectKey(id) {
  const head = await client.send(new HeadObjectCommand({ Bucket, Key: tenant + "/" + id }));
  return { sse: head.ServerSideEncryption || null, keyId: head.SSEKMSKeyId || null };
}
export async function rawObject(id) {
  const result = await client.send(new GetObjectCommand({ Bucket, Key: tenant + "/" + id }));
  return result.Body.transformToString();
}
export async function removeRawObject(id) {
  if (local) throw Error("Evidence SSE key requires S3 evidence storage");
  await client.send(new DeleteObjectCommand({ Bucket, Key: tenant + "/" + id }));
}
export async function putRawObject(id, body, keyId) {
  if (local || !keyId) throw Error("Evidence SSE key requires S3 evidence storage");
  await client.send(new PutObjectCommand({ Bucket, Key: tenant + "/" + id, ServerSideEncryption: "aws:kms", SSEKMSKeyId: keyId, Body: body }));
}
