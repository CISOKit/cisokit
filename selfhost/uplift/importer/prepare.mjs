import { localKinds, restoreRecord, unpack } from "../../archive.mjs";
import { singleton, sections } from "../../model.mjs";
import { attachment } from "../evidence-storage/transport.mjs";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/;

function validTime(value) {
  if (typeof value !== "string" || !timestamp.test(value) || !Number.isFinite(Date.parse(value))) return false;
  const day = value.slice(0,10);
  return new Date(day).toISOString().slice(0,10) === day;
}

function checkFields(kind, data) {
  if (kind === "history") {
    if (!data.previous || typeof data.previous !== "object" || Array.isArray(data.previous)) throw Error();
    kind = data.kind;
    data = data.previous;
  }
  if (kind === "risks" || kind === "policies") {
    // Preserve extension fields and historical choice values without replaying edit defaults.
    for (const field of ["title", ...sections[kind].slice(1)])
      if (data[field] != null && typeof data[field] !== "string") throw Error();
    const entries = kind === "risks" ? data.reviews : data.approvals;
    if (entries != null && (!Array.isArray(entries) || entries.some(entry =>
      !entry || typeof entry !== "object" || Array.isArray(entry) ||
      (entry.at != null && !validTime(entry.at)) ||
      (kind === "policies" && typeof entry.actor !== "string")))) throw Error();
    if (kind === "policies" && data.version != null &&
        (!Number.isSafeInteger(data.version) || data.version < 1)) throw Error();
  }
  if (kind === "evidence-vault") {
    if (data.file != null && (data.object || !attachment(data))) throw Error();
    if ((data.form === "file" || data.form === "attestation") && !data.object && !data.file) throw Error();
  }
  if (kind === "auditor" && data.attachment) {
    const pin = data.attachment;
    if (!data.objectId || pin.object !== data.objectId || pin.digest !== data.evidenceDigest ||
        pin.id !== data.evidenceId || pin.form !== data.form) throw Error();
  }
}

// Only counts and collection names cross the HTTP boundary. The CLI consumes the
// prepared rows so a late invalid row cannot cause an earlier object write.
export function prepareRestore(passphrase, bundle) {
  const { records, files, manifestVerified, schemaVersion } = unpack(passphrase, bundle);
  const unsupported = [], invalid = [], rows = [];
  let fileBytes = 0;
  for (const [id, data] of Object.entries(files)) {
    if (!uuid.test(id) || id === "00000000-0000-4000-8000-0000000000c1") throw Error("Invalid archive");
    fileBytes += Buffer.byteLength(data,"base64");
  }
  for (const [kind, collection] of Object.entries(records)) {
    if (!localKinds.includes(kind)) {
      if (collection.length) unsupported.push({kind:/^[a-zA-Z][a-zA-Z0-9-]{0,63}$/.test(kind) ? kind : "unknown", count:collection.length});
      continue;
    }
    const ids = new Set();
    let count = 0;
    for (const {id, updated, ...saved} of collection) {
      try {
        if (typeof id !== "string" || !uuid.test(id) || ids.has(id) || !validTime(updated) ||
            (["company","setup"].includes(kind) && id !== singleton)) throw Error();
        ids.add(id);
        checkFields(kind, saved);
        rows.push({kind, id, updated, data:restoreRecord(kind, saved)});
      } catch { count++; }
    }
    if (count) invalid.push({kind,count});
  }
  const report = {schemaVersion, manifestVerified, unsupported, invalid, records:rows.length,
    files:Object.keys(files).length, fileBytes, ready:!!rows.length && !unsupported.length && !invalid.length};
  return {report, rows, files};
}
