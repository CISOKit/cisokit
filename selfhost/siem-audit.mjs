/**
 * Send selected audit fields to stdout or a configured HTTPS webhook.
 * By default, reject the whole DNS answer set if any address is blocked.
 * Webhook delivery is best effort. A full queue drops new webhook events.
 */
import { createHmac, randomUUID, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

// Separate families because a mapped IPv6 subnet also matches native IPv4 in BlockList.
const blocked4 = new BlockList(), blocked6 = new BlockList();
for (const [address, prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.168.0.0',16],['192.0.2.0',24],['198.51.100.0',24],['203.0.113.0',24],['192.88.99.0',24],['192.0.0.0',24],['198.18.0.0',15],['224.0.0.0',4],['240.0.0.0',4]]) blocked4.addSubnet(address,prefix,'ipv4');
for (const [address,prefix] of [['::',96],['64:ff9b:1::',48],['fec0::',10],['::ffff:0:0',96],['fc00::',7],['fe80::',10],['ff00::',8],['2001:db8::',32],['64:ff9b::',96],['2002::',16],['2001::',32]]) blocked6.addSubnet(address,prefix,'ipv6');
const sensitive = /password|passwd|pwd|credential|bearer|session|token|api.?key|secret|cookie|authorization|private.?key|email|phone|ssn/i;
const pii = /(?:[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b\d{3}[- .]?\d{2}[- .]?\d{4}\b|(?:\+?\d[\d ().-]{7,}\d)|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/i;
export function redactAuditPayload(value, seen = new WeakSet()) {
  if (typeof value === 'string') return pii.test(value) ? '[redacted]' : value;
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return '[redacted]';
  seen.add(value);
  if (Array.isArray(value)) return value.map(v => redactAuditPayload(v,seen));
  return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, sensitive.test(k) ? '[redacted]' : redactAuditPayload(v,seen)]));
}
const safe = (value, fallback) => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,80}$/.test(value) ? value : fallback;
export function formatSiemEvent(event, key = '') {
  return { schemaVersion: 1, timestamp: new Date().toISOString(), eventType: safe(event.action,'unknown'), actorRole: safe(event.actorRole,'unknown'), actorIdHash: event.actor && key ? createHmac('sha256',key).update(String(event.actor)).digest('hex') : null, resource: safe(event.kind,'unknown'), outcome: safe(event.outcome,'success'), correlationId: safe(event.correlationId,randomUUID()) };
}
export function signSiemPayload(body, secret) { return 'sha256=' + createHmac('sha256',secret).update(body).digest('hex'); }
export function publicWebhookAddress(address) {
  const family = isIP(address);
  return family === 4 ? !blocked4.check(address,'ipv4') : family === 6 && !blocked6.check(address,'ipv6');
}
export async function sendWebhook(url, secret, body, allowPrivate) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.username || target.password) throw Error('Invalid webhook URL');
  const host = target.hostname.replace(/^\[|\]$/g,'');
  const addresses = isIP(host) ? [{address:host,family:isIP(host)}] : await lookup(host,{all:true,verbatim:true});
  if (!addresses.length || (!allowPrivate && addresses.some(a => !publicWebhookAddress(a.address)))) throw Error('Webhook address rejected');
  // Pin the vetted address on a fresh socket. Never follow redirects or reuse private connections.
  const selected = addresses[0];
  await new Promise((resolve,reject) => {
    const req = request(target, {
      method:'POST', agent:false, signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json',...(secret && {'X-CISOKit-Signature':signSiemPayload(body,secret)})},
      lookup:(_host,opts,cb)=>opts.all ? cb(null,[selected]) : cb(null,selected.address,selected.family),
    }, res => {
      res.on('error',reject);
      res.on('end',()=>res.statusCode >= 200 && res.statusCode < 300 ? resolve() : reject(Error('Webhook failed')));
      res.resume();
    });
    req.on('error',reject);
    req.end(body);
  });
}
export function createSiemEmitter(env = process.env, options = {}) {
  const enabled = env.SIEM_AUDIT_STDOUT === 'on' || ['stdout','both'].includes(env.SIEM_SINK);
  const url = env.SIEM_WEBHOOK_URL; const secret = env.SIEM_WEBHOOK_SECRET || env.SIEM_HMAC_KEY;
  if (url) { const u = new URL(url); if (u.protocol !== 'https:' || u.username || u.password || !secret) throw Error('Invalid SIEM webhook configuration'); }
  const hashKey = secret || options.hashKey || randomBytes(32);
  const queue = []; let running = false; let dropped = 0; let failed = 0;
  async function drain() { if (running) return; running = true; while (queue.length) { const body = queue.shift(); let sent = false; for (let i=0;i<3 && !sent;i++) { try { await sendWebhook(url,secret,body,options.allowPrivate === true); sent = true; } catch { if (i < 2) await new Promise(resolve => setTimeout(resolve, 100 * 2 ** i)); } } if (!sent) { failed++; (options.onFailure || (()=>{}))(); } } running = false; }
  return { emit(event) { const body = JSON.stringify(formatSiemEvent(event,hashKey)); if (enabled) (options.write || (line => process.stdout.write(line)))(body + '\n'); if (url) { if (queue.length >= 1000) dropped++; else { queue.push(body); void drain(); } } }, get dropped() { return dropped; }, get failed() { return failed; } };
}
export function emitSiemAuditEvent(emitter, event) { emitter.emit(event); }
