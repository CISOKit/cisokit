/**
 * Move workspace records and attachments across instances in a CSK1 archive.
 * The export passphrase protects the payload independently of the source key ring.
 * Unpacking checks attachment references and any supplied manifest hashes.
 */
import { COMPLIANCE_DISCLAIMER } from "./model.mjs";
import { createHash, randomBytes, scryptSync } from "node:crypto";
import { seal, open } from "./crypto.mjs";
import { sections } from "./model.mjs";
import { assuranceKindList } from "./uplift/assurance/kinds.mjs";
import { MAX_FILE_BYTES, MAX_ENCODED } from "./attachment.mjs";
import { ledgerKinds, supported } from "./uplift/portability/collections.mjs";

export const archiveLimit = 64 * 1024 * 1024;
export const envelopeLimit = 120 * 1024 * 1024;
export const schemaVersion = 2;
const dictionary = value => value && typeof value === "object" && !Array.isArray(value);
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
  // Assurance records: AI settings, verdicts, policy monitoring runs and suggestions, key rotations, owner guides.
  ...assuranceKindList,
];
// The Cloud exporter already appends this collection to its own inventory.
export const localKinds = [...kinds, "executive-observations", "evidence-reviews", ...ledgerKinds];

// An archive passphrase authenticates the bundle, not the identity of a reviewer.
// Keep the original sign-off in the source archive and audit events only.
export function restoreRecord(kind, data) {
  if (ledgerKinds.includes(kind)) {
    const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
    const hashes = row => [row.applied,row.sourceHash].every(value=>typeof value==="string" && /^[a-f0-9]{64}$/.test(value));
    if (kind==="cloud-import") {
      if (!uuid(data.summary?.organization) || !Array.isArray(data.entries) || !data.entries.length ||
          data.entries.length>10000 || data.entries.length!==data.summary.create ||
          data.entries.some(row=>!supported.includes(row.kind) || !uuid(row.id) || !hashes(row) ||
            (row.object!==undefined && !uuid(row.object)))) throw Error("Invalid import receipt");
    } else if (kind==="cloud-undo") {
      if (!Number.isSafeInteger(data.count) || data.count<1) throw Error("Invalid undo receipt");
    } else if (!uuid(data.run) || !uuid(data.organization) || !hashes(data)) throw Error("Invalid import mapping");
  }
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
  if (typeof data !== "string" || !data || data.length > MAX_ENCODED) throw Error("Invalid archive");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > MAX_FILE_BYTES || bytes.toString("base64") !== data) throw Error("Invalid archive");
  return createHash("sha256").update(bytes).digest("hex");
}

// Audit requests may be the last remaining reference to an old sealed object.
// Keep their pins alongside the vault and mapping history during migration.
function attachment(row) {
  return row?.objectId ? [row.objectId,row.evidenceDigest] : [row?.object,row?.digest];
}

function checkedManifest({ records, files, manifest }) {
  if (!dictionary(records) || !dictionary(files) || (manifest !== undefined && !dictionary(manifest)))
    throw Error("Invalid archive");
  const ids = new Map(), hashes = Object.create(null);
  let size = 0;
  for (const [kind, rows] of Object.entries(records)) {
    if (!Array.isArray(rows)) throw Error("Invalid archive");
    size += Buffer.byteLength(JSON.stringify(rows));
    if (size > archiveLimit) throw Error("Archive limit");
    for (const row of rows) {
      if (!dictionary(row)) throw Error("Invalid archive");
      const source = kind === "history" ? row.previous : row;
      const [id,pin] = attachment(source);
      if (id == null) continue;
      if (typeof id !== "string" || !id || !Object.hasOwn(files,id) || typeof files[id] !== "string" ||
          (pin !== undefined && !/^[a-f0-9]{64}$/.test(pin)) ||
          (source.fileBytes !== undefined && source.form === "file" &&
            source.fileBytes !== Buffer.byteLength(files[id], "base64"))) throw Error("Invalid archive");
      if (pin && ids.get(id) && ids.get(id)!==pin) throw Error("Invalid archive");
      ids.set(id,pin || ids.get(id));
    }
  }
  if (ids.size !== Object.keys(files).length ||
      (manifest !== undefined && (!manifest || Object.keys(manifest).length !== ids.size)))
    throw Error("Invalid archive");
  for (const [id,pin] of ids) {
    size += Buffer.byteLength(files[id], "base64");
    if (size > archiveLimit) throw Error("Archive limit");
    const hash = hashes[id] = digest(files[id]);
    if (pin && pin!==hash) throw Error("Invalid archive");
    if (manifest !== undefined && manifest[id] !== hash) throw Error("Invalid archive");
  }
  return hashes;
}

export function verifyAttachments(payload) {
  checkedManifest(payload);
  return payload.manifest !== undefined;
}

// Versioned notice carried inside every new archive. Importers ignore it when absent,
// so older CSK1 archives still import.
export const archiveNotice = Object.freeze({
  version: 1,
  text: "CISOKit is a readiness and evidence workflow tool. It is not legal advice, an accredited audit or a formal certification. Results depend on your answers, your evidence and the assumptions shown. They may contain errors or omissions and do not show that you comply with any law, standard or contract. Review results and the supporting evidence before relying on them.",
});

export function pack(passphrase, records, files) {
  const manifest = checkedManifest({records, files});
  const salt = randomBytes(16);
  const encrypted = seal(
    derive(passphrase, salt),
    ["cisokit-export", 1],
    JSON.stringify({ schemaVersion, notice: archiveNotice, records, files, manifest }),
  );
  const bundle = "CSK1." + salt.toString("base64") + "." + encrypted;
  if (bundle.length > envelopeLimit) throw Error("Archive limit");
  return bundle;
}
export function unpack(passphrase, bundle) {
  if (typeof bundle !== "string" || bundle.length > envelopeLimit) throw Error("Invalid archive");
  const [version, salt, box, extra] = bundle.trim().split(".", 4);
  if (version !== "CSK1") throw Error("Unsupported archive version");
  if (extra !== undefined || !box || salt.length !== 24 || !salt.endsWith("==") ||
      Buffer.from(salt,"base64").toString("base64") !== salt) throw Error("Invalid archive");
  const payload = JSON.parse(
    open(derive(passphrase, Buffer.from(salt, "base64")), ["cisokit-export", 1], box),
  );
  if (!dictionary(payload)) throw Error("Invalid archive");
  const revision = Object.hasOwn(payload,"schemaVersion") ? payload.schemaVersion : 1;
  if (![1,schemaVersion].includes(revision)) throw Error("Unsupported archive version");
  if (revision === schemaVersion && !payload.manifest) throw Error("Invalid archive");
  return { ...payload, schemaVersion:revision, manifestVerified: verifyAttachments(payload) };
}
export async function exportRecords(db, get, passphrase) {
  const { records, files } = await readCollections(db, get, localKinds, archiveLimit);
  return pack(passphrase, records, files);
}

// Preserve the separate ZIP export budget when the Cloud caller supplies its inventory.
export async function collectArchive(db, get, collections) {
  const result = await readCollections(db, get, collections ?? localKinds, collections ? 32 * 1024 * 1024 : archiveLimit);
  verifyAttachments(result);
  return result;
}

async function readCollections(db, get, collections, limit) {
  const records = {},
    files = Object.create(null);
  let size = 0;
  for (const kind of collections) {
    const rows = await db.list(kind);
    size += Buffer.byteLength(JSON.stringify(rows));
    if (size > limit) throw Error("Archive limit");
    records[kind] = rows;
    for (const row of rows) {
      const [id] = attachment(kind === "history" ? row.previous : row);
      if (id && !files[id]) {
        const data = await get(id);
        size += data.length;
        if (size > limit || data.length > MAX_FILE_BYTES) throw Error("Archive limit");
        files[id] = data.toString("base64");
      }
    }
  }
  return { records, files };
}

export const exportDisclaimer = COMPLIANCE_DISCLAIMER;
