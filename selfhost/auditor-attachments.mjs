import { createHash, randomUUID } from "node:crypto";
import { versionsFor } from "./audit-period.mjs";

const writers = new Set(["editor", "admin"]);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export async function verifiedBytes(row, read) {
  if (!row.objectId || !row.evidenceDigest) return null;
  const bytes = await read(row.objectId);
  return createHash("sha256").update(bytes).digest("hex") === row.evidenceDigest ? bytes : null;
}

// The request owns its snapshot. A later vault edit must not change the
// reviewer, uploader, control, or bytes associated with this response.
export function responseSource(row, current) {
  const pin = row.attachment;
  if (!pin) return current;
  return pin.id === row.evidenceId && pin.object === row.objectId &&
    pin.digest === row.evidenceDigest && pin.form === row.form ? pin : undefined;
}

export async function selectAttachment(store, row, audit, body, user, read) {
  if (!writers.has(user.role)) return 403;
  if (!audit || audit.closedAt || !audit["Auditor email"] ||
      audit["Auditor email"] !== row["Auditor email"] ||
      !["Open","Returned","Responded"].includes(row.Status) ||
      body.previousAttachment !== (row.attachmentRevision || "")) return 409;
  if (typeof body.evidenceId !== "string" || !uuid.test(body.evidenceId) ||
      typeof body.objectId !== "string" || typeof body.digest !== "string") return 400;
  const file = await store.lockRecord("evidence-vault", body.evidenceId);
  if (!file || file.archivedAt || file.supersededBy || file.practice) return 404;
  const history = await store.list("history");
  const version = versionsFor(file, history).find(v => v.Object === body.objectId && v.Digest === body.digest);
  if (!version || !["file","attestation"].includes(version.Form)) return 409;
  const source = file.object === version.Object ? file : history.find(h =>
    h.kind === "evidence-vault" && h.previous?.id === file.id && h.previous.object === version.Object)?.previous;
  if (!source?.uploadedBy || source.practice || source.internal || source.internalOnly || source.staffOnly) return 409;
  const {id, object, digest, uploadedBy, filename, title, Owner, Control} = source;
  const pin = {id, object, digest, uploadedBy, filename, title, Owner, Control,
    form:version.Form, uploadedAt:version.Uploaded, version:source.version || version.Version};
  const change = {attachment:pin, attachmentRevision:randomUUID(), evidenceId:id,
    objectId:object, evidenceDigest:digest, mode:"files", form:pin.form};
  return await verifiedBytes(change, read) ? change : 409;
}

export async function revokeAttachment(store, id, user, body) {
  if (!writers.has(user.role)) return 403;
  const row = await store.lockRecord("auditor", id);
  if (!row) return 404;
  const audit = await store.lockRecord("audits", row.Audit);
  if (!audit || audit.closedAt || !row.attachment || !["Responded","Returned"].includes(row.Status) ||
      row.attachmentRevision !== body?.previousAttachment) return 409;
  const data = {...row, Status:"Returned", attachmentRevision:randomUUID()};
  for (const key of ["id","updated","attachment","objectId","evidenceId","evidenceDigest",
    "form","mode","acceptedBy","acceptedAt","acceptedDigest"]) delete data[key];
  await store.put("history", {kind:"auditor", previous:row});
  await store.put("auditor", data, id);
  await store.put("events", {kind:"auditor", record:id, action:"revoke", title:"Revoke response attachment",
    actor:user.email || "Operator", digest:row.evidenceDigest});
  return 200;
}
