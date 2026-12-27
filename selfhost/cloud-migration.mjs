/**
 * Build the operator's Cloud migration ZIP from a local workspace.
 * The field guard checks record and roster keys. Free text and decrypted files
 * can still carry secrets, so treat the entire ZIP as confidential.
 */
import { createHash } from 'node:crypto';
import { collectArchive, kinds } from './archive.mjs';
import { reconcile } from './uplift/cloud-export/reconcile.mjs';
import { protectZip, validPhrase } from './uplift/cloud-export/envelope.mjs';
import { writeZip } from './audit-pack.mjs';
import { release } from './model.mjs';
const hash = data => createHash('sha256').update(data).digest('hex');
const json = value => Buffer.from(JSON.stringify(value) + '\n');
// Reject credential fields at any depth, including inside historical records.
export function guardSecrets(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    const k = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (/password|passphrase|secret|token|apikey|privatekey|wrappingkey|datakey|totp|mfa|credential|sessionkey/.test(k)) throw Error('Secret-bearing field in export');
    guardSecrets(child);
  }
}
export function sanitizeRoster(users) {
  return users.map(user => ({ email: String(user.emails?.find(e => e.primary)?.value || user.emails?.[0]?.value || user.userName || ''), displayName: String(user.displayName || ''), role: String(user.role || ''), status: user.active === false ? 'inactive' : 'active' }));
}
export async function cloudMigration(db, get) {
  if (typeof db.migrationSourceId !== "function") throw Error("Migration source identity unavailable");
  const instanceId = db.migrationSourceId();
  if (typeof instanceId !== "string" || !instanceId.trim()) throw Error("Migration source identity unavailable");
  const collections = [...kinds, "executive-observations"];
  // Freeze dates and nested history at the JSON boundary before reading objects.
  const snapshot = async kind => JSON.parse(JSON.stringify(await db.list(kind)));
  const seen = new Set();
  const { records, files } = await collectArchive({list:snapshot}, async id => {
    if (typeof id !== "string" || !/^[a-z0-9-]{1,100}$/i.test(id) || seen.has(id.toLowerCase()))
      throw Error("Invalid or conflicting evidence object ID");
    seen.add(id.toLowerCase());
    if (seen.size + collections.length + 4 > 4096) throw Error("Migration bundle entry limit");
    const data = await get(id);
    if (!(data instanceof Uint8Array)) throw Error("Missing evidence");
    return Buffer.from(data);
  }, collections);
  const roster = sanitizeRoster(await db.list('Users'));
  guardSecrets(records); guardSecrets(roster);
  // The repository uses read committed isolation. Check a second inventory so a
  // concurrent change cannot silently split an edit across exported collections.
  const fingerprint = rows => hash(json(rows.map(row => hash(json(row))).sort()));
  for (const kind of collections) {
    if (fingerprint(records[kind]) !== fingerprint(await snapshot(kind))) throw Error("Workspace changed during export");
  }
  if (instanceId !== db.migrationSourceId() || fingerprint(roster) !== fingerprint(sanitizeRoster(await db.list("Users"))))
    throw Error("Workspace changed during export");
  const reconciliation = reconcile(records, files, roster);
  const entries = { 'roster.json': json(roster), 'README.txt': Buffer.from('CISOKit Cloud migration bundle. This file contains confidential workspace data and unencrypted evidence. Store and transfer it securely. Evidence encrypted at rest was decrypted for this export.\n') };
  for (const [kind, rows] of Object.entries(records)) entries[`data/${kind}.json`] = json(rows);
  for (const [id, data] of Object.entries(files)) {
    entries[`evidence/${id}`] = Buffer.from(data, 'base64');
  }
  if (Object.keys(entries).length + 2 > 4096) throw Error('Migration bundle entry limit');
  // The checksum file covers payload entries; including itself or the manifest would be circular.
  entries['checksums.sha256'] = Buffer.from(Object.keys(entries).sort().map(path => `${hash(entries[path])}  ${path}\n`).join(''));
  const counts = Object.fromEntries(Object.entries(records).map(([kind, rows]) => [kind, rows.length]));
  const manifest = {
    format: 'cisokit-cloud-migration', formatVersion: 2, createdAt: new Date().toISOString(),
    source: { edition: 'self-hosted', version: release, instanceId },
    encrypted: false, counts, reconciliation,
    files: Object.keys(entries).sort().map(path => ({ path, sha256: hash(entries[path]), bytes: entries[path].length })),
  };
  guardSecrets(manifest);
  entries['manifest.json'] = json(manifest);
  const zip = writeZip(entries);
  if (zip.length > 32 * 1024 * 1024) throw Error('Migration bundle size limit');
  return { zip, manifest };
}

export async function migrationDownload(db, get, options) {
  const encrypted = options?.mode === "encrypted";
  if (encrypted ? !validPhrase(options.passphrase) :
    options?.mode !== "zip" || options.confirmUnencrypted !== true || options.passphrase !== undefined)
    throw Error("Invalid export options");
  const {zip, manifest} = await cloudMigration(db, get);
  if (!/^[a-f0-9]{64}$/.test(manifest.source.instanceId)) throw Error("Invalid migration identity");
  const bytes = encrypted ? Buffer.from(await protectZip(zip, options.passphrase)) : zip;
  return { bytes, encrypted, totals:manifest.reconciliation.totals, sha256:hash(bytes), zipSha256:hash(zip) };
}
