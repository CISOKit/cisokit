/**
 * Board snapshot routes through the real Express API: the session gate, role
 * resolution and mounting in createApi. Persistence, identity and storage are
 * synthetic fixtures; the list fixture honors blind index lookups.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { testAddress } from "./test-address.mjs";
import { routes } from "./model.mjs";
import { INDEX_KIND, SNAPSHOT_KIND, snapshotId } from "./uplift/reports/snapshots.mjs";
import { periodKeys } from "./uplift/reports/periods.mjs";

const tenant = randomUUID(), key = randomBytes(32), rows = new Map(), sessions = new Map();
const bucket = kind => rows.get(kind) ?? rows.set(kind, new Map()).get(kind);
const db = {
  reserveLogin: async () => true,
  resetLogin: async () => {},
  list: async (kind, lookup = null) => [...bucket(kind).values()]
    .filter(r => lookup === null || (kind === "auditor" ? r["Auditor email"] === lookup : r.__lookup === lookup))
    .map(({ __lookup, ...r }) => r),
  lockRecord: async (kind, id) => bucket(kind).get(id) ?? null,
  put: async (kind, data, id = randomUUID(), lookup = null) => { bucket(kind).set(id, { ...data, id, __lookup: lookup, updated: new Date() }); return id; },
  transaction: async work => work(db),
  withCollectionLock: async work => work(db),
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
  tx: async work => work({ query: async (sql, args) => ({ rows: [await db.lockRecord(...args)] }) }),
}));
vi.mock("./runtime.mjs", () => ({ collectorContext: () => ({}) }));
vi.mock("./monitor.mjs", () => ({ collect: async () => {} }));
vi.mock("./storage.mjs", () => ({ check: async () => {}, inspect: async () => null, upload: async () => {}, download: async () => new Uint8Array() }));
vi.mock("./auth.mjs", async original => ({ ...await original(), roleFor: async (env, store, email) => email.split("@")[0] }));

let server, app, apiBase, origin;
const roles = ["admin", "editor", "viewer", "auditor"];
const sid = Object.fromEntries(roles.map(r => [r, randomUUID()]));
beforeAll(async () => {
  server = createServer((req, res) => app(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  apiBase = origin + "/api/";
  vi.stubEnv("PUBLIC_ORIGIN", origin);
  vi.stubEnv("SAMPLE_WORKSPACE", "off");
  vi.stubEnv("TRUST_CRM_URL", "");
  vi.stubEnv("SSO_PROVIDER", "local");
  vi.stubEnv("ADMIN_HASH", ["s1", randomBytes(16).toString("hex"), randomBytes(32).toString("hex")].join(":"));
});
beforeEach(async () => {
  const { createApi } = await import("./api.mjs");
  app = await createApi();
  rows.clear(); sessions.clear();
  for (const role of roles) await db.remember("session", sid[role], { email: testAddress(role) });
  await db.put("risks", { title: "Synthetic exposure", Likelihood: "Very High", Impact: "High", Owner: testAddress("owner") }, "r1");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve => server.close(resolve));
});
const call = (path, { as, body } = {}) => fetch(apiBase + path, { method: body === undefined ? "GET" : "POST",
  headers: { origin, ...(as && { cookie: "sid=" + sid[as] }), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

describe("board snapshot API wiring", () => {
  it("mounts the routes behind the session gate and adds the client route", async () => {
    const api = readFileSync(new URL("./api.mjs", import.meta.url), "utf8");
    expect(api.indexOf("mountBoardReports(app")).toBeGreaterThan(api.indexOf("app.use(\"/api\""));
    expect(routes).toContain("board-reports");
    expect((await call("board-snapshots")).status).toBe(401);
    expect((await call("board-snapshots", { as: "auditor" })).status).toBe(403);
    expect((await call("board-snapshots/draft?period=" + periodKeys(new Date().toISOString().slice(0, 10)).month, { as: "auditor" })).status).toBe(403);
  });

  it("seals the current month as admin and serves it to staff only", async () => {
    const month = periodKeys(new Date().toISOString().slice(0, 10)).month;
    const draft = await (await call("board-snapshots/draft?period=" + month, { as: "editor" })).json();
    expect(draft.candidates.map(c => c.id)).toContain("treatment:r1");
    expect((await call("board-snapshots", { as: "editor", body: { period: month } })).status).toBe(403);
    const sealed = await call("board-snapshots", { as: "admin", body: { period: month, summary: "Synthetic board summary" } });
    expect(sealed.status).toBe(201);
    const { id } = await sealed.json();
    expect(id).toBe(snapshotId(month));
    expect(bucket(SNAPSHOT_KIND).get(id).__lookup).toBe(id);
    expect(bucket(INDEX_KIND).has(id)).toBe(true);
    expect((await call("board-snapshots", { as: "admin", body: { period: month } })).status).toBe(409);
    const opened = await (await call("board-snapshots/" + id, { as: "viewer" })).json();
    expect(opened).toMatchObject({ integrity: "verified", canRecord: false });
    expect((await call("board-snapshots/" + id, { as: "auditor" })).status).toBe(403);
    expect((await call("board-snapshots/" + id + "/export?format=slides", { as: "auditor" })).status).toBe(403);
    const list = await (await call("board-snapshots", { as: "viewer" })).json();
    expect(list.items.map(i => i.id)).toEqual([id]);
    // Sealed payloads never reach the generic record route.
    expect((await call("data/" + SNAPSHOT_KIND, { as: "admin" })).status).toBe(404);
    expect((await call("data/" + SNAPSHOT_KIND, { as: "admin", body: { title: "x" } })).status).toBe(404);
  });
});
