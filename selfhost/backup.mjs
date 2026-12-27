import { readFileSync } from "node:fs";
import { initialize, repository } from "./db.mjs";
import { download } from "./storage.mjs";
import { exportRecords } from "./archive.mjs";
try {
  const { passphrase } = JSON.parse(readFileSync(0, "utf8"));
  const ring = await initialize();
  const bundle = await exportRecords(repository(ring), id => download(ring, id), passphrase);
  // Wait for the pipe to drain before exiting, especially for large archives.
  await new Promise((resolve, reject) => process.stdout.write(bundle, error => error ? reject(error) : resolve()));
  process.exit(0);
} catch { console.error("Backup failed"); process.exit(1); }
