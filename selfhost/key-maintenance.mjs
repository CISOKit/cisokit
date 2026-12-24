import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { log, wrapper } from "./crypto.mjs";
import { tx, tenant, wrappingKey } from "./db.mjs";
import { requireRestrictedRole } from "./database-role.mjs";
import { reencryptAllPending, rewrap, shredOrder } from "./keyring.mjs";
import { objectIds, reseal, remove } from "./storage.mjs";

// Offline operator tool. Input is JSON on stdin so nothing sensitive appears in arguments or logs:
//   {"action":"rotate","confirm":"<tenant id>","version":<current version>}
//   {"action":"rewrap","confirm":"<tenant id>","version":<current version>,"nextKey":"<64 hex>"}
//   {"action":"rewrap","confirm":"<tenant id>","version":<current version>,"nextKmsKeyId":"<key arn>"}
//   {"action":"shred","confirm":"<tenant id>","version":<current version>}
// Output is counts only.
async function maintain() {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const { action, confirm, version } = input;
  if (confirm !== tenant || !["rotate", "resume", "rewrap", "shred"].includes(action)) throw Error("Confirmation mismatch");
  let ring;
  const counts = await tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(728161)");
    await requireRestrictedRole(c);
    await c.query("LOCK TABLE tenant_keys,records,transient IN ACCESS EXCLUSIVE MODE");
    const { rows } = await c.query(
      "SELECT version,wrapped FROM tenant_keys WHERE tenant=$1 ORDER BY version DESC",
      [tenant],
    );
    if (!rows.length || version !== rows[0].version) throw Error("Version mismatch");
    // Every key change ends sessions and sign-in flows, which are sealed with the current key.
    if (action !== "shred") await c.query("DELETE FROM transient WHERE tenant=$1", [tenant]);
    if (action === "shred") {
      const result = {};
      const statements = {
        transient: "DELETE FROM transient WHERE tenant=$1",
        records: "DELETE FROM records WHERE tenant=$1",
        tenant_keys: "DELETE FROM tenant_keys WHERE tenant=$1",
      };
      for (const table of shredOrder) {
        const deleted = await c.query(statements[table], [tenant]);
        result[table] = deleted.rowCount;
      }
      return result;
    }
    if (action === "rewrap") {
      const local = input.nextKey ? Buffer.from(String(input.nextKey), "hex") : null;
      if (!input.nextKmsKeyId && local?.length !== 32) throw Error("Next wrapping key required");
      const wrapped = await rewrap(rows, wrappingKey, (v) =>
        wrapper(tenant, v, input.nextKmsKeyId ? null : local, input.nextKmsKeyId),
      );
      for (const w of wrapped)
        await c.query("UPDATE tenant_keys SET wrapped=$1 WHERE tenant=$2 AND version=$3", [
          w.wrapped,
          tenant,
          w.version,
        ]);
      return { keyRows: wrapped.length };
    }
    const keys = new Map();
    for (const r of rows) keys.set(r.version, await wrappingKey(r.version).unwrap(r.wrapped));
    if (action === "resume") {
      ring = {keys, key:keys.get(version), version};
      return {records:0,version};
    }
    const nextKey = randomBytes(32),
      nextVersion = version + 1;
    await c.query("INSERT INTO tenant_keys(tenant,version,wrapped) VALUES ($1,$2,$3)", [
      tenant,
      nextVersion,
      await wrappingKey(nextVersion).wrap(nextKey),
    ]);
    const records = await reencryptAllPending(c,{tenant,keys,nextVersion,nextKey});
    keys.set(nextVersion, nextKey);
    ring = { keys, key: nextKey, version: nextVersion };
    return { records, version: nextVersion };
  });
  // Objects move after the database commit. Older key rows remain, so a partial run stays readable
  // and can be repeated.
  if (action === "rotate" || action === "resume") {
    let objects = 0;
    for (const id of await objectIds()) {
      await reseal(ring, id);
      objects++;
    }
    counts.objects = objects;
  }
  if (action === "shred") {
    let objects = 0;
    try {
      for (const id of await objectIds()) {
        await remove(id);
        objects++;
      }
    } catch {
      counts.objectsNote = "Object deletion not permitted for this role; objects are unreadable without the key rows";
    }
    counts.objects = objects;
  }
  log(action === "shred" ? "shred" : "rotation", console.info, { action, ...counts });
  process.stdout.write(JSON.stringify({ action, ...counts }) + "\n");
}
maintain()
  .then(() => process.exit(0))
  .catch(() => {
    log("failed");
    process.exit(1);
  });
