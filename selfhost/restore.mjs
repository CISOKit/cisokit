/** Restore a local CSK1 archive into an empty workspace under the destination tenant. */
import { recordTerms } from "./search.mjs";
import { initialize, tx, tenant, contact } from "./db.mjs";
import { kinds, unpack, restoreRecord } from "./archive.mjs";
import { seal, log, index } from "./crypto.mjs";
import { upload } from "./storage.mjs";
import { readFileSync } from "node:fs";
async function restore() {
  if (
    process.env.DATABASE_URL ||
    process.env.EVIDENCE_BUCKET ||
    process.env.KMS_KEY_ID ||
    (process.env.PUBLIC_ORIGIN && !/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.PUBLIC_ORIGIN))
  )
    throw Error("Local only");
  const { passphrase, bundle } = JSON.parse(readFileSync(0, "utf8"));
  const { records, files, manifestVerified } = unpack(passphrase, bundle);
  if (manifestVerified) console.log("Attachment manifest verified");
  const ring = await initialize();
  const { key, version } = ring;
  await tx(async (c) => {
    await c.query("LOCK TABLE records IN EXCLUSIVE MODE");
    if ((await c.query("SELECT 1 FROM records WHERE kind <> 'snapshot' LIMIT 1")).rowCount)
      throw Error("Destination has records");
    for (const [id, data] of Object.entries(files)) {
      if (!/^[0-9a-f-]{36}$/.test(id)) throw Error("Invalid file");
      await upload(ring, id, Buffer.from(data, "base64"));
    }
    for (const kind of kinds)
      for (const row of records[kind] ?? []) {
        const { id, updated, ...saved } = row;
        const data = restoreRecord(kind, saved);
        const box = seal(key, [tenant, kind, id, version], JSON.stringify(data));
        await c.query(
          "INSERT INTO records(tenant,kind,id,version,ciphertext,updated,lookup,search_terms) VALUES($1,$2,$3,$7,$4,$5,$6,$8)",
          [
            tenant,
            kind,
            id,
            box,
            updated,
            contact(kind, data) ? index(key, contact(kind, data)) : null,
            version,
            recordTerms(key, kind, data),
          ],
        );
      }
  });
}
restore()
  .then(() => {
    console.log("Restored local archive");
    process.exit(0);
  })
  .catch(() => {
    log("failed");
    process.exit(1);
  });
