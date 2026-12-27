/**
 * Seal evidence before it crosses the S3 boundary and authenticate it on read.
 * The stored version selects the key. GCM authenticates that version alongside
 * the tenant and requested object ID, so moving a box to another ID fails.
 */
import {
  S3Client,
  CreateBucketCommand,
  HeadBucketCommand,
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
export async function download({ keys }, id) {
  const result = await client.send(new GetObjectCommand({ Bucket, Key: tenant + "/" + id }));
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
