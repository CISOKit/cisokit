/**
 * Vendor exposure and contract routes on the real Express app over loopback:
 * role checks, revision conflicts, history and events, generic edits keeping
 * the new details, decisions, findings and escalation into the Risk Register.
 * Persistence, identity and storage are synthetic fixtures.
 */
import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { testAddress } from "./test-address.mjs";

const tenant = randomUUID(), key = randomBytes(32), rows = new Map(), sessions = new Map();
const bucket = kind => rows.get(kind) ?? rows.set(kind, new Map()).get(kind);
const db = {
  reserveLogin: async () => true,
  resetLogin: async () => {},
  list: async kind => [...bucket(kind).values()],
  lockRecord: async (kind, id) => bucket(kind).get(id) ?? null,
  put: async (kind, data, id = randomUUID()) => { bucket(kind).set(id, { ...data, id, updated: new Date() }); return id; },
  removeRecord: async (kind, id) => bucket(kind).delete(id),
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
vi.mock("./storage.mjs", () => ({ check: async () => {}, inspect: async () => null, upload: async () => {}, download: async () => Buffer.alloc(0) }));
vi.mock("./auth.mjs", async original => ({ ...await original(), roleFor: async (env, store, email) => email.split("@")[0] }));

let server, app, apiBase, origin;
const roles = ["operator", "admin", "editor", "viewer", "auditor", "guest"];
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
  await db.remember("session", sid.operator, { local: true });
  for (const role of roles.slice(1)) await db.remember("session", sid[role], { email: testAddress(role) });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve => server.close(resolve));
});
async function call(path, { body, as = "operator", status = 200 } = {}) {
  const response = await fetch(apiBase + path, { method: body === undefined ? "GET" : "POST",
    headers: { origin, cookie: "sid=" + sid[as], "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  expect(response.status, path).toBe(status);
  const type = response.headers.get("content-type") || "";
  return type.includes("json") ? response.json() : type.includes("csv") ? response.text() : null;
}
const vendorBody = (extra = {}) => ({ title: "Synthetic Payroll Co", Owner: testAddress("owner"), "Contact email": testAddress("supplier"),
  Tier: "High", Decision: "Pending", "Review date": "", ...extra });
const events = action => [...bucket("events").values()].filter(e => e.kind === "vendors" && e.action === action);

describe("vendor exposure routes", () => {
  it("names a role check on every route and mounts after the session gate", () => {
    const api = readFileSync(new URL("./api.mjs", import.meta.url), "utf8").replace(/\r/g, "");
    const gate = api.indexOf("app.use((req, res, next) => (req.user ? next() : res.sendStatus(401)))");
    expect(gate).toBeGreaterThan(0);
    expect(api.indexOf("mountVendorExposure(app")).toBeGreaterThan(gate);
    const source = readFileSync(new URL("./uplift/vendors/routes.mjs", import.meta.url), "utf8").replace(/\r/g, "");
    const found = [...source.matchAll(/app\.(get|post|put|patch|delete|all)\(\s*"([^"]+)"/g)];
    expect(found.map(m => m[1] + " " + m[2]).sort()).toEqual([
      "get /api/vendors/:id/workspace", "get /api/vendors/deadlines.csv", "get /api/vendors/portfolio",
      "post /api/vendors/:id/contract", "post /api/vendors/:id/decision", "post /api/vendors/:id/exposure",
      "post /api/vendors/:id/findings", "post /api/vendors/:id/findings/:fid", "post /api/vendors/:id/findings/:fid/escalate",
      "post /api/vendors/:id/renewal"]);
    for (const m of found) expect(source.slice(m.index, m.index + 90), m[2]).toMatch(m[1] === "get" ? /staffOnly/ : /vendorWriter/);
    expect(source).toMatch(/escalate", vendorWriter, riskWriter/);
  });

  it("limits reads to staff and writes to vendor writers", async () => {
    const { id } = await call("data/vendors", { body: vendorBody() });
    for (const as of ["admin", "editor", "viewer"]) {
      await call("vendors/portfolio", { as });
      await call("vendors/" + id + "/workspace", { as });
    }
    for (const as of ["auditor", "guest"]) {
      await call("vendors/portfolio", { as, status: 403 });
      await call("vendors/" + id + "/workspace", { as, status: 403 });
      await call("vendors/deadlines.csv", { as, status: 403 });
    }
    await call("vendors/" + id + "/exposure", { as: "viewer", body: { revision: null, profile: { dataSensitivity: "Internal" } }, status: 403 });
    await call("vendors/" + id + "/findings", { as: "auditor", body: { revision: null, title: "x", severity: "Low" }, status: 403 });
    await call("vendors/" + randomUUID() + "/workspace", { status: 404 });
    await call("vendors/" + randomUUID() + "/exposure", { body: { revision: null, profile: {} }, status: 404 });
  });

  it("saves exposure and contract with revision checks, history and events, and keeps them through a generic edit", async () => {
    const { id } = await call("data/vendors", { body: vendorBody() });
    const exposure = await call("vendors/" + id + "/exposure", { as: "editor",
      body: { revision: null, profile: { dataSensitivity: "Restricted", systemAccess: "Privileged", replaceability: "Hard", fourthParties: true, services: "Payroll" } } });
    expect(exposure.level).toBe("Severe");
    expect((await call("vendors/" + id + "/exposure", { body: { revision: null, profile: {} }, status: 409 })).code).toBe("stale-vendor");
    expect((await call("vendors/" + id + "/contract", { body: { revision: exposure.revision, contract: { start: "2026-05-01", end: "2026-01-01" } }, status: 400 })).code).toBe("contract-order");
    const end = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
    const contract = await call("vendors/" + id + "/contract", { as: "editor",
      body: { revision: exposure.revision, contract: { start: "2025-01-01", end, noticeDays: 30, autoRenews: false, annualValue: 24000, owner: testAddress("buyer") } } });
    expect(contract.status).toBe("Notice due soon");
    expect([...bucket("history").values()].filter(h => h.kind === "vendors")).toHaveLength(2);
    expect(events("exposure")).toHaveLength(1);
    expect(events("contract")[0]).toMatchObject({ actor: testAddress("editor"), detail: "Contract ends " + end });
    // A generic edit of the vendor form must not drop the new details.
    await call("data/vendors", { as: "editor", body: vendorBody({ id, Tier: "Critical" }) });
    const ws = await call("vendors/" + id + "/workspace", { as: "viewer" });
    expect(ws.vendor.tier).toBe("Critical");
    expect(ws.revision).toBe(contract.revision);
    expect(ws.exposure).toMatchObject({ level: "Severe", profile: { services: "Payroll", by: testAddress("editor") } });
    expect(ws.contract).toMatchObject({ status: "Notice due soon", details: { annualValue: 24000, noticeDays: 30 } });
    expect(ws.deadlines.map(d => d.kind)).toEqual(["Notice deadline", "Contract end"]);
    const portfolio = await call("vendors/portfolio", { as: "viewer" });
    expect(portfolio.matrix.cells["Critical|Severe"].map(v => v.id)).toEqual([id]);
    expect(portfolio.counts).toMatchObject({ vendors: 1, severe: 1, contractsDue: 1 });
    const csv = await call("vendors/deadlines.csv", { as: "viewer" });
    expect(csv).toContain('"Synthetic Payroll Co","Notice deadline"');
  });

  it("records renewals that move the contract term and plans that end it", async () => {
    const { id } = await call("data/vendors", { body: vendorBody() });
    let { revision } = await call("vendors/" + id + "/contract", { body: { revision: null, contract: { start: "2025-01-01", end: "2026-01-31", noticeDays: 30 } } });
    expect((await call("vendors/" + id + "/renewal", { body: { revision, outcome: "Renewed", newEnd: "2025-12-01" }, status: 400 })).code).toBe("renewal-end");
    ({ revision } = await call("vendors/" + id + "/renewal", { as: "editor", body: { revision, outcome: "Renewed", newEnd: "2099-01-31", note: "Two year term" } }));
    let ws = await call("vendors/" + id + "/workspace");
    expect(ws.contract.details).toMatchObject({ start: "2026-01-31", end: "2099-01-31" });
    expect(ws.renewals[0]).toMatchObject({ outcome: "Renewed", previousEnd: "2026-01-31", newEnd: "2099-01-31", by: testAddress("editor") });
    expect(ws.contract.status).toBe("Active");
    expect((await call("vendors/" + id + "/renewal", { body: { revision, outcome: "Not renewing" }, status: 400 })).code).toBe("renewal-note");
    await call("vendors/" + id + "/renewal", { body: { revision, outcome: "Not renewing", note: "Moving to an internal tool" } });
    ws = await call("vendors/" + id + "/workspace");
    expect(ws.contract).toMatchObject({ status: "Ending", pending: "Not renewing" });
    expect(ws.renewals.map(r => r.outcome)).toEqual(["Not renewing", "Renewed"]);
    expect(events("renewal")).toHaveLength(2);
  });

  it("tracks findings, blocks unconditional approval and records decisions into the questionnaire state", async () => {
    const { id } = await call("data/vendors", { body: vendorBody() });
    expect((await call("vendors/" + id + "/findings", { body: { revision: null, title: "", severity: "High" }, status: 400 })).code).toBe("invalid-finding");
    let { revision, finding } = await call("vendors/" + id + "/findings", { as: "editor",
      body: { revision: null, title: "Shared admin account", severity: "High", source: "Questionnaire", detail: "Synthetic answer", due: "2000-01-01" } });
    let ws = await call("vendors/" + id + "/workspace");
    expect(ws.findings[0]).toMatchObject({ id: finding, status: "Open", overdue: true, createdBy: testAddress("editor") });
    expect((await call("vendors/" + id + "/decision", { body: { revision, decision: "Approved", rationale: "Looks fine" }, status: 400 })).code).toBe("open-findings");
    ({ revision } = await call("vendors/" + id + "/decision", { body: { revision, decision: "Approved with conditions",
      rationale: "Needed for payroll", conditions: "Named admin accounts within 60 days", nextReview: "2099-03-01" } }));
    const stored = bucket("vendors").get(id);
    expect(stored).toMatchObject({ Decision: "Approved", "Review date": "2099-03-01", "Questionnaire status": "Not sent" });
    expect((await call("vendors/" + id + "/findings/" + finding, { body: { revision, status: "Resolved" }, status: 400 })).code).toBe("finding-note");
    ({ revision } = await call("vendors/" + id + "/findings/" + finding, { body: { revision, status: "Resolved", note: "Supplier sent named account list" } }));
    await call("vendors/" + id + "/findings/" + randomUUID(), { body: { revision, status: "Open" }, status: 404 });
    ws = await call("vendors/" + id + "/workspace");
    expect(ws.findings[0]).toMatchObject({ status: "Resolved", open: false, updates: [{ from: "Open", to: "Resolved", note: "Supplier sent named account list" }] });
    expect(ws.decisions[0]).toMatchObject({ decision: "Approved with conditions", conditions: "Named admin accounts within 60 days" });
    // With the serious finding resolved, an unconditional approval is allowed.
    await call("vendors/" + id + "/decision", { body: { revision, decision: "Approved", rationale: "Conditions met" } });
    expect(ws.timeline.map(t => t.action)).toEqual(expect.arrayContaining(["finding", "decision", "finding-resolved"]));
  });

  it("stamps the decision as reviewed once every answer in the latest round is accepted", async () => {
    const { id } = await call("data/vendors", { body: vendorBody() });
    const vendor = bucket("vendors").get(id);
    bucket("vendors").set(id, { ...vendor, rounds: [{ number: 1, opened: "2026-01-01T00:00:00Z", items: [{ question: "q", answer: "a", comment: "", evidence: "", status: "Accepted" }] }] });
    await call("vendors/" + id + "/decision", { body: { revision: null, decision: "Rejected", rationale: "Data stays outside approved regions" } });
    expect(bucket("vendors").get(id)).toMatchObject({ Decision: "Rejected", "Questionnaire status": "Reviewed" });
    expect(bucket("vendors").get(id).reviewedAt).toBeTruthy();
    const ws = await call("vendors/" + id + "/workspace");
    expect(ws.assessments[0]).toMatchObject({ number: 1, accepted: 1, decisions: [{ decision: "Rejected" }] });
  });

  it("escalates a finding into the Risk Register once, with a durable link both ways", async () => {
    const { id } = await call("data/vendors", { body: vendorBody({ Tier: "" }) });
    let { revision, finding } = await call("vendors/" + id + "/findings", { body: { revision: null, title: "No breach notice clause", severity: "Medium", source: "Contract review", due: "2099-02-01" } });
    // Without a tier or exposure, the impact must be chosen.
    expect((await call("vendors/" + id + "/findings/" + finding + "/escalate", { body: { revision }, status: 400 })).code).toBe("impact-required");
    expect((await call("vendors/" + id + "/findings/" + finding + "/escalate", { body: { revision, impact: "Huge" }, status: 400 })).code).toBe("invalid-escalation");
    await call("vendors/" + id + "/findings/" + finding + "/escalate", { as: "viewer", body: { revision, impact: "High" }, status: 403 });
    const escalated = await call("vendors/" + id + "/findings/" + finding + "/escalate", { as: "editor", body: { revision, impact: "High", owner: testAddress("risk") } });
    const risk = bucket("risks").get(escalated.risk);
    expect(risk).toMatchObject({ title: "No breach notice clause (Synthetic Payroll Co)", Likelihood: "Medium", Impact: "High", Owner: testAddress("risk"),
      Category: "Third party", "Risk source": "Vendor review", vendor: id, vendorFinding: finding, createdBy: testAddress("editor"), "Remediation due date": "2099-02-01" });
    expect(risk.revision).toBeTruthy();
    expect([...bucket("events").values()].filter(e => e.kind === "risks" && e.action === "create" && e.record === escalated.risk)).toHaveLength(1);
    // The new risk reads through the register and survives a generic edit with its vendor link.
    const listed = (await call("data/risks", { as: "viewer" })).find(r => r.id === escalated.risk);
    expect(listed).toBeTruthy();
    await call("data/risks", { body: { ...Object.fromEntries(Object.entries(risk).filter(([k]) => !["updated"].includes(k))), id: escalated.risk, Likelihood: "High", expectedRevision: risk.revision } });
    expect(bucket("risks").get(escalated.risk)).toMatchObject({ Likelihood: "High", vendor: id, vendorFinding: finding });
    // A second escalation of the same finding points at the existing risk.
    const again = await call("vendors/" + id + "/findings/" + finding + "/escalate", { body: { revision: escalated.revision, impact: "High" }, status: 409 });
    expect(again).toMatchObject({ code: "already-escalated", fix: { href: "/risks?risk=" + escalated.risk } });
    const ws = await call("vendors/" + id + "/workspace", { as: "viewer" });
    expect(ws.findings[0]).toMatchObject({ riskId: escalated.risk, escalatedBy: testAddress("editor"), risk: { id: escalated.risk } });
    expect(ws.risks).toEqual([expect.objectContaining({ id: escalated.risk, finding, likelihood: "High", impact: "High" })]);
    expect((await call("vendors/portfolio")).counts.escalated).toBe(1);
    // A closed finding cannot be escalated.
    ({ revision } = await call("vendors/" + id + "/findings/" + finding, { body: { revision: escalated.revision, status: "Accepted", note: "Tracked in the register" } }));
    expect((await call("vendors/" + id + "/findings/" + finding + "/escalate", { body: { revision, impact: "High" }, status: 409 })).code).toBe("finding-closed");
  });

  it("derives escalation scores from the finding, tier and exposure when none are chosen", async () => {
    const { id } = await call("data/vendors", { body: vendorBody({ Tier: "Critical" }) });
    let { revision } = await call("vendors/" + id + "/exposure", { body: { revision: null, profile: { dataSensitivity: "Internal", systemAccess: "None" } } });
    let finding;
    ({ revision, finding } = await call("vendors/" + id + "/findings", { body: { revision, title: "Stale pen test", severity: "Low" } }));
    const { risk } = await call("vendors/" + id + "/findings/" + finding + "/escalate", { body: { revision } });
    expect(bucket("risks").get(risk)).toMatchObject({ Likelihood: "Low", Impact: "Very High", Owner: testAddress("owner"), Priority: "Low" });
  });
});
