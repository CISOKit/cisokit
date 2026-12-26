/**
 * Build the operator's Cloud migration ZIP from a local workspace.
 * The field guard checks record and roster keys. Free text and decrypted files
 * can still carry secrets, so treat the entire ZIP as confidential.
 */
import { randomBytes, createHash } from 'node:crypto';
import { exportRecords, unpack } from './archive.mjs';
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
  const passphrase = randomBytes(32).toString('hex');
  const { records, files } = unpack(passphrase, await exportRecords(db, get, passphrase));
  const roster = sanitizeRoster(await db.list('Users'));
  guardSecrets(records); guardSecrets(roster);
  const entries = { 'roster.json': json(roster), 'README.txt': Buffer.from('CISOKit Cloud migration bundle. This file contains confidential workspace data and unencrypted evidence. Store and transfer it securely. Evidence encrypted at rest was decrypted for this export.\n') };
  for (const [kind, rows] of Object.entries(records)) entries[`data/${kind}.json`] = json(rows);
  const evidenceNames = new Set();
  for (const [id, data] of Object.entries(files)) {
    if (!/^[a-z0-9-]+$/i.test(id)) throw Error('Invalid evidence object ID');
    if (evidenceNames.has(id.toLowerCase())) throw Error('Conflicting evidence object IDs');
    evidenceNames.add(id.toLowerCase());
    entries[`evidence/${id}`] = Buffer.from(data, 'base64');
  }
  if (Object.keys(entries).length + 2 > 4096) throw Error('Migration bundle entry limit');
  // The checksum file covers payload entries; including itself or the manifest would be circular.
  entries['checksums.sha256'] = Buffer.from(Object.keys(entries).sort().map(path => `${hash(entries[path])}  ${path}\n`).join(''));
  const counts = Object.fromEntries(Object.entries(records).map(([kind, rows]) => [kind, rows.length]));
  const manifest = { format: 'cisokit-cloud-migration', formatVersion: 2, createdAt: new Date().toISOString(), source: { edition: 'self-hosted', version: release, instanceId: db.migrationSourceId() }, counts, files: Object.keys(entries).sort().map(path => ({ path, sha256: hash(entries[path]), bytes: entries[path].length })) };
  entries['manifest.json'] = json(manifest);
  const zip = writeZip(entries);
  if (zip.length > 32 * 1024 * 1024) throw Error('Migration bundle size limit');
  return { zip, manifest };
}
