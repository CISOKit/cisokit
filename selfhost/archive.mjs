/**
 * Move workspace records and attachments across instances in a CSK1 archive.
 * The export passphrase protects the payload independently of the source key ring.
 * Unpacking checks attachment references and any supplied manifest hashes.
 */
import { COMPLIANCE_DISCLAIMER } from "./model.mjs";
import { createHash, randomBytes, scryptSync } from "node:crypto";
import { seal, open } from "./crypto.mjs";
import { sections } from "./model.mjs";
// Invites are left out on purpose: their links only work on the instance that issued them.
export const kinds = [
  "company",
  "setup",
  ...Object.keys(sections),
  "history",
  "exceptions",
  "trust-rules",
  "evidence-versions",
  "observations",
  "acknowledgements",
  "control-tests",
  "audit-samples",
  "collection-playbooks",
  "questionnaire-runs",
  // Loaded framework packs and their requirement links to shared controls.
  "frameworks",
  "framework-requirements",
  "events",
];

// An archive passphrase authenticates the bundle, not the identity of a reviewer.
// Keep the original sign-off in the source archive and audit events only.
export function restoreRecord(kind, data) {
  if (kind !== "questionnaire-runs") return data;
  if (!Array.isArray(data.rows) || !data.rows.length || data.rows.length > 5000 ||
      !Number.isSafeInteger(data.revision) || data.revision < 1 || data.revision >= Number.MAX_SAFE_INTEGER)
    throw Error("Invalid questionnaire run");
  const rows = data.rows.map(({reviewer, approvedAt, ...row}) => {
    if (typeof row.reply !== "string" || !row.reply.trim() || row.reply.length > 16000 ||
        ![row.code,row.domain,row.question].every(s => typeof s === "string" && s.length <= 4097) ||
        ![row.controls,row.policies,row.evidence].every(refs => Array.isArray(refs) && refs.length <= 2 &&
          refs.every(r => typeof r.id === "string" && typeof r.title === "string")))
      throw Error("Invalid questionnaire row");
    return {...row, state:"Drafted"};
  });
  return {...data, rows, revision:data.revision + 1};
}

function derive(passphrase, salt) {
  if (typeof passphrase !== "string" || passphrase.length < 24 || passphrase.length > 512)
    throw Error("Invalid passphrase");
  return scryptSync(passphrase, salt, 32, { N: 65536, maxmem: 128 * 1024 * 1024 });
}
function digest(data) {
  const bytes = Buffer.from(data, "base64");
  if (bytes.toString("base64") !== data) throw Error("Invalid archive");
  return createHash("sha256").update(bytes).digest("hex");
}

// Audit requests may be the last remaining reference to an old sealed object.
// Keep their pins alongside the vault and mapping history during migration.
function attachment(row) {
  return row?.objectId ? [row.objectId,row.evidenceDigest] : [row?.object,row?.digest];
}

export function verifyAttachments({ records, files, manifest }) {
  const ids = new Map();
  for (const [kind, rows] of Object.entries(records)) {
    for (const row of rows) {
      const [id,pin] = attachment(kind === "history" ? row.previous : row);
      if (!id) continue;
      if (pin && ids.get(id) && ids.get(id)!==pin) throw Error("Invalid archive");
      ids.set(id,pin || ids.get(id));
    }
  }
  if (ids.size !== Object.keys(files).length ||
      (manifest !== undefined && (!manifest || Object.keys(manifest).length !== ids.size)))
    throw Error("Invalid archive");
  for (const [id,pin] of ids) {
    if (!Object.hasOwn(files, id)) throw Error("Invalid archive");
    const hash = digest(files[id]);
    if (pin && pin!==hash) throw Error("Invalid archive");
    if (manifest !== undefined && manifest[id] !== hash) throw Error("Invalid archive");
  }
  return manifest !== undefined;
}

// Versioned notice carried inside every new archive. Importers ignore it when absent,
// so older CSK1 archives still import.
export const archiveNotice = Object.freeze({
  version: 1,
  text: "CISOKit is a readiness and evidence workflow tool. It is not legal advice, an accredited audit or a formal certification. Results depend on your answers, your evidence and the assumptions shown. They may contain errors or omissions and do not show that you comply with any law, standard or contract. Review results and the supporting evidence before relying on them.",
});

export function pack(passphrase, records, files) {
  const manifest = Object.fromEntries(Object.entries(files).map(([id, data]) => [id, digest(data)]));
  const salt = randomBytes(16);
  const encrypted = seal(
    derive(passphrase, salt),
    ["cisokit-export", 1],
    JSON.stringify({ notice: archiveNotice, records, files, manifest }),
  );
  return "CSK1." + salt.toString("base64") + "." + encrypted;
}
export function unpack(passphrase, bundle) {
  const [version, salt, box, ...extra] = bundle.trim().split(".");
  if (version !== "CSK1" || extra.length || salt.length !== 24) throw Error("Invalid archive");
  const payload = JSON.parse(
    open(derive(passphrase, Buffer.from(salt, "base64")), ["cisokit-export", 1], box),
  );
  return { ...payload, manifestVerified: verifyAttachments(payload) };
}
export async function exportRecords(db, get, passphrase) {
  const { records, files } = await collectArchive(db, get);
  return pack(passphrase, records, files);
}

export async function collectArchive(db, get, collections = kinds) {
  const records = {},
    files = Object.create(null);
  let size = 0;
  for (const kind of collections) {
    const rows = await db.list(kind);
    size += Buffer.byteLength(JSON.stringify(rows));
    if (size > 32 * 1024 * 1024) throw Error("Archive limit");
    records[kind] = rows;
    for (const row of rows) {
      const [id] = attachment(kind === "history" ? row.previous : row);
      if (id && !files[id]) {
        const data = await get(id);
        size += data.length;
        if (size > 32 * 1024 * 1024) throw Error("Archive limit");
        files[id] = data.toString("base64");
      }
    }
  }
  verifyAttachments({records,files});
  return { records, files };
}

export const exportDisclaimer = COMPLIANCE_DISCLAIMER;
