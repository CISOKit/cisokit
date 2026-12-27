import express from "express";
import { createHash } from "node:crypto";
import { can } from "../../policy.mjs";
import { MAX_FILE_BYTES, MAX_ENCODED, attachmentProblem, supportedContent } from "../../attachment.mjs";

const metadataLimit = 512 * 1024;
const binary = express.raw({type:"application/octet-stream", inflate:false, limit:MAX_FILE_BYTES + metadataLimit});
const legacy = express.json({limit:MAX_ENCODED + metadataLimit});
export const vaultPost = req => req.method === "POST" &&
  /^\/api\/(data\/evidence-vault|evidence\/[^/]+\/version)\/?$/.test(req.path);

// Parse large bodies only after the session and role have been checked.
// A bounded JSON line precedes the original bytes, avoiding base64 expansion.
export function receiveEvidence(req, res, next) {
  if (!can(req.user.role, "write", "evidence-vault")) return res.sendStatus(403);
  if (!req.is("application/octet-stream")) return legacy(req,res,error => {
    if (error) return next(error);
    if (!req.body) return res.sendStatus(400);
    next();
  });
  binary(req,res,error => {
    if (error) return next(error);
    const raw = req.body;
    if (!Buffer.isBuffer(raw)) return res.sendStatus(400);
    const end = raw.indexOf(10);
    if (end < 1 || end >= metadataLimit) return res.sendStatus(400);
    try {
      const meta = JSON.parse(raw.toString("utf8",0,end));
      const file = raw.subarray(end+1);
      if (file.length > MAX_FILE_BYTES) return res.sendStatus(413);
      if (!meta?.filename || meta.size !== file.length || typeof meta.sha256 !== "string")
        return res.sendStatus(400);
      req.body = {...meta,file};
    } catch { return res.sendStatus(400); }
    next();
  });
}

export function attachment(body) {
  let bytes = body.file;
  if (!Buffer.isBuffer(bytes)) {
    if (typeof bytes !== "string" || bytes.length > MAX_ENCODED) return null;
    bytes = Buffer.from(bytes, "base64");
    if (bytes.toString("base64") !== body.file) return null;
  }
  const name = body.filename === undefined ? body.title ?? "attachment" : body.filename;
  if (attachmentProblem(name, bytes.length, body.mimeType) ||
      !supportedContent(bytes, body.filename, body.mimeType) ||
      (body.size !== undefined && body.size !== bytes.length)) return null;
  const hash = createHash("sha256").update(bytes).digest("hex");
  if ([body.sha256,body.digest].some(pin => pin !== undefined && pin !== hash)) return null;
  return bytes;
}

// Legacy rows can carry the original base64 payload. Keep it out of lists
// and upgrade it to a sealed object on the next edit.
export function vaultMetadata({file, ...row}) {
  return {...row, inline:!row.object && typeof file === "string" && !!file};
}

export function sendEvidence(res, bytes, row, preview) {
  if (!bytes || (row.digest && createHash("sha256").update(bytes).digest("hex") !== row.digest))
    return res.sendStatus(409);
  res.set("X-Content-Type-Options","nosniff");
  if (preview) {
    const prefix = bytes.subarray(0,12).toString("hex");
    const mime = prefix.startsWith("89504e470d0a1a0a") ? "image/png"
      : prefix.startsWith("ffd8ff") ? "image/jpeg"
      : /^474946383[79]61/.test(prefix) ? "image/gif"
      : /^52494646.{8}57454250/.test(prefix) ? "image/webp" : null;
    if (!mime) return res.sendStatus(415);
    return res.type(mime).send(bytes);
  }
  const name = row.filename && !attachmentProblem(row.filename,bytes.length) ? row.filename : "evidence.bin";
  return res.attachment(name).type("application/octet-stream").send(bytes);
}
