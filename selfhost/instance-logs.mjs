/**
 * Prepare instance diagnostics for storage and administrator review.
 * Treat client values as untrusted. Redaction matches field names and known
 * patterns, so callers should keep raw secrets out of diagnostic messages.
 */
import { randomUUID } from 'node:crypto';
import { redactAuditPayload } from './siem-audit.mjs';

const sensitive = /password|passwd|pwd|secret|token|cookie|authorization|bearer|api.?key|private.?key|credential|session|csrf|invite|(?:encryption|wrapping|data).?key|nonce|assertion|samlresponse|sid|dsn|connection|^pw$|^(?:code|state|hash)$|_hash$/i;
export function redact(value, seen = new WeakSet(), depth = 0) {
  if (depth > 8) return '[redacted]';
  if (typeof value === 'string') {
    let text = value.slice(0, 2000);
    for (let i = 0; i < 2; i++) { try { text = decodeURIComponent(text); } catch { break; } }
    return text
      .replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g, '[redacted]')
      .replace(/\b(?:AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]+)/g, '[redacted]')
      .replace(/(aws[^\n]{0,40}?(?:secret|key)[^\n]{0,20}?)[A-Za-z0-9/+]{40}/gi, '$1[redacted]')
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@/gi, '[redacted]@')
      .replace(/(?:\/[^\s"'?#]*)[?#][^\s"']*/g, match => match.split(/[?#]/)[0] + '?[redacted]')
      .replace(/\b(?:authorization|proxy-authorization)\s*:\s*[^\s,;]+(?:\s+[^\s,;]+)?/gi, '[redacted]')
      .replace(/\b(?:bearer|basic)\s+[^\s,;]+/gi, '[redacted]')
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted]')
      .replace(/(?:["']?[A-Za-z0-9_-]*(?:password|passwd|pwd|pw|secret|token|cookie|authorization|api[_-]?key|credential|session|csrf|invite|nonce|assertion|samlresponse|sid|dsn|connection|(?:encryption|wrapping|data)[_-]?key)[A-Za-z0-9_-]*["']?)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s&;,"'}]+)/gi, '[redacted]')
      .replace(/(?:["']?(?:code|state|hash|[A-Za-z0-9_-]+_hash)["']?)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s&;,"'}]+)/gi, '[redacted]')
      .replace(/\b(?:session|invite|sid)\s+[a-f0-9-]{36}\b/gi, '[redacted]')
      .replace(/\/invite\/[A-Za-z0-9-]+/gi, '/invite/[redacted]')
      .replace(/\b(?:[a-f0-9]{32,}|[A-Za-z0-9+_-]{40,}={0,2})\b/gi, '[redacted]')
      .replace(/\b[a-zA-Z0-9_-]+=[^\s&;,]+(?:;\s*[a-zA-Z0-9_-]+=[^\s&;,]+)+/g, '[redacted]');
  }
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return '[redacted]';
  seen.add(value);
  if (value instanceof Error) return { name: redact(value.name, seen, depth + 1), message: redact(value.message, seen, depth + 1) };
  if (Array.isArray(value)) return value.slice(0, 50).map(item => redact(item, seen, depth + 1));
  return Object.fromEntries(Object.entries(value).slice(0, 50).map(([key, item]) => [key, sensitive.test(key) ? '[redacted]' : redact(item, seen, depth + 1)]));
}
export const requestId = value => typeof value === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(value) ? value : randomUUID();
export function createInstanceLogger(store, options = {}) {
  const queue = []; let running = false; let failed = 0; let writes = 0;
  async function drain() {
    if (running) return;
    running = true;
    while (queue.length) {
      const entry = queue.shift();
      try {
        await store.put('instance-logs', entry);
        if (++writes % (options.pruneEvery || 100) === 0) await store.prune(options.cap || 5000);
      } catch { failed++; }
    }
    running = false;
  }
  return {
    record(entry) {
      try {
        // Callers must supply a trusted timestamp and request ID. Both bypass pattern redaction.
        const safe = { ...redact(entry), timestamp: entry.timestamp, requestId: entry.requestId };
        const { actor, summary, detail, ...output } = safe;
        (options.write || (line => process.stdout.write(line)))(JSON.stringify({ event: 'instance_log', ...output, summary: redactAuditPayload(summary), ...(detail && { detail: redactAuditPayload(detail) }) }) + '\n');
        options.emit?.(safe);
        if (queue.length >= 1000) failed++; else { queue.push(safe); void drain(); }
      } catch { failed++; }
    },
    get failed() { return failed; },
    async flush() { while (running || queue.length) await new Promise(resolve => setTimeout(resolve, 1)); }
  };
}
