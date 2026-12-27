/** Restore a local CSK1 archive into an empty workspace under the destination tenant. */
import { recordTerms } from "./search.mjs";
import { envelopeLimit } from "./archive.mjs";
import { prepareRestore } from "./uplift/importer/prepare.mjs";
import { seal, log, index } from "./crypto.mjs";
import { pathToFileURL } from "node:url";

async function input() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > envelopeLimit + 8192) throw Error("Archive limit");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
async function restore() {
  if (process.argv.length > 3 || (process.argv[2] && process.argv[2] !== "--validate-only"))
    throw Error("Invalid arguments");
  if (
    process.env.DATABASE_URL ||
    process.env.EVIDENCE_BUCKET ||
    process.env.KMS_KEY_ID ||
    (process.env.PUBLIC_ORIGIN && !/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.PUBLIC_ORIGIN))
  )
    throw Error("Local only");
  const { passphrase, bundle } = await input();
  const plan = prepareRestore(passphrase, bundle);
  const {report} = plan;
  console.log(JSON.stringify(report));
  if (!report.ready) throw Error("Restore validation failed");
  if (report.manifestVerified) console.log("Attachment manifest verified");
  if (process.argv.includes("--validate-only")) return false;
  await applyRestore(plan, await import("./db.mjs"), await import("./storage.mjs"));
}

export async function applyRestore({rows, files, report}, {initialize, tx, tenant, contact}, {objectIds, upload, download, remove}) {
  if (!report.ready) throw Error("Restore validation failed");
  const ring = await initialize();
  const { key, version } = ring;
  await tx(async (c) => {
    await c.query("LOCK TABLE records IN EXCLUSIVE MODE");
    if ((await c.query("SELECT 1 FROM records WHERE kind <> 'snapshot' LIMIT 1")).rowCount)
      throw Error("Destination has records");
    for (const {kind, id, updated, data} of rows) {
      const box = seal(key, [tenant, kind, id, version], JSON.stringify(data));
      const lookup = contact(kind, data);
      await c.query(
        "INSERT INTO records(tenant,kind,id,version,ciphertext,updated,lookup,search_terms) VALUES($1,$2,$3,$7,$4,$5,$6,$8)",
        [tenant, kind, id, box, updated, lookup ? index(key, lookup) : null, version, recordTerms(key, kind, data)],
      );
    }
    if (!report.files) return;
    const existing = new Set(await objectIds());
    if (Object.keys(files).some(id => existing.has(id))) throw Error("Destination object conflict");
    const written = [];
    try {
      for (const [id, encoded] of Object.entries(files)) {
        const bytes = Buffer.from(encoded, "base64");
        await upload(ring, id, bytes);
        written.push(id);
        if (!(await download(ring, id)).equals(bytes)) throw Error("Object verification failed");
      }
    } catch (error) {
      for (const id of written) await remove(id).catch(() => log("failed"));
      throw error;
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) restore()
  .then(result => {
    console.log(result === false ? "Archive validation complete" : "Restored local archive");
    process.exit(0);
  })
  .catch(error => {
    if (["Unsupported archive version","Archive limit","Destination has records","Destination object conflict",
      "Object verification failed","Restore validation failed"].includes(error.message)) console.error(error.message);
    log("failed");
    process.exit(1);
  });
