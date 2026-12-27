import { beforeAll, beforeEach, afterAll, it, expect, vi } from "vitest";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { testAddress } from "./test-address.mjs";

const rows = new Map(), sessions = new Map(), key = randomBytes(32);
const bucket = kind => rows.get(kind) ?? rows.set(kind, new Map()).get(kind);
const db = {
  list: async kind => [...bucket(kind).values()],
  lockRecord: async (kind, id) => structuredClone(bucket(kind).get(id)),
  put: async (kind, data, id = randomUUID()) => {
    bucket(kind).set(id, { ...data, id, updated: new Date() });
    return id;
  },
  transaction: async work => work(db),
  recall: async (_, sid) => sessions.get(sid),
};
vi.mock("./db.mjs", () => ({
  tenant: randomUUID(), secret: () => randomUUID(),
  initialize: async () => ({ version: 1, key, keys: new Map([[1, key]]) }), repository: () => db,
  tx: async work => work({ query: async () => ({ rows: [] }) }),
  auditDelivery: () => ({ failed: 0, dropped: 0 }), emitInstanceAudit: () => {},
}));
vi.mock("./runtime.mjs", () => ({ collectorContext: () => ({}) }));
vi.mock("./monitor.mjs", () => ({ collect: async () => {} }));
vi.mock("./storage.mjs", () => ({
  check: async () => {}, inspect: async () => null, upload: vi.fn(), download: vi.fn(),
}));
vi.mock("./auth.mjs", async original => ({
  ...await original(), roleFor: async (_, __, email) => email.split("@")[0],
}));

let server, app, origin;
beforeAll(async () => {
  server = createServer((req, res) => app(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  vi.stubEnv("PUBLIC_ORIGIN", origin);
  vi.stubEnv("SAMPLE_WORKSPACE", "off");
  vi.stubEnv("SSO_PROVIDER", "local");
  vi.stubEnv("ADMIN_HASH", ["s1", randomBytes(16).toString("hex"), randomBytes(32).toString("hex")].join(":"));
  for (const role of ["auditor", "guest", "editor", "viewer"]) sessions.set(role, { email: testAddress(role) });
  sessions.set("admin", { local: true });
  app = await (await import("./api.mjs")).createApi();
});
beforeEach(async () => {
  rows.clear();
  await db.put("controls", { title: "Private title", Owner: "Private owner", "Test result": "Failed" });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise(resolve => server.close(resolve));
});

const path = "insurer-links";
const input = { days: 7, summaries: { operations: 0 } };
const call = (route, body, role = "admin", source = origin) => fetch(origin + "/api/" + route, {
  method: body ? "POST" : "GET", body: JSON.stringify(body),
  headers: { origin: source, "content-type": "application/json", cookie: "sid=" + role },
});
const read = token => call("public/insurer-readiness", { token }, "anonymous");
async function issue() {
  const response = await call(path, input);
  expect(response.status).toBe(201);
  const { link, url } = await response.json();
  expect(new URL(url).pathname).toBe("/insurer-readiness");
  return { id: link.id, token: new URL(url).hash.slice(1) };
}

it("enforces admin, origin and generic record restrictions", async () => {
  for (const role of ["anonymous", "guest", "auditor", "viewer", "editor"]) {
    for (const [route, body] of [[path], [path + "/preview"], [path, input], [path + "/" + randomUUID() + "/revoke", {}]]) {
      expect([401, 403]).toContain((await call(route, body, role)).status);
    }
  }
  expect((await call(path, input, "admin", "https://example.invalid")).status).toBe(403);
  expect((await call("data/" + path)).status).toBe(404);
  expect(bucket(path).size).toBe(0);
});

it("rejects empty, private, stale and out-of-policy requests", async () => {
  const preview = await (await call(path + "/preview")).json();
  expect(preview.summaries.operations).toBe(0);
  expect(JSON.stringify(preview)).not.toContain("Private");
  for (const body of [{ ...input, days: 365 }, { ...input, summaries: {} },
    { ...input, summaries: { operations: 0, evidence: 2 } }])
    expect((await call(path, body)).status).toBe(400);
  bucket("controls").clear();
  expect((await call(path, input)).status).toBe(409);
  expect(bucket(path).size).toBe(0);
});

it("freezes only selected values, logs access and blocks replay after revocation", async () => {
  const { id, token } = await issue();
  const stored = bucket(path).get(id);
  expect(stored.digest === createHash("sha256").update(token).digest("hex")).toBe(true);
  expect(JSON.stringify([...rows.values()].flatMap(map => [...map.values()])).includes(token.split(".")[1])).toBe(false);
  expect(stored.expiresAt - stored.createdAt).toBe(7 * 86400000);
  bucket("controls").clear();
  stored.summaries.internal = "Private";
  const response = await read(token);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ createdAt: stored.createdAt, expiresAt: stored.expiresAt,
    summaries: { operations: 0 }, disclaimer: expect.stringContaining("insurance") });
  const list = await (await call(path)).json();
  expect(list.links[0]).toMatchObject({ views: 1, status: "Active", lastViewed: expect.any(Number) });
  expect(JSON.stringify(list).includes(stored.digest)).toBe(false);
  expect((await call(path + "/" + id + "/revoke", {})).status).toBe(200);
  expect((await read(token)).status).toBe(404);
  expect((await db.list("events")).filter(e => e.kind === path).map(e => e.action)).toEqual(["create", "view", "revoke"]);
});

it("withholds the snapshot if the access event cannot be written", async () => {
  const { token } = await issue();
  const put = db.put;
  const spy = vi.spyOn(db, "put").mockImplementation(async (kind, data, id) => {
    if (kind === "events" && data.action === "view") throw new Error("Audit unavailable");
    return put(kind, data, id);
  });
  try {
    const response = await read(token);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Request failed" });
  } finally {
    spy.mockRestore();
  }
});

it("denies malformed, incorrect and expired tokens without recording a view", async () => {
  const { id, token } = await issue();
  for (const value of ["", id, id + "." + randomBytes(32).toString("base64url")])
    expect((await read(value)).status).toBe(404);
  bucket(path).get(id).expiresAt = Date.now();
  expect((await read(token)).status).toBe(404);
  expect(bucket(path).get(id).views).toBe(0);
});
