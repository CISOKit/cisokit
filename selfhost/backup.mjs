import { readFileSync } from "node:fs";
import { initialize, repository } from "./db.mjs";
import { download } from "./storage.mjs";
import { exportRecords } from "./archive.mjs";
try {
  const { passphrase } = JSON.parse(readFileSync(0, "utf8"));
  const ring = await initialize();
  process.stdout.write(await exportRecords(repository(ring), id => download(ring, id), passphrase));
  process.exit(0);
} catch { console.error("Backup failed"); process.exit(1); }
