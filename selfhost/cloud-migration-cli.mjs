import { initialize, repository } from './db.mjs';
import { download } from './storage.mjs';
import { cloudMigration } from './cloud-migration.mjs';
console.info = (...args) => console.error(...args);
try {
  const ring = await initialize();
  const db = repository(ring);
  const result = await cloudMigration(db, id => download(ring, id));
  await db.put("events", { title: "export-cloud instance", action: "export-cloud", kind: "instance", record: "00000000-0000-4000-8000-000000000001", actor: "System", actorRole: "system", outcome: "success" });
  process.stdout.write(result.zip, () => process.exit(0));
} catch { console.error('Migration export failed'); process.exit(1); }
