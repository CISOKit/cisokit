import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { validateKeyId, keyLabel, sameKey } from "./key-ids.mjs";
import { wrapper, seal } from "./crypto.mjs";
import { rewrap, resetKeyLockForTests, keyLockState, lockEvidenceKey, lockKeys, resealPending, verifyRotation, retireAllowed, KeyLocked, assertKeyUsable, armKeyDeadline, maintenanceExitCode, policyHistoryVersionsSql } from "./keyring.mjs";
import { verifyKeys, resetVerifyStateForTests, classifyFailure, periodicVerifier } from "./uplift/customer-keys/verify.mjs";
import { rekeyEvidence, retireEvidenceKey, keyDigest, ROTATION_CANARY } from "./uplift/customer-keys/evidence-rekey.mjs";
import { mount, keyProtection } from "./uplift/customer-keys/routes.mjs";
import { protectionStatus } from "./encryption-guard.mjs";

const uuid = "1234abcd-12ab-34cd-56ef-1234567890ab";
const keyArn = "arn:aws:kms:us-east-1:111122223333:key/" + uuid;
const nextUuid = "9876fedc-98fe-76dc-54ba-0987654321fe";
const nextArn = "arn:aws:kms:us-east-1:111122223333:key/" + nextUuid;
const kmsError = (name) => Object.assign(new Error("synthetic"), { name });
const ringWith = (key = randomBytes(32), version = 1) => ({ version, key, keys: new Map([[version, key]]), created: "2026-01-02T00:00:00.000Z" });

beforeEach(() => { resetKeyLockForTests(); resetVerifyStateForTests(); });

describe("key id validation", () => {
  it("accepts key ARNs, alias ARNs, key ids, multi-Region ids and aliases", () => {
    for (const id of [keyArn, "arn:aws-us-gov:kms:us-gov-west-1:111122223333:key/" + uuid,
      "arn:aws:kms:eu-west-2:111122223333:key/mrk-" + "a".repeat(32), "arn:aws:kms:ap-southeast-2:111122223333:alias/cisokit-data",
      uuid, "mrk-" + "0123456789abcdef".repeat(2), "alias/cisokit-data"]) expect(validateKeyId(id).ok, id).toBe(true);
  });
  it("rejects malformed ids, AWS managed aliases and padded values", () => {
    for (const id of ["", " " + uuid, "key/" + uuid, "arn:aws:kms:us-east-1:1111:key/" + uuid, "alias/aws/s3", "alias/",
      "arn:aws:s3:::bucket", "1234", uuid.toUpperCase().replace(/A/g, "Z"), "mrk-123", null, 42])
      expect(validateKeyId(id).ok, String(id)).toBe(false);
    expect(validateKeyId("bad").reason).not.toContain("bad");
  });
  it("labels show only the alias or the last 6 characters", () => {
    expect(keyLabel(keyArn)).toBe("...7890ab");
    expect(keyLabel("arn:aws:kms:us-east-1:111122223333:alias/cisokit-data")).toBe("alias/cisokit-data");
    expect(keyLabel("not a key")).toBeNull();
    expect(sameKey(keyArn, uuid)).toBe(true);
    expect(sameKey(keyArn, "alias/cisokit-data")).toBe(false);
  });
});

describe("periodic verification fails closed", () => {
  const depsFor = (unwrap) => ({ readKeyRow: async (version) => ({ version, wrapped: Buffer.from("w") }), unwrap });

  it("locks, zeroes cached keys, protects the guard and blocks the repository on AccessDenied", async () => {
    vi.stubEnv("TENANT_ID", randomUUID());
    vi.stubEnv("DATABASE_URL", "postgres://synthetic@127.0.0.1:1/none");
    const { repository } = await import("./db.mjs");
    const ring = ringWith();
    const db = repository(ring);
    const result = await verifyKeys({ ...depsFor(async () => { throw kmsError("AccessDeniedException"); }), ring });
    expect(result).toEqual({ state: "locked", code: "access-denied" });
    expect(ring.key.equals(Buffer.alloc(32))).toBe(true);
    expect([...ring.keys.values()].every(k => k.equals(Buffer.alloc(32)))).toBe(true);
    expect(await protectionStatus({ kind: "evidence-vault", purpose: "ai" })).toMatchObject({ protected: true, code: "key-locked" });
    await expect(db.list("controls")).rejects.toBeInstanceOf(KeyLocked);
    await expect(db.put("controls", { Title: "Synthetic" })).rejects.toMatchObject({ status: 423 });
    expect(() => assertKeyUsable("evidence")).toThrow(KeyLocked);
    // Later checks never unlock without a restart.
    expect(await verifyKeys({ ...depsFor(async () => ring.key), ring })).toMatchObject({ state: "locked" });
    vi.unstubAllEnvs();
  });

  it.each([["DisabledException", "disabled"], ["KMSInvalidStateException", "invalid-state"], ["NotFoundException", "not-found"]])("%s locks", async (name, code) => {
    expect(await verifyKeys({ ...depsFor(async () => { throw kmsError(name); }), ring: ringWith() })).toEqual({ state: "locked", code });
  });

  it("locks on a local key mismatch and on a missing local key file", async () => {
    const ring = ringWith();
    expect(await verifyKeys({ ...depsFor(async () => randomBytes(32)), ring })).toEqual({ state: "locked", code: "mismatch" });
    resetKeyLockForTests();
    const local = randomBytes(32), other = randomBytes(32), dek = randomBytes(32);
    const wrapped = await wrapper("t", 1, local).wrap(dek);
    const ring2 = ringWith(Buffer.from(dek));
    expect(await verifyKeys({ readKeyRow: async () => ({ version: 1, wrapped }), unwrap: async (v, w) => wrapper("t", v, other).unwrap(w), ring: ring2 }))
      .toEqual({ state: "locked", code: "mismatch" });
    expect(classifyFailure(Object.assign(new Error("gone"), { code: "ENOENT" }))).toBe("local-key-missing");
  });

  it("passes when the re-unwrapped key matches the cached key", async () => {
    const local = randomBytes(32), dek = randomBytes(32);
    const wrapped = await wrapper("t", 1, local).wrap(dek);
    const ring = ringWith(Buffer.from(dek));
    expect(await verifyKeys({ readKeyRow: async () => ({ version: 1, wrapped }), unwrap: async (v, w) => wrapper("t", v, local).unwrap(w), ring }))
      .toEqual({ state: "ok", code: null });
    expect(ring.key.equals(dek)).toBe(true);
  });

  it("tolerates one transient failure and locks on the second in a row", async () => {
    const ring = ringWith();
    const flaky = depsFor(async () => { throw kmsError("TimeoutError"); });
    expect(await verifyKeys({ ...flaky, ring })).toEqual({ state: "unverified", code: "transient" });
    expect(keyLockState().locked).toBe(false);
    expect(await verifyKeys({ ...flaky, ring })).toEqual({ state: "locked", code: "transient" });
  });

  it("a success between transient failures resets the count", async () => {
    const ring = ringWith();
    const flaky = depsFor(async () => { throw kmsError("TimeoutError"); });
    await verifyKeys({ ...flaky, ring });
    await verifyKeys({ ...depsFor(async () => Buffer.from(ring.key)), ring });
    expect(await verifyKeys({ ...flaky, ring })).toMatchObject({ state: "unverified" });
  });

  it("locks when the key row was shredded or retired while running", async () => {
    expect(await verifyKeys({ readKeyRow: async () => null, unwrap: async () => Buffer.alloc(32), ring: ringWith() })).toEqual({ state: "locked", code: "key-row-missing" });
  });

  it("runs at most once per 5 minutes", async () => {
    const unwrap = vi.fn(async () => Buffer.alloc(32));
    const job = periodicVerifier(async () => ({ readKeyRow: async () => ({ version: 1, wrapped: "w" }), unwrap }));
    const ring = ringWith(Buffer.alloc(32));
    await job(null, { now: 1_000_000, ring });
    await job(null, { now: 1_000_000 + 60_000, ring });
    await job(null, { now: 1_000_000 + 300_000, ring });
    expect(unwrap).toHaveBeenCalledTimes(2);
  });

  it("an evidence key failure protects evidence content only", () => {
    lockEvidenceKey("evidence-key-unavailable");
    expect(keyProtection({ kind: "evidence-vault" })).toMatchObject({ protected: true, code: "evidence-key-locked" });
    expect(keyProtection({ kind: "policies" })).toBeNull();
    expect(() => assertKeyUsable("evidence")).toThrow(KeyLocked);
    expect(() => assertKeyUsable()).not.toThrow();
  });
});

describe("KEK rewrap verifies before commit", () => {
  it("aborts when the new wrapper cannot unwrap what it wrapped", async () => {
    const old = randomBytes(32), dek = randomBytes(32);
    const from = (v) => wrapper("t", v, old);
    const rows = [{ version: 1, wrapped: await from(1).wrap(dek) }];
    const broken = () => ({ wrap: async () => Buffer.from("x"), unwrap: async () => { throw kmsError("AccessDeniedException"); } });
    await expect(rewrap(rows, from, broken)).rejects.toThrow("Rewrap verification failed");
    const wrong = () => ({ wrap: async () => Buffer.from("x"), unwrap: async () => randomBytes(32) });
    await expect(rewrap(rows, from, wrong)).rejects.toThrow("Rewrap verification failed");
    const next = randomBytes(32);
    const [moved] = await rewrap(rows, from, (v) => wrapper("t", v, next));
    expect(await wrapper("t", 1, next).unwrap(moved.wrapped)).toEqual(dek);
  });
});

describe("data key rotation progress", () => {
  it("reseal skips objects already at the newest version and resumes", async () => {
    const versions = new Map([["a", 2], ["b", 1], ["c", 1]]);
    let fail = true;
    const reseal = vi.fn(async (id) => { if (id === "c" && fail) throw Error("synthetic"); versions.set(id, 2); });
    const saved = [];
    const first = await resealPending({ ids: [...versions.keys()], objectVersion: async id => versions.get(id), reseal, version: 2, progress: { kind: "dek" }, save: async p => saved.push({ ...p }) });
    expect(first).toMatchObject({ state: "interrupted", objectsDone: 2 });
    fail = false;
    reseal.mockClear();
    const second = await resealPending({ ids: [...versions.keys()], objectVersion: async id => versions.get(id), reseal, version: 2, progress: first });
    expect(second).toMatchObject({ state: "resealed", objectsDone: 3 });
    expect(reseal.mock.calls.map(c => c[0])).toEqual(["c"]);
  });

  it("verify fails with records or objects left on an older version and retire requires a pass", async () => {
    const tenant = "t", k1 = randomBytes(32), k2 = randomBytes(32);
    const keys = new Map([[1, k1], [2, k2]]);
    const row = (key, version) => ({ kind: "controls", id: randomUUID(), version, ciphertext: "" });
    const r1 = row(k1, 2); r1.ciphertext = seal(k2, [tenant, r1.kind, r1.id, 2], "{}");
    const old = row(k1, 1); old.ciphertext = seal(k1, [tenant, old.kind, old.id, 1], "{}");
    const objects = { objectVersion: async () => 2, readObject: async () => Buffer.from("x") };
    expect((await verifyRotation({ tenant, rows: [r1, old], keys, version: 2, ids: ["o"], ...objects })).ok).toBe(false);
    expect((await verifyRotation({ tenant, rows: [r1], keys, version: 2, ids: ["o"], ...objects, objectVersion: async () => 1 })).ok).toBe(false);
    expect((await verifyRotation({ tenant, rows: [r1], keys, version: 2, ids: ["o"], ...objects })).ok).toBe(true);
    expect(retireAllowed({ kind: "dek", state: "resealed", toVersion: 2 }, 2)).toBe(false);
    expect(retireAllowed({ kind: "dek", state: "verified", toVersion: 1, verifiedAt: "x" }, 2)).toBe(false);
    expect(retireAllowed({ kind: "dek", state: "verified", toVersion: 2, verifiedAt: "x" }, 2)).toBe(true);
  });
});

describe("evidence SSE rekey with mocked S3", () => {
  function bucket(initial) {
    const objects = new Map(initial.map(([id, keyId]) => [id, { body: "1." + id, keyId }]));
    const calls = { put: [] };
    let failOn = null, denyReadsUnder = null;
    return {
      objects, calls, failOnce: id => { failOn = id; }, denyReads: keyId => { denyReadsUnder = keyId; },
      head: async id => ({ keyId: objects.get(id).keyId }),
      getRaw: async id => { const o = objects.get(id); if (denyReadsUnder && sameKey(o.keyId, denyReadsUnder)) throw kmsError("AccessDenied"); return o.body; },
      putRaw: async (id, body, keyId) => {
        if (failOn === id) { failOn = null; throw kmsError("ServiceUnavailable"); }
        if (id !== ROTATION_CANARY) calls.put.push(id);
        objects.set(id, { body, keyId: keyId.startsWith("arn:") ? keyId : "arn:aws:kms:us-east-1:111122223333:key/" + keyId });
      },
      removeRaw: async id => { objects.delete(id); },
    };
  }
  it("skips already rekeyed objects, resumes after a failure and refuses retire until all verified", async () => {
    const s3 = bucket([["a", nextArn], ["b", keyArn], ["c", keyArn]]);
    const saved = [];
    const save = async p => { saved.push({ ...p }); };
    s3.failOnce("c");
    const first = await rekeyEvidence({ ids: ["a", "b", "c"], ...s3, target: nextArn, fromKeyId: keyArn, save });
    expect(first).toMatchObject({ state: "interrupted", objectsDone: 2, objectsSkipped: 1, toKeyLabel: "...4321fe", fromKeyLabel: "...7890ab" });
    expect(s3.calls.put).toEqual(["b"]);
    expect(s3.objects.has(ROTATION_CANARY)).toBe(false);
    const retire = (ids, progress, configuredKeyId = nextArn) => retireEvidenceKey({ ids, head: s3.head, getRaw: s3.getRaw, target: nextArn, configuredKeyId, progress, save });
    expect((await retire(["a", "b", "c"], first)).ok).toBe(false);
    const second = await rekeyEvidence({ ids: ["a", "b", "c"], ...s3, target: nextArn, progress: first, save });
    expect(second).toMatchObject({ state: "verified", objectsDone: 3, objectsSkipped: 2, objectsMoved: 1 });
    expect(s3.calls.put).toEqual(["b", "c"]);
    expect(s3.objects.get("c").body).toBe("1.c");
    // A new object written under the old key after verification blocks retire.
    s3.objects.set("d", { body: "1.d", keyId: keyArn });
    expect((await retire(["a", "b", "c", "d"], second)).remaining).toBe(1);
    // Retire is refused while the writer configuration still names the old key.
    expect((await retire(["a", "b", "c"], second, keyArn)).ok).toBe(false);
    expect((await retire(["a", "b", "c"], second, null)).ok).toBe(false);
    const done = await retire(["a", "b", "c"], second);
    expect(done.ok).toBe(true);
    expect(JSON.stringify(saved)).not.toContain(nextUuid);
  });
  it("rejects aliases and malformed ids as an evidence target", async () => {
    const s3 = bucket([["a", keyArn]]);
    await expect(rekeyEvidence({ ids: ["a"], ...s3, target: "alias/next" })).rejects.toThrow(/alias/);
    await expect(rekeyEvidence({ ids: ["a"], ...s3, target: "nope" })).rejects.toThrow();
    expect(s3.calls.put).toEqual([]);
  });
});

describe("review hardening", () => {
  it("a lock that lands while a write waits for its transaction seals nothing", async () => {
    vi.stubEnv("TENANT_ID", randomUUID());
    vi.stubEnv("DATABASE_URL", "postgres://synthetic@127.0.0.1:1/none");
    const { repository } = await import("./db.mjs");
    const ring = ringWith();
    let release;
    const gate = new Promise(r => { release = r; });
    const query = vi.fn(async () => ({ rows: [{ ciphertext: "synthetic" }], rowCount: 1 }));
    const db = repository(ring, async fn => { await gate; return fn({ query }); });
    const pending = db.put("controls", { Title: "Synthetic" });
    const recall = db.recall("session", randomUUID());
    lockKeys("access-denied");
    release();
    await expect(pending).rejects.toBeInstanceOf(KeyLocked);
    await expect(recall).rejects.toBeInstanceOf(KeyLocked);
    // The write never reached the database; the read found a row but could not open it.
    expect(query.mock.calls.some(c => /INSERT/.test(c[0]))).toBe(false);
    // Nested stores are guarded too.
    const nested = Object.values(db.policies).filter(v => typeof v === "function");
    expect(nested.length).toBeGreaterThan(0);
    for (const fn of nested) await expect(Promise.resolve().then(() => fn())).rejects.toBeInstanceOf(KeyLocked);
    vi.unstubAllEnvs();
  });

  it("database failures and hung calls count toward the lock", async () => {
    const ring = ringWith();
    const down = { readKeyRow: async () => { throw Error("synthetic outage"); }, unwrap: async () => ring.key, ring };
    expect(await verifyKeys(down)).toEqual({ state: "unverified", code: "database-unavailable" });
    expect(await verifyKeys(down)).toEqual({ state: "locked", code: "database-unavailable" });
    expect(keyLockState().locked).toBe(true);
    resetKeyLockForTests(); resetVerifyStateForTests();
    const hung = { readKeyRow: () => new Promise(() => {}), unwrap: async () => Buffer.alloc(32), ring: ringWith(), timeoutMs: 5 };
    expect(await verifyKeys(hung)).toMatchObject({ state: "unverified" });
    expect(await verifyKeys(hung)).toMatchObject({ state: "locked" });
  });

  it("cached keys expire when no verification succeeds in time", async () => {
    let now = 1_000;
    armKeyDeadline(15 * 60_000, () => now);
    expect(() => assertKeyUsable()).not.toThrow();
    now += 15 * 60_000 + 1;
    expect(() => assertKeyUsable()).toThrow(KeyLocked);
    expect(keyLockState()).toMatchObject({ locked: true, code: "verification-overdue" });
  });

  it("evidence rekey stops on the canary when the new key cannot be read and changes no file", async () => {
    const objects = new Map([["a", { body: "1.a", keyId: keyArn }]]);
    const s3 = {
      head: async id => ({ keyId: objects.get(id).keyId }),
      getRaw: async id => { const o = objects.get(id); if (sameKey(o.keyId, nextArn)) throw kmsError("AccessDenied"); return o.body; },
      putRaw: vi.fn(async (id, body, keyId) => { objects.set(id, { body, keyId }); }),
      removeRaw: async id => { objects.delete(id); },
    };
    const result = await rekeyEvidence({ ids: ["a"], ...s3, target: nextArn, fromKeyId: keyArn });
    expect(result).toMatchObject({ state: "interrupted", reason: "canary", objectsMoved: 0 });
    expect(objects.get("a").keyId).toBe(keyArn);
    expect(s3.putRaw.mock.calls.every(c => c[0] === ROTATION_CANARY)).toBe(true);
  });

  it("evidence rekey restores the source when a moved file does not read back", async () => {
    const objects = new Map([["a", { body: "1.a", keyId: keyArn }]]);
    let corrupt = false;
    const s3 = {
      head: async id => ({ keyId: objects.get(id).keyId }),
      getRaw: async id => (corrupt && id === "a" && sameKey(objects.get(id).keyId, nextArn)) ? "tampered" : objects.get(id).body,
      putRaw: async (id, body, keyId) => { if (id === "a") corrupt = true; objects.set(id, { body, keyId }); },
      removeRaw: async id => { objects.delete(id); },
    };
    const result = await rekeyEvidence({ ids: ["a"], ...s3, target: nextArn, fromKeyId: keyArn });
    expect(result).toMatchObject({ state: "interrupted", reason: "object" });
    expect(objects.get("a")).toEqual({ body: "1.a", keyId: keyArn });
  });

  it("progress binds to the full key, not the 6 character label, and an empty bucket still needs the writer setting", async () => {
    const sameSuffix = "arn:aws:kms:us-east-1:111122223333:key/0000aaaa-98fe-76dc-54ba-0987654321fe";
    expect(keyLabel(sameSuffix)).toBe(keyLabel(nextArn));
    expect(keyDigest(sameSuffix)).not.toBe(keyDigest(nextArn));
    expect(JSON.stringify(keyDigest(nextArn))).not.toContain(nextUuid);
    const progress = { kind: "evidence", state: "verified", toKeyDigest: keyDigest(sameSuffix) };
    const deps = { ids: [], head: async () => ({}), getRaw: async () => "", target: nextArn };
    expect((await retireEvidenceKey({ ...deps, configuredKeyId: nextArn, progress })).ok).toBe(false);
    const own = { ...progress, toKeyDigest: keyDigest(nextArn) };
    expect((await retireEvidenceKey({ ...deps, configuredKeyId: keyArn, progress: own })).ok).toBe(false);
    expect((await retireEvidenceKey({ ...deps, configuredKeyId: nextArn, progress: own })).ok).toBe(true);
  });

  it("failed maintenance outcomes exit nonzero", () => {
    for (const state of ["interrupted", "verify-failed", "refused"]) expect(maintenanceExitCode(state)).toBe(2);
    for (const state of ["verified", "resealed", "retired", undefined]) expect(maintenanceExitCode(state)).toBe(0);
  });

  it("retire inventories key versions used by policy exception and audit history", () => {
    expect(policyHistoryVersionsSql).toMatch(/FROM policy_exceptions/);
    expect(policyHistoryVersionsSql).toMatch(/FROM policy_check_audit_log/);
    for (const column of ["owner", "compensating_controls", "rationale", "revocation_reason", "approver", "revoked_by", "actor_label", "reason"])
      expect(policyHistoryVersionsSql).toContain(column);
  });

  it("production Compose gives the worker the same key, region, evidence and credential settings as the API", () => {
    const text = readFileSync(new URL("../docker-compose.prod.yml", import.meta.url), "utf8");
    const worker = text.slice(text.indexOf("\n  worker:"), text.indexOf("\n  web:"));
    for (const name of ["KMS_KEY_ID", "AWS_REGION", "EVIDENCE_BUCKET", "EVIDENCE_KMS_KEY_ID", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI"]) {
      expect(worker).toContain(name + ":");
    }
    const api = text.slice(text.indexOf("\n  api:"), text.indexOf("\n  worker:"));
    expect(api).toContain("EVIDENCE_BUCKET:");
  });
});

describe("GET /api/keys/status", () => {
  function app() {
    const routes = {};
    return { routes, get: (p, h) => { routes["GET " + p] = h; }, post: (p, h) => { routes["POST " + p] = h; } };
  }
  const call = async (handler, role) => {
    const res = { code: 200, body: null, headers: {}, set(k, v) { this.headers[k] = v; return this; },
      sendStatus(c) { this.code = c; return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await handler({ user: role ? { role } : undefined, body: {} }, res);
    return res;
  };
  it("is admin only and contains no key bytes or full key ids", async () => {
    const a = app();
    const ring = ringWith();
    const env = { KMS_KEY_ID: keyArn, EVIDENCE_BUCKET: "synthetic-bucket", EVIDENCE_KMS_KEY_ID: nextArn };
    const db = { list: async () => [{ id: randomUUID(), kind: "dek", fromVersion: 1, toVersion: 2, fromKeyLabel: "...7890ab", toKeyLabel: "...7890ab", startedAt: "2026-01-01T00:00:00Z", objectsDone: 1, objectsTotal: 1, state: "verified", wrapped: "secret-field" }] };
    mount(a, { db, env, ring, kmsRotationLookup: async () => true,
      verifyDeps: { readKeyRow: async () => ({ version: 1, wrapped: "w" }), unwrap: async () => Buffer.from(ring.key) } });
    for (const role of [undefined, "editor", "viewer", "auditor", "guest"]) expect((await call(a.routes["GET /api/keys/status"], role)).code).toBe(403);
    for (const role of ["editor", "auditor"]) expect((await call(a.routes["POST /api/keys/verify"], role)).code).toBe(403);
    const res = await call(a.routes["GET /api/keys/status"], "admin");
    expect(res.code).toBe(200);
    expect(res.body).toMatchObject({ mode: "kms", keyLabel: "...7890ab", evidence: { mode: "sse-kms", keyLabel: "...4321fe" }, dekVersion: 1, kmsRotationEnabled: true, state: "unverified" });
    expect(res.body.oneTenant).toMatch(/one tenant/i);
    const text = JSON.stringify(res.body);
    for (const forbidden of [keyArn, uuid, nextUuid, "111122223333", ring.key.toString("hex"), ring.key.toString("base64"), "secret-field"]) expect(text).not.toContain(forbidden);
    const verified = await call(a.routes["POST /api/keys/verify"], "admin");
    expect(verified.body.result.state).toBe("ok");
    expect(verified.body.status.state).toBe("ok");
    expect((await call(a.routes["POST /api/keys/verify"], "admin")).code).toBe(429);
  });
  it("still reports a locked state while the repository is locked", async () => {
    const a = app();
    const ring = ringWith();
    mount(a, { db: { list: async () => { throw new KeyLocked(); } }, env: {}, ring });
    await verifyKeys({ readKeyRow: async () => ({ version: 1, wrapped: "w" }), unwrap: async () => { throw kmsError("DisabledException"); }, ring });
    const res = await call(a.routes["GET /api/keys/status"], "admin");
    expect(res.body).toMatchObject({ mode: "local", state: "locked", lockedCode: "disabled", rotations: [] });
  });
});

describe("setup BYOK step", () => {
  const dir = mkdtempSync(join(tmpdir(), "cisokit-byok-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  // Runs the real setup script in a worker thread with synthetic arguments and no preflight.
  const run = (out, extra) => new Promise((resolve, reject) => {
    const worker = new Worker(new URL("../scripts/cisokit-setup.mjs", import.meta.url), {
      argv: ["--non-interactive", "--skip-preflight", "--json", "--target", "docker-prod", "--domain", "grc.example.test", "--tls", "caddy", "--out", out, ...extra],
      env: { ...process.env, KMS_KEY_ID: "", EVIDENCE_KMS_KEY_ID: "", EVIDENCE_BUCKET: "", AWS_REGION: "" }, stdout: true, stderr: true });
    let stdout = "", stderr = "";
    worker.stdout.on("data", d => { stdout += d; });
    worker.stderr.on("data", d => { stderr += d; });
    worker.on("error", reject);
    worker.on("exit", code => setTimeout(() => resolve({ status: code, stdout, stderr }), 20));
  });
  it("writes the key, region, bucket and evidence key settings in KMS mode", async () => {
    const out = join(dir, "kms.env");
    const result = await run(out, ["--key-mode", "kms", "--kms-key-id", keyArn, "--aws-region", "us-east-1", "--evidence-bucket", "synthetic-evidence", "--evidence-kms-key-id", nextArn]);
    expect(result.status, result.stderr).toBe(0);
    const env = parseEnv(readFileSync(out, "utf8"));
    expect(env.KMS_KEY_ID).toBe(keyArn);
    expect(env.EVIDENCE_KMS_KEY_ID).toBe(nextArn);
    expect(env.EVIDENCE_BUCKET).toBe("synthetic-evidence");
    expect(JSON.parse(result.stdout).keySettings).toEqual(["KMS_KEY_ID", "AWS_REGION", "EVIDENCE_BUCKET", "EVIDENCE_KMS_KEY_ID"]);
    expect(result.stdout + result.stderr).not.toContain(uuid);
  }, 60000);

  it("rejects a separate evidence key without S3 evidence storage", async () => {
    const out = join(dir, "nobucket.env");
    const result = await run(out, ["--key-mode", "kms", "--kms-key-id", keyArn, "--aws-region", "us-east-1", "--evidence-kms-key-id", nextArn]);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/--evidence-bucket/);
    expect(existsSync(out)).toBe(false);
  }, 60000);

  it("rejects malformed ids and writes nothing", async () => {
    const out = join(dir, "bad.env");
    const result = await run(out, ["--key-mode", "kms", "--kms-key-id", "arn:aws:kms:us-east-1:12:key/oops"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/--kms-key-id/);
    expect(result.stderr).not.toContain("oops");
    expect(existsSync(out)).toBe(false);
  }, 60000);

  it("local mode writes no key settings", async () => {
    const out = join(dir, "local.env");
    const result = await run(out, ["--key-mode", "local"]);
    expect(result.status, result.stderr).toBe(0);
    const env = parseEnv(readFileSync(out, "utf8"));
    expect(env.KMS_KEY_ID).toBeUndefined();
    expect(env.EVIDENCE_KMS_KEY_ID).toBeUndefined();
  }, 60000);
});
