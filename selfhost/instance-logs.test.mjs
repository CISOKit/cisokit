import { describe, expect, it } from 'vitest';
import { createInstanceLogger, redact, requestId } from './instance-logs.mjs';

describe('instance logs', () => {
  it('redacts nested sensitive keys and secret-like strings', () => {
    const value = redact({ password: 'hidden-value', nested: [{ apiKey: 'private-value' }, 'Bearer abcdef', 'https://example.invalid/path?token=secret-value', 'sid=short-secret; other=value', '0123456789abcdef0123456789abcdef'] });
    const result = JSON.stringify(value);
    for (const secret of ['hidden-value', 'private-value', 'abcdef', 'secret-value', 'short-secret', '0123456789abcdef0123456789abcdef']) expect(result).not.toContain(secret);
  });
  it('redacts common embedded secrets', () => {
    const cases = ['callback#access_token=SECRETA1', '/sso/callback?code=AUTHCODE123&state=STATE456', 'client_secret=SECRETB2', '{"password":"hunter2pw"}', 'Authorization: Basic dXNlcjpwYXNzd29yZA==', 'postgres://cisokit:DBPASSWORD9@db:5432/cisokit', 'token%3DSECRETC3', 'session 3f1c2d4e-1111-4222-8333-444455556666 expired']; // trufflehog:ignore synthetic credential fixture for redaction and URL rejection tests
    const output = JSON.stringify(redact(cases));
    for (const secret of ['SECRETA1', 'AUTHCODE123', 'STATE456', 'SECRETB2', 'hunter2pw', 'dXNlcjpwYXNzd29yZA==', 'DBPASSWORD9', 'SECRETC3', '3f1c2d4e-1111-4222-8333-444455556666']) expect(output).not.toContain(secret);
  });
  it('redacts encoded, quoted and key material while preserving ordinary keys', () => {
    const secrets = ['hunter two', 'xoxb-123456789-secret', 'AKIA' + '1234567890123456', 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', 'hiddenpem', 'doublevalue'];
    const value = redact({ message: `pw="hunter two" xoxb-123456789-secret ${'AKIA' + '1234567890123456'} AWS secret key: wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY \n${'-----BEGIN ' + 'PRIVATE KEY-----'}\nhiddenpem\n-----END PRIVATE KEY----- token%253Ddoublevalue`, statusCode: 500, errorCode: 'invalid', metadata: 'ok' });
    for (const secret of secrets) expect(JSON.stringify(value)).not.toContain(secret);
    expect(value.statusCode).toBe(500); expect(value.errorCode).toBe('invalid'); expect(value.metadata).toBe('ok');
  });
  it('preserves correlation fields in storage and stdout', async () => {
    const rows = [], lines = [];
    const logger = createInstanceLogger({ async put(_kind, row) { rows.push(row); }, async prune() {} }, { write: line => lines.push(JSON.parse(line)) });
    const entry = { timestamp: '2026-01-01T00:00:00.000Z', requestId: '0123456789abcdef0123456789abcdef', actor: 'staff@example.invalid', summary: 'done' };
    logger.record(entry); await logger.flush();
    expect(rows[0].requestId).toBe(entry.requestId);
    expect(lines[0].requestId).toBe(entry.requestId);
    expect(lines[0].timestamp).toBe(entry.timestamp);
    expect(lines[0].actor).toBeUndefined();
  });
  it('validates correlation identifiers', () => {
    expect(requestId('safe-request-123')).toBe('safe-request-123');
    expect(requestId('bad')).toMatch(/^[a-f0-9-]{36}$/);
  });
  it('bounds storage and keeps actors out of stdout', async () => {
    const rows = []; const output = [];
    const logger = createInstanceLogger({ async put(_kind, entry) { rows.unshift(entry); }, async prune(cap) { rows.splice(cap); } }, { cap: 2, pruneEvery: 1, write: line => output.push(line) });
    for (let i = 0; i < 4; i++) logger.record({ actor: 'person@example.invalid', action: `change${i}` });
    await logger.flush();
    expect(rows).toHaveLength(2);
    expect(output.join('')).not.toContain('person@example.invalid');
    expect(logger.failed).toBe(0);
  });
});
import { beforeAll, afterAll, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { kinds as archiveKinds } from './archive.mjs';

const fixtureRows = new Map(), fixtureSessions = new Map(), fixtureEmitted = [];
const fixtureBucket = kind => fixtureRows.get(kind) || fixtureRows.set(kind, new Map()).get(kind);
const fixtureDb = {
  list: async kind => [...fixtureBucket(kind).values()].reverse(),
  listRecent: async (kind, n) => [...fixtureBucket(kind).values()].reverse().slice(0, n),
  put: async (kind, data, id = randomUUID()) => { fixtureBucket(kind).set(id, { ...data, id }); return id; },
  pruneInstanceLogs: async cap => { const b = fixtureBucket('instance-logs'); while (b.size > cap) b.delete(b.keys().next().value); },
  pruneAnonymousLogs: async cap => { const b = fixtureBucket('instance-log-anonymous'); while (b.size > cap) b.delete(b.keys().next().value); },
  recall: async (kind, id) => fixtureSessions.get(kind + id),
  remember: async (kind, id, value) => fixtureSessions.set(kind + id, value),
  reserveLogin: async () => true, resetLogin: async () => {},
};
vi.mock('./db.mjs', () => ({ tenant: 'test', secret: () => randomUUID(), initialize: async () => ({ version: 1, key: randomBytes(32), keys: new Map() }), repository: () => fixtureDb, tx: async work => work({ query: async () => ({ rows: [] }) }), auditDelivery: () => ({}), emitInstanceAudit: event => fixtureEmitted.push(event) }));
vi.mock('./runtime.mjs', () => ({ collectorContext: () => ({}) }));
vi.mock('./monitor.mjs', () => ({ collect: async () => {} }));
vi.mock('./storage.mjs', () => ({ check: async () => {}, inspect: async () => null, upload: async () => {}, download: async () => Buffer.alloc(0) }));
vi.mock('./auth.mjs', async original => ({ ...await original(), roleFor: async (_env, _db, email) => email.split('@')[0] }));

describe('instance logs API', () => {
  let server, origin, app;
  const cookies = Object.fromEntries(['admin', 'editor', 'viewer', 'auditor'].map(role => [role, randomUUID()]));
  const call = (path, role, options = {}) => fetch(origin + path, { ...options, headers: { origin, ...(role ? { cookie: 'sid=' + cookies[role] } : {}), ...options.headers } });
  beforeAll(async () => {
    server = createServer((req, res) => app(req, res)).listen(0, '127.0.0.1'); await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
    vi.stubEnv('PUBLIC_ORIGIN', origin); vi.stubEnv('SAMPLE_WORKSPACE', 'off');
    vi.stubEnv('LOCAL_PASSWORD_LOGIN', '');
    vi.stubEnv('ADMIN_HASH', ['s1',randomBytes(16).toString('hex'),randomBytes(32).toString('hex')].join(':'));
    for (const role of Object.keys(cookies)) await fixtureDb.remember('session', cookies[role], role === 'admin' ? { local: true } : { email: role + '@example.invalid' });
    app = await (await import('./api.mjs')).createApi();
  });
  afterAll(async () => { vi.unstubAllEnvs(); await new Promise(resolve => server.close(resolve)); });
  it('protects admin endpoints and returns correlation headers', async () => {
    for (const path of ['/api/admin/logs', '/api/admin/diagnostics-bundle']) {
      for (const [role, status] of [[null, 401], ['editor', 403], ['viewer', 403], ['auditor', 403], ['admin', 200]]) {
        const response = await call(path, role); expect(response.status).toBe(status); expect(response.headers.get('x-request-id')).toBeTruthy();
      }
    }
  });
  it('validates and filters log queries', async () => {
    for (const query of ['kind=bad', 'level=bad', 'limit=0', 'q=' + 'a'.repeat(201)]) expect((await call('/api/admin/logs?' + query, 'admin')).status).toBe(400);
    await fixtureDb.put('instance-logs', { action: 'unique-marker', kind: 'activity', level: 'info' });
    const rows = await (await call('/api/admin/logs?kind=activity&level=info&q=unique-marker&limit=1', 'admin')).json();
    expect(rows).toHaveLength(1); expect(rows[0].action).toBe('unique-marker');
  });
  it('accepts only signed-in bounded JSON reports and sanitizes them', async () => {
    const headers = { 'content-type': 'application/json' };
    expect((await call('/api/client-errors', null, { method: 'POST', headers, body: '{}' })).status).toBe(401);
    expect((await call('/api/client-errors', 'admin', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status).toBe(415);
    expect((await call('/api/client-errors', 'admin', { method: 'POST', headers, body: JSON.stringify({ message: 'x'.repeat(9000) }) })).status).toBe(413);
    const response = await call('/api/client-errors', 'admin', { method: 'POST', headers, body: JSON.stringify({ message: 'token=privatevalue', stack: 'password=hiddenvalue' }) });
    expect(response.status).toBe(204);
    await new Promise(resolve => setTimeout(resolve, 20));
    const row = [...fixtureBucket('instance-logs').values()].find(r => r.action === 'client.error');
    expect(row.requestId).toBe(response.headers.get('x-request-id')); expect(JSON.stringify(row)).not.toMatch(/privatevalue|hiddenvalue/);
    let limited; for (let i = 0; i < 12; i++) limited = await call('/api/client-errors', 'admin', { method: 'POST', headers, body: '{}' });
    expect(limited.status).toBe(429); expect(limited.headers.get('x-request-id')).toBeTruthy();
  });
  it('keeps anonymous floods separate and exposes their counts', async () => {
    await fixtureDb.put('instance-logs', { action: 'staff-preserved', kind: 'activity', level: 'info', timestamp: new Date().toISOString() });
    const before = fixtureBucket('instance-logs').size;
    for (let i = 0; i < 50; i++) {
      await call('/api/logout', null, { method: 'POST' });
      await call('/api/missing', null);
    }
    expect(fixtureBucket('instance-logs').size).toBe(before);
    const rows = await (await call('/api/admin/logs?limit=500', 'admin')).json();
    expect(rows.some(row => row.action === 'staff-preserved')).toBe(true);
    expect(rows.some(row => row.action === 'anonymous.requests' && row.count >= 50)).toBe(true);
  });
  it('correlates middleware entries to the response', async () => {
    const response = await call('/api/admin/logs?kind=bad', 'admin');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect([...fixtureBucket('instance-logs').values()].some(row => row.requestId === response.headers.get('x-request-id'))).toBe(true);
  });
  it('forwards authenticated errors and logout without forwarding anonymous requests', async () => {
    const before = fixtureEmitted.length;
    await call('/api/logout', null, { method: 'POST' });
    expect(fixtureEmitted.length).toBe(before);
    await call('/api/admin/logs?kind=bad', 'admin');
    expect(fixtureEmitted.some(event => event.action === 'admin.logs.get' && event.outcome === 'failure')).toBe(true);
    await call('/api/logout', 'editor', { method: 'POST' });
    expect(fixtureEmitted.some(event => event.action === 'auth.logout' && event.actor === 'editor@example.invalid')).toBe(true);
  });
  it('returns client status for an invalid export passphrase', async () => {
    const response = await call('/api/export', 'admin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: 'short' }) });
    expect(response.status).toBe(400);
  });
  it('downloads a redacted attachment and blocks generic access', async () => {
    vi.stubEnv('SMTP_PASS', 'synthetic-admin-secret'); vi.stubEnv('DATABASE_URL', 'synthetic-db-secret'); vi.stubEnv('SIEM_WEBHOOK_SECRET', 'synthetic-siem-secret');
    await fixtureDb.put('instance-logs', { actor: 'staff@example.invalid', kind: 'error', level: 'error', summary: 'token=privatevalue contact staff@example.invalid' });
    const response = await call('/api/admin/diagnostics-bundle', 'admin');
    expect(response.status).toBe(200); expect(response.headers.get('content-disposition')).toContain('attachment');
    const bundle = await response.text();
    expect(bundle).not.toContain(process.env.ADMIN_HASH);
    for (const secret of ['staff@example.invalid', 'privatevalue', 'synthetic-admin-secret', 'synthetic-db-secret', 'synthetic-siem-secret', ...Object.values(cookies)]) expect(bundle).not.toContain(secret);
    expect(archiveKinds).not.toContain('instance-logs'); expect(archiveKinds).not.toContain('instance-log-anonymous');
    for (const kind of ['instance-logs', 'instance-log-anonymous']) for (const role of Object.keys(cookies)) for (const method of ['GET', 'POST']) {
      const result = await call('/api/data/' + kind, role, { method, ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: '{}' } : {}) });
      expect(result.status).toBe(404);
    }
  });
});
