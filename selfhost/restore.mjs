/** Restore a local CSK1 archive into an empty workspace under the destination tenant. */
import { recordTerms } from "./search.mjs";
import { envelopeLimit } from "./archive.mjs";
import { prepareRestore } from "./uplift/importer/prepare.mjs";
import { seal, log, index } from "./crypto.mjs";
import { pathToFileURL } from "node:url";

async function input(stdin) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stdin) {
    size += chunk.length;
    if (size > envelopeLimit + 8192) throw Error("Archive limit");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
async function restore(args, env, stdin, write) {
  if (args.length > 1 || (args[0] && args[0] !== "--validate-only"))
    throw Error("Invalid arguments");
  if (
    env.DATABASE_URL ||
    env.EVIDENCE_BUCKET ||
    env.KMS_KEY_ID ||
    (env.PUBLIC_ORIGIN && !/^http:\/\/127\.0\.0\.1:\d+$/.test(env.PUBLIC_ORIGIN))
  )
    throw Error("Local only");
  const { passphrase, bundle } = await input(stdin);
  const plan = prepareRestore(passphrase, bundle);
  const {report} = plan;
  write(JSON.stringify(report));
  if (!report.ready) throw Error("Restore validation failed");
  if (report.manifestVerified) write("Attachment manifest verified");
  if (args.includes("--validate-only")) return false;
  await applyRestore(plan, await import("./db.mjs"), await import("./storage.mjs"));
}

const reported = ["Unsupported archive version","Archive limit","Destination has records","Destination object conflict",
  "Object verification failed","Restore validation failed"];
/** Command entry point with injected streams so local validation is testable in process. Returns the exit status. */
export async function main({args = process.argv.slice(2), env = process.env, stdin = process.stdin,
  write = line => console.log(line), warn = line => console.error(line)} = {}) {
  try {
    const result = await restore(args, env, stdin, write);
    write(result === false ? "Archive validation complete" : "Restored local archive");
    return 0;
  } catch (error) {
    if (reported.includes(error.message)) warn(error.message);
    log("failed");
    return 1;
  }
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
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then(status => process.exit(status));
