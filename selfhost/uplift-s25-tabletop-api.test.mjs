import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { testAddress } from "./test-address.mjs";
import { routes } from "./model.mjs";

const records = new Map(), sessions = new Map();
const db = {
  async list(kind) { return [...(records.get(kind)?.values() || [])].map(r => structuredClone(r)); },
  async lockRecord(kind, id) { const r = records.get(kind)?.get(id); return r ? structuredClone(r) : null; },
  async put(kind, data, id = randomUUID()) {
    if (!records.has(kind)) records.set(kind, new Map());
    records.get(kind).set(id, { ...structuredClone(data), id, updated: new Date() });
    return id;
  },
  async removeRecord(kind, id) { records.get(kind)?.delete(id); },
  async recall(kind, id) { if (kind === "session") return sessions.get(id); },
  transaction: work => work(db),
  withCollectionLock: work => work(db),
};
vi.mock("./db.mjs", () => ({
  tenant: randomUUID(), initialize: async () => ({}), repository: () => db,
  secret: () => randomUUID(), tx: work => work({ query: async (_, args) => ({ rows: [await db.lockRecord(...args)] }) }),
}));
vi.mock("./runtime.mjs", () => ({ collectorContext: () => ({ github: async () => [true, true], canary: async () => true }) }));
vi.mock("./storage.mjs", () => ({ check: async () => {}, download: async () => null, upload: async () => {} }));
vi.mock("./auth.mjs", async original => ({ ...await original(), roleFor: async (_, store, email) => email.split("@")[0].replace(/\d+$/, "") }));

let app, origin, server;
const cookies = {};
beforeAll(async () => {
  server = createServer((req, res) => app(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  vi.stubEnv("PUBLIC_ORIGIN", origin);
  vi.stubEnv("SSO_PROVIDER", "local");
  vi.stubEnv("SAMPLE_WORKSPACE", "off");
  vi.stubEnv("ADMIN_HASH", ["s1", randomBytes(16).toString("hex"), randomBytes(32).toString("hex")].join(":"));
  for (const who of ["admin", "editor", "editor2", "viewer", "auditor", "guest"]) {
    const id = randomUUID();
    sessions.set(id, { email: testAddress(who) });
    cookies[who] = "sid=" + id;
  }
  app = await (await import("./api.mjs")).createApi();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise(resolve => server.close(resolve));
});
beforeEach(() => records.clear());

async function call(who, url, body, status = 200) {
  const response = await fetch(origin + "/api/" + url, {
    method: body ? "POST" : "GET", headers: { origin, cookie: cookies[who], "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (Array.isArray(status)) expect(status, who + " " + url).toContain(response.status);
  else expect(response.status, who + " " + url).toBe(status);
  return response.headers.get("content-type")?.includes("json") ? response.json() : response.text();
}
const begin = (who = "editor", body = {}) => call(who, "tabletop/runs", { scenario: "ransomware", mode: "facilitated",
  participants: [{ name: "Sam Rivera", role: "Incident lead" }], ...body });
const decide = (who, id, step, choice, status) => call(who, "tabletop/runs/" + id + "/respond", { step, choice, discussion: "Synthetic note" }, status);

it("adds the tabletop route to the SPA crawl list", () => {
  expect(routes).toContain("tabletop");
});

it("enforces roles on the library, runs and generic record routes", async () => {
  const library = await call("viewer", "tabletop/scenarios");
  expect(library.canStart).toBe(false);
  expect(library.scenarios.length).toBeGreaterThanOrEqual(4);
  for (const who of ["auditor", "guest"]) {
    await call(who, "tabletop/scenarios", undefined, 403);
    await call(who, "tabletop/runs", undefined, 403);
  }
  await call("viewer", "tabletop/runs", { scenario: "ransomware" }, 403);
  const { run } = await begin();
  await call("auditor", "tabletop/runs/" + run.id, undefined, 403);
  // Run rows are written only through the dedicated routes.
  await call("editor", "data/tabletop-runs", undefined, [403, 404]);
  await call("editor", "data/tabletop-runs", { title: "forged" }, [403, 404]);
  await call("editor", "data/tabletop-responses", { run: run.id, stepIndex: 0, points: 10 }, [403, 404]);
  expect(records.get("tabletop-runs").size).toBe(1);
});

it("runs a facilitated exercise end to end, resumes it, and tracks assigned follow up", async () => {
  const started = await begin();
  const id = started.run.id;
  expect(started.canAct).toBe(true);
  expect(started.run.steps[0].facilitator.length).toBeGreaterThan(0);
  expect(JSON.stringify(started.run.steps[0])).not.toContain("quality");

  // A follower sees the open step without prompts or controls, and cannot move it on.
  const follower = await call("viewer", "tabletop/runs/" + id);
  expect(follower.canAct).toBe(false);
  expect(follower.run.steps[0].facilitator).toEqual([]);
  await decide("viewer", id, 0, "declare", 403);
  await decide("editor2", id, 0, "declare", 403);

  await decide("editor", id, 0, "declare");
  await decide("editor", id, 0, "declare", 409); // retried request for an answered step
  const paused = await call("editor", "tabletop/runs/" + id + "/pause", { step: 1 });
  expect(paused.run.status).toBe("Paused");
  await decide("editor", id, 1, "segment", 409);
  // Resume from another session: the run is read back from storage.
  const reopened = await call("editor", "tabletop/runs/" + id);
  expect(reopened.run).toMatchObject({ status: "Paused", step: 1 });
  expect(reopened.run.steps[0].state).toBe("answered");
  await call("editor", "tabletop/runs/" + id + "/resume", { step: 1 });
  const extended = await call("admin", "tabletop/runs/" + id + "/extend", { step: 1, seconds: 60 });
  expect(extended.run.steps[1].limitSeconds).toBe(300);
  await decide("editor", id, 1, "shutdown");
  await decide("editor", id, 2, "pay");
  const done = await decide("admin", id, 3, "staged");
  expect(done.run.status).toBe("Completed");
  expect(done.run.score).toMatchObject({ earned: 25, max: 40 });
  expect(done.findings.map(f => f.key)).toEqual(["demand", "scope"]);
  expect(records.get("tabletop-responses").size).toBe(4);

  await call("viewer", "tabletop/runs/" + id + "/actions", { finding: "demand", owner: "cfo@example.test", due: "2027-01-15" }, 403);
  const assigned = await call("editor2", "tabletop/runs/" + id + "/actions", { finding: "demand", owner: "cfo@example.test", due: "2027-01-15" });
  await call("editor", "tabletop/runs/" + id + "/actions", { finding: "demand", owner: "cfo@example.test", due: "2027-01-15" }, 409);
  expect(assigned.tracking).toMatchObject({ open: 1, overdue: 0 });
  const action = records.get("actions").get(assigned.id);
  expect(action).toMatchObject({ tabletop: id, Status: "Open", Owner: "cfo@example.test", tabletopFinding: "demand" });

  // The action is an ordinary Remediation row: closing it in Remediation updates tracking.
  await call("editor", "remediation/" + assigned.id + "/close", { note: "Procedure published" });
  const after = await call("viewer", "tabletop/runs/" + id);
  expect(after.tracking).toMatchObject({ open: 0, closed: 1 });

  await call("editor2", "tabletop/runs/" + id + "/signoff", { summary: "x" }, 403);
  const signed = await call("editor", "tabletop/runs/" + id + "/signoff", { summary: "Containment was strong; payment decisions need a procedure." });
  expect(signed.run.signedOffBy).toBe(testAddress("editor"));

  const report = await call("viewer", "tabletop/runs/" + id + "/report.md");
  expect(report).toContain("# After-action report");
  expect(report).toContain("Score: 25 of 40");
  expect(report).toContain("Sam Rivera");
  expect(report).toMatch(/ransom decision procedure/);

  const list = await call("viewer", "tabletop/runs");
  expect(list.runs[0]).toMatchObject({ id, status: "Completed", progress: "4/4", signedOff: true, openActions: 0 });
  const events = [...records.get("events").values()].filter(e => e.kind === "tabletop-runs").map(e => e.action);
  expect(events).toEqual(expect.arrayContaining(["create", "respond", "pause", "resume", "extend", "assign", "signoff"]));
});

it("rejects malformed requests and refuses reports for open runs", async () => {
  await call("editor", "tabletop/runs", { scenario: "missing" }, 400);
  await call("editor", "tabletop/runs/not-a-uuid", undefined, 404);
  await call("editor", "tabletop/runs/" + randomUUID(), undefined, 404);
  const { run } = await begin("editor", { mode: "self", participants: [] });
  await call("editor", "tabletop/runs/" + run.id + "/teleport", {}, 404);
  await call("editor", "tabletop/runs/" + run.id + "/extend", { step: 0, seconds: 60 }, 409);
  await call("editor", "tabletop/runs/" + run.id + "/respond", { step: 0, choice: null, timedOut: true }, 400);
  await call("editor", "tabletop/runs/" + run.id + "/report.md", undefined, 409);
  await call("editor", "tabletop/runs/" + run.id + "/actions", { finding: "custom", title: "x", owner: "o", due: "2027-01-01" }, 409);
  await call("editor", "tabletop/runs/" + run.id + "/abandon", { reason: "Room booked over" });
  const md = await call("editor", "tabletop/runs/" + run.id + "/report.md");
  expect(md).toContain("Status: Abandoned");
});

it("detects tampering with the stored scenario copy", async () => {
  const { run } = await begin();
  const stored = records.get("tabletop-runs").get(run.id);
  stored.scenario.steps[0].choices[2].quality = "best";
  const opened = await call("editor", "tabletop/runs/" + run.id);
  expect(opened.run.integrity).toBe("mismatch");
  await decide("editor", run.id, 0, "restart", 409);
});
