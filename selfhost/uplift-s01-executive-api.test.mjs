/**
 * GET /api/executive-overview through the real Express app. Persistence, identity
 * resolution and object storage are fixtures, following the other API tests.
 * Synthetic records and reserved test addresses only.
 */
import { beforeAll, beforeEach, afterAll, it, expect, describe, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { seal, open } from "./crypto.mjs";
import { testAddress } from "./test-address.mjs";
import { HISTORY_KIND, observationId } from "./uplift/executive-overview/history.mjs";

const tenant = randomUUID(), key = randomBytes(32), objects = new Map(), rows = new Map(), sessions = new Map();
const bucket = (kind) => rows.get(kind) ?? rows.set(kind, new Map()).get(kind);
const writes = [];
let failWrites = false;
const db = {
  reserveLogin: async () => true,
  resetLogin: async () => {},
  list: async (kind) => [...bucket(kind).values()],
  lockRecord: async (kind, id) => bucket(kind).get(id) ?? null,
  put: async (kind, data, id = randomUUID()) => {
    if (failWrites && kind === HISTORY_KIND) throw Error("write failed");
    writes.push(kind);
    bucket(kind).set(id, { ...data, id, updated: new Date() });
    return id;
  },
  removeRecord: async (kind, id) => bucket(kind).delete(id),
  transaction: async (work) => work(db),
  withCollectionLock: async (work) => work(db),
  remember: async (kind, id, value) => sessions.set(kind + id, value),
  recall: async (kind, id, consume) => {
    const value = sessions.get(kind + id);
    if (consume) sessions.delete(kind + id);
    return value && { ...value };
  },
};
vi.mock("./db.mjs", () => ({
  tenant, secret: () => randomUUID(),
  initialize: async () => ({ version: 1, key, keys: new Map([[1, key]]) }), repository: () => db,
  tx: async (work) => work({ query: async () => ({ rows: [] }) }),
  auditDelivery: () => ({ failed: 0, dropped: 0 }), emitInstanceAudit: () => {},
}));
vi.mock("./runtime.mjs", () => ({ collectorContext: () => ({}) }));
vi.mock("./monitor.mjs", () => ({ collect: async () => {} }));
vi.mock("./storage.mjs", () => ({
  check: async () => {}, inspect: async () => null,
  upload: async (ring, id, bytes) => objects.set(id, seal(key, [tenant, "objects", id, 1], bytes)),
  download: async (ring, id) => open(key, [tenant, "objects", id, 1], objects.get(id)),
}));
vi.mock("./auth.mjs", async (original) => ({ ...await original(), roleFor: async (env, store, email) => email.split("@")[0] }));

let server, app, origin;
const sid = { auditor: randomUUID(), guest: randomUUID(), admin: randomUUID(), editor: randomUUID(), viewer: randomUUID() };
beforeAll(async () => {
  server = createServer((req, res) => app(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  vi.stubEnv("PUBLIC_ORIGIN", origin);
  vi.stubEnv("SAMPLE_WORKSPACE", "off");
  vi.stubEnv("TRUST_CRM_URL", "");
  vi.stubEnv("SSO_PROVIDER", "local");
  vi.stubEnv("ADMIN_HASH", ["s1", randomBytes(16).toString("hex"), randomBytes(32).toString("hex")].join(":"));
});
beforeEach(async () => {
  const { createApi } = await import("./api.mjs");
  app = await createApi();
  rows.clear();
  sessions.clear();
  writes.length = 0;
  failWrites = false;
  for (const role of ["auditor", "guest", "editor", "viewer"]) await db.remember("session", sid[role], { email: testAddress(role) });
  await db.remember("session", sid.admin, { local: true });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (server) await new Promise((resolve) => server.close(resolve));
});
const get = async (role, path = "executive-overview") => {
  const response = await fetch(origin + "/api/" + path, { headers: { origin, cookie: "sid=" + sid[role] } });
  return { status: response.status, body: response.headers.get("content-type")?.includes("json") ? await response.json() : null, headers: response.headers };
};
const today = () => new Date().toISOString().slice(0, 10);

describe("executive overview API", () => {
  it("serves staff roles and refuses auditors, guests and anonymous callers before reading records", async () => {
    for (const role of ["admin", "editor", "viewer"]) {
      const { status, body, headers } = await get(role);
      expect(status, role).toBe(200);
      expect(body.version).toBe(1);
      expect(headers.get("cache-control")).toBe("no-store");
    }
    writes.length = 0;
    for (const role of ["auditor", "guest"]) expect((await get(role)).status, role).toBe(403);
    const anonymous = await fetch(origin + "/api/executive-overview", { headers: { origin } });
    expect([401, 403]).toContain(anonymous.status);
    // Refusals are logged, but no observation is written and nothing is computed for them.
    expect(writes.filter((k) => k !== "instance-logs")).toEqual([]);
  });

  it("computes from stored records and counts risks without a review date", async () => {
    await db.put("controls", { title: "Synthetic control", Owner: "Team", "Test result": "Failed", "Cadence days": "30", Status: "Active" });
    await db.put("risks", { title: "Synthetic risk", Owner: "Team", Likelihood: "High", Impact: "Very High", "Residual likelihood": "High", "Residual impact": "High" });
    const { body } = await get("viewer");
    expect(body.operations).toMatchObject({ state: "ok", total: 1, value: 0 });
    expect(body.operations.segments.failed.records[0]).toMatchObject({ kind: "controls", title: "Synthetic control" });
    expect(body.exposure.review.segments.missing.count).toBe(1);
    expect(body.exposure.severe.count).toBe(1);
    expect(body.readiness.source).toBe("baseline");
    expect(body.priorities.top[0].kind).toBe("controls");
  });

  it("records one observation per day and builds the trend only from stored days", async () => {
    const first = await get("admin");
    expect(first.body.trend).toMatchObject({ state: "insufficient", since: today(), recorded: true });
    await get("editor");
    const stored = await db.list(HISTORY_KIND);
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe(observationId(today()));
    expect(Object.keys(stored[0].values).sort()).toEqual(["evidenceFresh", "openActions", "operations", "overdueActions", "readiness", "risksToReview", "severeRisks"]);
    const earlier = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
    await db.put(HISTORY_KIND, { date: earlier, values: { readiness: 10, operations: 5 } }, observationId(earlier));
    // A row whose identifier does not match its date is ignored.
    await db.put(HISTORY_KIND, { date: "2026-01-01", values: { readiness: 99 } }, randomUUID());
    const { body } = await get("viewer");
    expect(body.trend.state).toBe("ok");
    expect(body.trend.points.map((p) => p.date)).toEqual([earlier, today()]);
  });

  it("ignores query values and still renders when the observation cannot be saved", async () => {
    await get("admin", "executive-overview?readiness=100&date=2020-01-01");
    const stored = await db.list(HISTORY_KIND);
    expect(stored.map((r) => r.date)).toEqual([today()]);
    // The baseline library exists, so readiness is a real zero, not the value in the query.
    expect(stored[0].values.readiness).toBe(0);
    expect(stored[0].values.operations).toBeNull();
    rows.clear();
    failWrites = true;
    const { status, body } = await get("admin");
    expect(status).toBe(200);
    expect(body.trend.recorded).toBe(false);
    expect(body.trend.state).toBe("no-data");
  });
});
