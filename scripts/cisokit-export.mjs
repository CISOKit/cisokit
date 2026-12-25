import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { readZip } from '../selfhost/audit-pack.mjs';
try {
  const { values: v } = parseArgs({ options: { help: {type:'boolean'}, out: {type:'string'}, env: {type:'string'}, 'compose-file': {type:'string'} } });
  if (v.help) { console.log('Usage: cisokit-export [--out PATH] [--env PATH] [--compose-file PATH]'); process.exit(0); }
  if (existsSync('STOP')) throw Error('STOP file present');
  const path = resolve(v.out || `cisokit-migration-${new Date().toISOString().slice(0,10).replaceAll('-','')}.zip`);
  if (existsSync(path)) throw Error('Output file exists');
  const result = spawnSync('docker', ['compose','--env-file',v.env || '.env','-f',v['compose-file'] || 'docker-compose.yml','exec','-T','api','node','selfhost/cloud-migration-cli.mjs'], {maxBuffer: 64 * 1024 * 1024});
  if (result.status !== 0) throw Error('Export failed in the running API container');
  const manifest = JSON.parse(readZip(result.stdout)['manifest.json']);
  writeFileSync(path, result.stdout, {flag:'wx', mode:0o600});
  console.log(`Output: ${path}\nSHA-256: ${createHash('sha256').update(result.stdout).digest('hex')}\nCounts: ${JSON.stringify(manifest.counts)}`);
} catch (error) { console.error(error.message); process.exitCode = 2; }
