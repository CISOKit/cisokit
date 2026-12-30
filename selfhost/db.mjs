/**
 * Manage tenant keys and encrypted records on pooled Postgres connections.
 * Scope app.tenant to each transaction for row level security. Nested work
 * needs the scoped repository to share the connection and its locks.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createSiemEmitter } from "./siem-audit.mjs";
import { indexMarker, recordTerms, queryTerms, searchable } from "./search.mjs";
import pg from "pg";
import { policyStore } from "./policy-exceptions.mjs";
import { requireRestrictedRole } from "./database-role.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { randomBytes, randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { wrapper, seal, open, index, log } from "./crypto.mjs";
import { contact, indexedKinds, assertKeyUsable, trackRing } from "./keyring.mjs";
export { contact };
const env = process.env;
export const secret = (name) => readFileSync("/run/local/" + name, "utf8").trim();
export const tenant = env.TENANT_ID || secret("tenant");
const pool = new pg.Pool(
  env.DATABASE_URL
    ? { connectionString: env.DATABASE_URL }
    : { host: "postgres", database: "cisokit", user: "app", password: secret("db") },
);
pool.on("error", () => log("failed"));
const auditContext = new AsyncLocalStorage();
const auditSink = createSiemEmitter(env);
export const emitInstanceAudit = event => auditSink.emit(event);
export const auditDelivery = () => ({ failed: auditSink.failed, dropped: auditSink.dropped });
export async function tx(work) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant',$1,true)", [tenant]);
    const pending = [];
    const result = await auditContext.run(pending, () => work(c));
    await c.query("COMMIT");
    // A rolled-back write must never reach the external audit sink.
    for (const event of pending) { try { auditSink.emit(event); } catch { log("failed"); } }
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export const wrappingKey = (version) =>
  wrapper(
    tenant,
    version,
    env.KMS_KEY_ID ? null : Buffer.from(secret("key"), "hex"),
    env.KMS_KEY_ID,
  );
export async function initialize() {
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(728161)");
    await requireRestrictedRole(c);
    // Fresh Compose databases apply DDL under a separate non-login owner at initialization.
    // Existing operator-managed and legacy databases retain their migration path.
    const { rows: [privileges] } = await c.query(
      "SELECT has_schema_privilege(current_user,'public','CREATE') AS migrate",
    );
    if (privileges.migrate) {
      const dir = new URL("./migrations/", import.meta.url);
      for (const file of readdirSync(dir).filter(f=>/^\d+-[a-z-]+\.sql$/.test(f)).sort())
        await c.query(readFileSync(new URL(file,dir),"utf8"));
    }
    const { rows: [tables] } = await c.query(
      `SELECT count(*)::int AS secured FROM pg_class
       WHERE relnamespace='public'::regnamespace AND relname IN ('records','tenant_keys','transient','policy_exceptions','policy_check_audit_log')
         AND relrowsecurity AND relforcerowsecurity AND row_security_active(pg_class.oid)
         AND EXISTS (SELECT 1 FROM pg_policy WHERE polrelid=pg_class.oid AND polname='tenant_scope'
                     AND polpermissive AND polcmd='*' AND polqual IS NOT NULL AND polwithcheck IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid=pg_class.oid
                         AND polpermissive AND polname<>'tenant_scope')`,
    );
    if (tables.secured !== 5) throw Error("Database migration required");
    const {rows:[audit]} = await c.query(`
      SELECT count(*)::int AS enabled FROM pg_trigger
      WHERE tgenabled IN ('O','A') AND (
        (tgrelid='policy_exceptions'::regclass AND tgname='audit_policy_transition') OR
        (tgrelid='policy_check_audit_log'::regclass AND tgname IN ('immutable_policy_history','require_transition')))`);
    if (audit.enabled !== 3) throw Error("Policy audit triggers required");
    const { rows } = await c.query(
      "SELECT version,wrapped,created FROM tenant_keys WHERE tenant=$1 ORDER BY version DESC",
      [tenant],
    );
    const keys = new Map();
    for (const row of rows) {
      try { keys.set(row.version, await wrappingKey(row.version).unwrap(row.wrapped)); }
      catch {
        // Names the mismatch without printing any key id or value.
        throw Error((env.KMS_KEY_ID ? "KMS_KEY_ID" : "The local key") + " cannot unwrap tenant key version " + row.version +
          ". Restore key access or set the wrapping key used by the last rewrap, then restart.");
      }
    }
    let created = rows[0]?.created;
    if (!keys.size) {
      const key = randomBytes(32);
      await c.query("INSERT INTO tenant_keys(tenant,version,wrapped) VALUES ($1,1,$2)", [
        tenant,
        await wrappingKey(1).wrap(key),
      ]);
      keys.set(1, key);
      created = new Date();
    }
    const version = rows[0]?.version ?? 1;
    const key = keys.get(version);
    // Backfill older exports and existing installations under the migration lock.
    const missing = await c.query(
      "SELECT kind,id,version,ciphertext FROM records WHERE tenant=$1 AND kind=ANY($2) AND (search_terms IS NULL OR NOT (search_terms @> $3::text[])) FOR UPDATE",
      [tenant, searchable, indexMarker(key)],
    );
    for (const r of missing.rows) {
      const data = JSON.parse(open(keys.get(r.version), [tenant, r.kind, r.id, r.version], r.ciphertext));
      await c.query("UPDATE records SET search_terms=$1 WHERE tenant=$2 AND kind=$3 AND id=$4",
        [recordTerms(key, r.kind, data), tenant, r.kind, r.id]);
    }
    const pending = await c.query(
      "SELECT kind,id,version,ciphertext FROM records WHERE tenant=$1 AND lookup IS NULL AND kind = ANY($2)",
      [tenant, indexedKinds.filter((k) => k !== "Users" && k !== "Groups")],
    );
    for (const r of pending.rows) {
      const value = contact(
        r.kind,
        JSON.parse(open(keys.get(r.version), [tenant, r.kind, r.id, r.version], r.ciphertext)),
      );
      if (value)
        await c.query("UPDATE records SET lookup=$1 WHERE tenant=$2 AND kind=$3 AND id=$4", [
          index(key, value),
          tenant,
          r.kind,
          r.id,
        ]);
    }
    return { keys, version, key, created: new Date(created).toISOString() };
  });
}
// Every repository call first checks the process key lock, so a revoked or mismatched
// customer key fails closed with KeyLocked (HTTP 423) instead of using zeroed buffers.
// Nested stores (policies) are guarded too. Entry checks alone are not enough: a call can
// wait for a connection while a lock zeroes the ring, so every key use below also checks
// synchronously (useKey, keyFor) right before sealing, opening or indexing.
function guardRepository(store) {
  for (const [name, value] of Object.entries(store)) {
    if (typeof value === "function") store[name] = value.constructor.name === "AsyncFunction"
      ? async function (...args) { assertKeyUsable(); return value.apply(this, args); }
      : function (...args) { assertKeyUsable(); return value.apply(this, args); };
    else if (value && typeof value === "object" && !Array.isArray(value)) guardRepository(value);
  }
  return store;
}
export function repository(ring, txFor = tx) {
  trackRing(ring);
  const { key, keys, version: v } = ring;
  const useKey = () => { assertKeyUsable(); return key; };
  const keyFor = (version) => { assertKeyUsable(); return keys.get(version); };
  function parameters(kind, data, id, lookup) {
    lookup ??= contact(kind, data);
    const ciphertext = seal(useKey(), [tenant, kind, id, v], JSON.stringify(data));
    return [tenant, kind, id, v, lookup ? index(useKey(), lookup) : null, ciphertext, recordTerms(useKey(), kind, data)];
  }
  const bucket = (source) => "login:" + index(useKey(), String(source || "unknown")).slice(0, 24);
  return guardRepository({
    policies: policyStore(txFor,tenant,ring),
    migrationSourceId: () => createHash("sha256").update("cisokit-cloud-migration-source:" + tenant).digest("hex"),
    async transaction(work) {
      return txFor(c => work(repository(ring, fn => fn(c))));
    },
    // Keep all collection writes on the locked connection, including manual runs.
    async withCollectionLock(work) {
      return txFor(async c => {
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1))", [tenant]);
        return work(repository(ring, fn => fn(c)));
      });
    },
    async reserveScim(source) {
      return txFor(async c => {
        await c.query("DELETE FROM transient WHERE tenant=$1 AND purpose='scim-limit' AND expires<=now()", [tenant]);
        // Lock the tenant counter first so replicas take row locks in the same order.
        const increment = async (scope, cap) => {
          const {rows} = await c.query(
            "INSERT INTO transient(tenant,purpose,lookup,ciphertext,expires) VALUES ($1,'scim-limit',$2,'1',now()+interval '1 minute') ON CONFLICT (tenant,purpose,lookup) DO UPDATE SET ciphertext=least(transient.ciphertext::int+1,$3::int)::text RETURNING ciphertext::int AS attempts",
            [tenant,index(useKey(),scope),cap],
          );
          return rows[0].attempts;
        };
        const total = await increment("scim:tenant",602);
        if (total > 600) return total === 601 ? 61 : 62;
        return increment("scim:"+source,62);
      });
    },
    // Count before verifying the passphrase. Limit each source and the whole instance.
    async reserveLogin(source) {
      const own = bucket(source);
      return txFor(async (c) => {
        await c.query("SELECT pg_advisory_xact_lock(728162)");
        const {
          rows: [r],
        } = await c.query(
          "SELECT count(*) FILTER (WHERE purpose=$2)::int AS mine, count(*)::int AS total FROM transient WHERE tenant=$1 AND purpose LIKE 'login:%' AND expires>now()",
          [tenant, own],
        );
        if (r.mine >= 5 || r.total >= 20) return false;
        await c.query(
          "INSERT INTO transient VALUES ($1,$2,$3,'',now()+interval '15 minutes')",
          [tenant, own, randomUUID()],
        );
        return true;
      });
    },
    async resetLogin(source) {
      await txFor((c) =>
        c.query("DELETE FROM transient WHERE tenant=$1 AND purpose=$2", [tenant, bucket(source)]),
      );
    },
    async reserveReset(action) {
      const {rows} = await txFor(c => c.query(
        `INSERT INTO transient(tenant,purpose,lookup,ciphertext,expires)
         VALUES ($1,'reset-limit',$2,'1',now()+interval '10 minutes')
         ON CONFLICT (tenant,purpose,lookup) DO UPDATE SET
           ciphertext=CASE WHEN transient.expires<=now() THEN '1' ELSE least(31,transient.ciphertext::int+1)::text END,
           expires=CASE WHEN transient.expires<=now() THEN excluded.expires ELSE transient.expires END
         RETURNING ciphertext::int AS attempts`, [tenant,action]));
      return rows[0].attempts <= 30;
    },
    async lockOperator() {
      await txFor(c => c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [tenant + ":operator"]));
    },
    async replaceReset(hash,scope) {
      await txFor(async c => {
        await c.query("DELETE FROM transient WHERE tenant=$1 AND purpose='password-reset'", [tenant]);
        await c.query("INSERT INTO transient(tenant,purpose,lookup,ciphertext,expires) VALUES ($1,'password-reset',$2,$3,clock_timestamp()+interval '15 minutes')", [tenant,hash,scope]);
      });
    },
    async consumeReset(hash,scope) {
      return txFor(async c => {
        const {rows:[row]} = await c.query(
          "SELECT lookup FROM transient WHERE tenant=$1 AND purpose='password-reset' AND ciphertext=$2 AND expires>clock_timestamp() FOR UPDATE", [tenant,scope]);
        if (!row || !timingSafeEqual(Buffer.from(row.lookup),Buffer.from(hash))) return false;
        const result = await c.query(
          "DELETE FROM transient WHERE tenant=$1 AND purpose='password-reset' AND lookup=$2 AND expires>clock_timestamp()", [tenant,hash]);
        return result.rowCount === 1;
      });
    },
    async remember(purpose, token, value, seconds) {
      const hash = index(useKey(), token);
      await txFor(async (c) => {
        await c.query("DELETE FROM transient WHERE expires<=now()");
        await c.query("INSERT INTO transient VALUES ($1,$2,$3,$4,now()+$5*interval '1 second')", [
          tenant,
          purpose,
          hash,
          seal(useKey(), [tenant, purpose, hash], JSON.stringify(value)),
          seconds,
        ]);
      });
    },
    // consume deletes the row; touch extends an idle session by 30 minutes; neither leaves it as is.
    async recall(purpose, token, consume = false, touch = true) {
      if (typeof token !== "string" || !/^[a-f0-9-]{36,64}$/.test(token)) return;
      const hash = index(useKey(), token);
      const sql = consume
        ? "DELETE FROM transient WHERE tenant=$1 AND purpose=$2 AND lookup=$3 AND expires>now() RETURNING ciphertext"
        : touch
          ? "UPDATE transient SET expires=least(started+interval '12 hours',now()+interval '30 minutes') WHERE tenant=$1 AND purpose=$2 AND lookup=$3 AND expires>now() AND started+interval '12 hours'>now() RETURNING ciphertext"
          : "SELECT ciphertext FROM transient WHERE tenant=$1 AND purpose=$2 AND lookup=$3 AND expires>now()";
      const {
        rows: [row],
      } = await txFor((c) => c.query(sql, [tenant, purpose, hash]));
      if (row) return JSON.parse(open(useKey(), [tenant, purpose, hash], row.ciphertext));
    },
    async signedInAccounts() {
      const {rows} = await txFor(c=>c.query(
        "SELECT lookup,ciphertext FROM transient WHERE tenant=$1 AND purpose='session' AND expires>now()", [tenant]));
      const accounts = new Set();
      for (const row of rows) {
        const user = JSON.parse(open(useKey(),[tenant,"session",row.lookup],row.ciphertext));
        if (!user.local && !user.invite && user.email) accounts.add(user.email.toLowerCase());
      }
      return accounts;
    },
    async purgeSessions(userName) {
      await txFor(async c => {
        const { rows } = await c.query("SELECT lookup,ciphertext FROM transient WHERE tenant=$1 AND purpose='session' AND expires>now() FOR UPDATE", [tenant]);
        for (const row of rows) {
          const user = JSON.parse(open(useKey(), [tenant, "session", row.lookup], row.ciphertext));
          if (userName === null ? user.local : !user.local && !user.invite && user.email?.toLowerCase() === userName.toLowerCase())
            await c.query("DELETE FROM transient WHERE tenant=$1 AND purpose='session' AND lookup=$2", [tenant, row.lookup]);
        }
      });
    },
    async forget(purpose, token) {
      if (typeof token !== "string") return;
      await txFor((c) =>
        c.query("DELETE FROM transient WHERE tenant=$1 AND purpose=$2 AND lookup=$3", [
          tenant,
          purpose,
          index(useKey(), token),
        ]),
      );
    },
    async search(tokens) {
      const { rows } = await txFor(c => c.query(
        "SELECT kind,id,version,ciphertext FROM records WHERE tenant=$1 AND kind=ANY($2) AND search_terms @> $3::text[] ORDER BY updated DESC,id LIMIT 50",
        [tenant, searchable, queryTerms(useKey(), tokens)],
      ));
      return rows.map(r => ({
        kind: r.kind, id: r.id,
        data: JSON.parse(open(keyFor(r.version), [tenant, r.kind, r.id, r.version], r.ciphertext)),
      }));
    },
    async removeRecord(kind, id) {
      if (!["evidence-vault", "evidence-mapping"].includes(kind)) throw Error("Invalid deletion target");
      const result = await txFor(c => c.query("DELETE FROM records WHERE tenant=$1 AND kind=$2 AND id=$3", [tenant, kind, id]));
      if (result.rowCount === 0) throw Error("Concurrent edit");
    },
    // Use inside transaction() so a decision and any resulting grant commit together.
    async lockRecord(kind, id, includeUpdated = false) {
      const { rows: [r] } = await txFor(c => c.query(
        "SELECT version,ciphertext,updated FROM records WHERE tenant=$1 AND kind=$2 AND id=$3 FOR UPDATE",
        [tenant, kind, id],
      ));
      if (!r) return null;
      return { ...JSON.parse(open(keyFor(r.version), [tenant, kind, id, r.version], r.ciphertext)), id, ...(includeUpdated && {updated:r.updated}) };
    },
    async list(kind, lookup = null) {
      const { rows } = await txFor((c) =>
        c.query(
          "SELECT * FROM records WHERE tenant=$1 AND kind=$2 AND ($3::text IS NULL OR lookup=$3) ORDER BY updated DESC",
          [tenant, kind, lookup ? index(useKey(), lookup) : null],
        ),
      );
      return rows.map((r) => ({
        ...JSON.parse(open(keyFor(r.version), [tenant, kind, r.id, r.version], r.ciphertext)),
        id: r.id,
        updated: r.updated,
      }));
    },
    async listRecent(kind, n) {
      const { rows } = await txFor(c => c.query("SELECT * FROM records WHERE tenant=$1 AND kind=$2 ORDER BY updated DESC LIMIT $3", [tenant, kind, n]));
      return rows.map(r => ({ ...JSON.parse(open(keyFor(r.version), [tenant, kind, r.id, r.version], r.ciphertext)), id: r.id, updated: r.updated }));
    },
    async pruneAnonymousLogs(cap) {
      await txFor(c => c.query("DELETE FROM records WHERE tenant=$1 AND kind='instance-log-anonymous' AND id IN (SELECT id FROM records WHERE tenant=$1 AND kind='instance-log-anonymous' ORDER BY updated DESC,id DESC OFFSET $2)", [tenant, cap]));
    },
    // Sealed population files are rewritten only within their UTC day, so the last write
    // time bounds retention without decrypting any row.
    async prunePopulations(before) {
      await txFor(c => c.query("DELETE FROM records WHERE tenant=$1 AND kind='collection-populations' AND updated < $2::timestamptz", [tenant, before]));
    },
    async pruneInstanceLogs(cap) {
      await txFor(c => c.query("DELETE FROM records WHERE tenant=$1 AND kind='instance-logs' AND id IN (SELECT id FROM records WHERE tenant=$1 AND kind='instance-logs' ORDER BY updated DESC,id DESC OFFSET $2)", [tenant, cap]));
    },
    // Starter rows are insert-only. Preserve edits even if a concurrent writer created the id.
    async insertStarters(kind, rows) {
      if (!["controls", "control-crosswalk", "framework-requirements"].includes(kind)) throw new Error("Invalid starter kind");
      return txFor(async c => {
        let inserted = 0;
        for (let start = 0; start < rows.length; start += 150) {
          const values = [];
          const tuples = rows.slice(start, start + 150).map(({ data, id }) =>
            "(" + parameters(kind, data, id).map(value => "$" + values.push(value)).join(",") + ")");
          // Placeholder numbers are generated here; every value is bound separately.
          const sql = "INSERT INTO records(tenant,kind,id,version,lookup,ciphertext,search_terms) VALUES " +
            tuples.join(",") + " ON CONFLICT (tenant,kind,id) DO NOTHING";
          const { rowCount } = await c.query(sql, values);
          inserted += rowCount;
          for (let i = 0; i < rowCount; i++) log("write");
        }
        return inserted;
      });
    },
    async put(kind, data, id = randomUUID(), lookup = null) {
      await txFor(c => c.query(
        "INSERT INTO records(tenant,kind,id,version,lookup,ciphertext,search_terms) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (tenant,kind,id) DO UPDATE SET ciphertext=excluded.ciphertext,lookup=excluded.lookup,updated=now(),version=excluded.version,search_terms=excluded.search_terms",
        parameters(kind, data, id, lookup),
      ));
      if (kind === "events") {
        const pending = auditContext.getStore();
        if (pending) pending.push(data);
        else { try { auditSink.emit(data); } catch { log("failed"); } }
      }
      log("write");
      return id;
    },
  });
}
