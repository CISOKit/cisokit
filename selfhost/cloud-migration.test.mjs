import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { cloudMigration, guardSecrets, sanitizeRoster } from './cloud-migration.mjs';
import { readZip } from './audit-pack.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
describe('Cloud migration bundle', () => {
  it('writes a ZIP with verified manifest and checksum entries', async () => {
    const db = { migrationSourceId: () => 'source', list: async kind => kind === 'controls' ? [{id:'one', title:'Test'}] : kind === 'Users' ? [{userName:'person@example.test', displayName:'Person', active:true, password:'omit'}] : [] };
    const {zip, manifest} = await cloudMigration(db, async () => Buffer.alloc(0));
    const entries = readZip(zip);
    expect(manifest.counts.controls).toBe(1);
    expect(manifest).toMatchObject({formatVersion: 2, source: {instanceId: 'source'}});
    for (const item of manifest.files) { expect(sha(entries[item.path])).toBe(item.sha256); expect(entries[item.path].length).toBe(item.bytes); }
    for (const line of entries['checksums.sha256'].toString().trim().split('\n')) { const [digest,path] = line.split('  '); expect(sha(entries[path])).toBe(digest); }
    expect(JSON.parse(entries['roster.json'])).toEqual([{email:'person@example.test', displayName:'Person', role:'', status:'active'}]);
    const corrupt = Buffer.from(zip); corrupt[corrupt.indexOf(Buffer.from('person@example.test'))] ^= 1;
    expect(() => readZip(corrupt)).toThrow();
  });
  it('exports current and historical evidence and checks their pins', async () => {
    const current = Buffer.from('current evidence'), previous = Buffer.from('historical evidence');
    const rows = { 'evidence-vault': [{object:'current', digest:sha(current)}], history: [{previous:{objectId:'old', evidenceDigest:sha(previous)}}] };
    const db = { migrationSourceId: () => 'source', list: async kind => rows[kind] || [] };
    const {zip} = await cloudMigration(db, async id => id === 'current' ? current : previous);
    const entries = readZip(zip);
    expect(entries['evidence/current']).toEqual(current);
    expect(entries['evidence/old']).toEqual(previous);
    rows.history[0].previous.evidenceDigest = sha(current);
    await expect(cloudMigration(db, async id => id === 'current' ? current : previous)).rejects.toThrow();
  });
  it('rejects nested credential fields and sanitizes roster', () => {
    expect(() => guardSecrets({history:{api_key:'value'}})).toThrow();
    expect(sanitizeRoster([{userName:'a', passwordHash:'value'}])[0]).toEqual({email:'a',displayName:'',role:'',status:'active'});
  });
});
