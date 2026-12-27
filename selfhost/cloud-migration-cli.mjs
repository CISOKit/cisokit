import { initialize, repository } from './db.mjs';
import { download } from './storage.mjs';
import { migrationDownload } from './cloud-migration.mjs';
import { once } from 'node:events';
console.info = (...args) => console.error(...args);
try {
  // Keep the no-argument ZIP stream for the existing compose wrapper.
  const encrypted = process.argv[2] === "--encrypted-stdin";
  if (process.argv.length !== (encrypted ? 3 : 2)) throw Error("Invalid arguments");
  if (process.stdout.isTTY) throw Error("Redirect the migration archive");
  let options = {mode:"zip", confirmUnencrypted:true};
  if (encrypted) {
    if (process.stdin.isTTY) throw Error("Use a protected input stream");
    process.stdin.setEncoding("utf8");
    let phrase = "";
    for await (const chunk of process.stdin) {
      phrase += chunk;
      if (phrase.length > 514) throw Error("Input too long");
    }
    options = {mode:"encrypted", passphrase:phrase.replace(/\r?\n$/, "")};
  } else console.error("Warning: this ZIP contains unencrypted workspace data and evidence. Use --encrypted-stdin with a protected passphrase stream for an encrypted archive.");
  const ring = await initialize();
  const db = repository(ring);
  const result = await migrationDownload(db, id => download(ring, id), options);
  await db.put("events", { title: "export-cloud instance", action: "export-cloud", kind: "instance", record: "00000000-0000-4000-8000-000000000001", actor: "System", actorRole: "system", outcome: "success" });
  const finished = once(process.stdout, "finish");
  process.stdout.end(result.bytes);
  await finished;
  console.error("Migration SHA-256", result.sha256, "ZIP SHA-256", result.zipSha256, JSON.stringify(result.totals));
  process.exit(0);
} catch { console.error('Migration export failed'); process.exit(1); }
