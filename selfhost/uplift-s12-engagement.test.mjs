/**
 * Audit engagement management: scope, milestones, the request board,
 * deadlines, bottlenecks, sampled versions, discussion, withdrawal and
 * verified closure. Pure rules first, then the real Express routes on
 * loopback. Persistence, identity and storage are synthetic fixtures.
 */
import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { seal, open } from "./crypto.mjs";
import { testAddress } from "./test-address.mjs";
import { readZip } from "./audit-pack.mjs";
import {
  STAGES, addDays, boardRows, bottlenecks, buildBoard, closureBlockers, closureRecord, milestoneStrip,
  normalizeEngagement, requestCard, sampledVersion, scopeControls, stageOf, verifyClosure,
} from "./uplift/audits/engagement.mjs";
import { countdown, filterCards, milestoneCountdown, versionLabel } from "../src/selfhost/uplift/audits/client.ts";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const today = "2026-06-15";
const controls = [{ id: "c1", title: "Backups", Owner: "ops@example.test" }, { id: "c2", title: "Access reviews", Owner: "iam@example.test" }];

describe("engagement rules", () => {
  it("maps every status to one board stage and treats unknown values as requested", () => {
    expect(STAGES.map(s => s.key)).toEqual(["requested", "revision", "review", "accepted", "withdrawn"]);
    expect(["Open", "Returned", "Responded", "Accepted", "approved", "Withdrawn", "Odd", undefined].map(s => stageOf({ Status: s })))
      .toEqual(["requested", "revision", "review", "accepted", "accepted", "withdrawn", "requested", "requested"]);
  });

  it("validates scope controls, ordered milestones and the response window", () => {
    const audit = { Control: "c1" };
    expect(normalizeEngagement({ controls: ["c1", "c2", "c2"], milestones: { kickoff: "2026-01-05", reportDue: "2026-03-01" }, lead: " Lead ", responseDays: 10 }, { controls, audit }))
      .toEqual({ value: { controls: ["c2"], milestones: { kickoff: "2026-01-05", reportDue: "2026-03-01" }, lead: "Lead", objectives: "", responseDays: 10 } });
    expect(normalizeEngagement({ controls: ["nope"] }, { controls, audit }).error.code).toBe("unknown-control");
    expect(normalizeEngagement({ milestones: { kickoff: "2026-02-30" } }, { controls, audit }).error.code).toBe("invalid-milestones");
    expect(normalizeEngagement({ milestones: { kickoff: "2026-03-01", fieldworkStart: "2026-02-01" } }, { controls, audit }).error.code).toBe("milestone-order");
    expect(normalizeEngagement({ responseDays: 0 }, { controls, audit }).error.code).toBe("invalid-response-days");
    expect(normalizeEngagement({ responseDays: 2.5 }, { controls, audit }).error.code).toBe("invalid-response-days");
    expect(normalizeEngagement(null).error.code).toBe("invalid-plan");
    expect(scopeControls({ Control: "c1", engagement: { controls: ["c2", "c1"] } })).toEqual(["c1", "c2"]);
  });

  it("pins sampled requests to the drawn version and reports a newer vault version", () => {
    const file = { id: "e1", title: "Backup log", object: "o2", digest: "d2", uploadedAt: "2026-05-01T00:00:00Z" };
    const history = [{ kind: "evidence-vault", previous: { id: "e1", object: "o1", digest: "d1", uploadedAt: "2026-01-01T00:00:00Z" } }];
    const samples = [{ id: "s1", seed: "ab".repeat(16), selectedVersions: [{ id: "e1", version: 1, sha256: "d1", uploadedAt: "2026-01-01T00:00:00Z", form: "file" }] }];
    const pinned = sampledVersion({ evidenceId: "e1", objectId: "o1", evidenceDigest: "d1", sample: "s1" }, { samples, vault: [file], history });
    expect(pinned).toMatchObject({ version: 1, sha256: "d1", source: "sampled", currentVersion: 2, newerVersion: true, seed: "ab".repeat(16) });
    expect(sampledVersion({ evidenceId: "e1", objectId: "o2", evidenceDigest: "d2" }, { vault: [file], history }))
      .toMatchObject({ version: 2, source: "linked", newerVersion: false });
    expect(sampledVersion({ Status: "Open" }, {})).toBeNull();
    expect(versionLabel(pinned)).toBe("Sampled version 1 file");
    expect(versionLabel(null)).toBe("No sealed file yet");
  });

  it("flags overdue, due soon and idle work and ranks owners by severity", () => {
    const audit = { id: "a1", Control: "c1" };
    const rows = [
      { id: "r1", title: "Late", Status: "Open", "Due date": "2026-06-01", updated: "2026-05-01T00:00:00Z" },
      { id: "r2", title: "Soon", Status: "Returned", "Due date": "2026-06-20", assignee: "iam@example.test", Control: "c2", updated: "2026-06-14T00:00:00Z",
        comments: [{ action: "return", at: "2026-06-14T00:00:00Z", author: "x", role: "auditor", message: "Blurry" }] },
      { id: "r3", title: "Review", Status: "Responded", "Due date": "2026-06-01", updated: "2026-06-14T00:00:00Z" },
      { id: "r4", title: "Done", Status: "Accepted", "Due date": "2026-01-01", updated: "2026-06-14T00:00:00Z" },
    ];
    const cards = rows.map(r => requestCard(r, { audit, controls, today }));
    expect(cards.map(c => [c.overdue, c.dueSoon, c.owner])).toEqual([
      [true, false, "ops@example.test"], [false, true, "iam@example.test"], [true, false, "ops@example.test"], [false, false, "ops@example.test"]]);
    expect(cards[0]).toMatchObject({ daysLeft: -14, idleDays: 45 });
    expect(cards[1].returns).toBe(1);
    const ranked = bottlenecks(cards);
    expect(ranked.map(b => b.owner)).toEqual(["ops@example.test", "Audit reviewers", "iam@example.test"]);
    expect(ranked[0].reasons).toEqual(["1 overdue", "1 idle 10 days or more"]);
    expect(ranked[2].reasons).toEqual(["1 returned for revision"]);
    expect(countdown(-1)).toBe("1 day overdue");
    expect(countdown(0)).toBe("Due today");
    expect(countdown(5)).toBe("Due in 5 days");
    expect(countdown(null)).toBe("No due date");
    expect(filterCards(cards, "access", "").map(c => c.id)).toEqual(["r2"]);
    expect(filterCards(cards, "", "ops@example.test").map(c => c.id)).toEqual(["r1", "r3", "r4"]);
  });

  it("orders milestones with countdowns and names the next one", () => {
    const strip = milestoneStrip({ "Due date": "2026-07-01", engagement: { milestones: { kickoff: "2026-06-01", fieldworkStart: "2026-06-15" } } }, today);
    expect(strip.points.map(p => [p.key, p.state, p.daysLeft])).toEqual([["kickoff", "past", -14], ["fieldworkStart", "today", 0], ["due", "upcoming", 16]]);
    expect(strip.next.key).toBe("fieldworkStart");
    expect(strip.missing).toEqual(["Fieldwork ends", "Report due"]);
    expect(milestoneCountdown(strip.points[0])).toBe("14 days ago");
    expect(milestoneCountdown(strip.points[2])).toBe("In 16 days");
  });

  it("blocks closure until every request is accepted or withdrawn with a sealed digest", () => {
    const audit = { id: "a1" };
    expect(closureBlockers(audit, []).map(b => b.code)).toEqual(["no-requests"]);
    expect(closureBlockers(audit, [{ Status: "Open" }, { Status: "Returned" }, { Status: "Responded" }]).map(b => b.code))
      .toEqual(["open", "returned", "review", "nothing-accepted"]);
    expect(closureBlockers(audit, [{ Status: "Withdrawn" }]).map(b => b.code)).toEqual(["nothing-accepted"]);
    expect(closureBlockers(audit, [{ id: "r", title: "T", Status: "Accepted" }]).map(b => b.code)).toEqual(["unverifiable"]);
    expect(closureBlockers(audit, [{ Status: "Accepted", objectId: "o", evidenceDigest: "a", acceptedDigest: "b" }]).map(b => b.code)).toEqual(["digest-changed"]);
    expect(closureBlockers(audit, [{ Status: "Accepted", objectId: "o", evidenceDigest: "a", acceptedDigest: "a" }, { Status: "Withdrawn" }])).toEqual([]);
    expect(closureBlockers({ closedAt: "x" }, [{ Status: "Accepted", objectId: "o", evidenceDigest: "a" }]).map(b => b.code)).toEqual(["closed"]);
  });

  it("produces a closure record whose digest can be recomputed and detects tampering", () => {
    const record = closureRecord({ id: "a1", title: "Annual", Control: "c1" },
      [{ id: "r2", Status: "Withdrawn", withdrawnBy: "lead" }, { id: "r1", Status: "Accepted", evidenceDigest: "d", acceptedBy: "aud" }],
      { actor: "lead", at: "2026-06-15T00:00:00Z", statement: "Done", verified: 1 });
    expect(record.requests.map(r => r.id)).toEqual(["r1", "r2"]);
    expect(record).toMatchObject({ accepted: 1, withdrawn: 1, verifiedFiles: 1, scope: ["c1"] });
    expect(verifyClosure(record)).toBe(true);
    expect(verifyClosure({ ...record, accepted: 2 })).toBe(false);
    expect(verifyClosure(null)).toBe(false);
  });

  it("exports the board with stage and sampled version columns", () => {
    const board = buildBoard({ id: "a1", title: "A", Control: "c1" }, [{ id: "r1", title: "=SUM(A1)", Status: "Open" }], { controls, today });
    const rows = boardRows(board);
    expect(rows[0]).toContain("Sampled SHA-256");
    expect(rows[1].slice(0, 4)).toEqual(["r1", "=SUM(A1)", "Requested", "Open"]);
    expect(board.progress).toBe(0);
    expect(board.closable.ready).toBe(false);
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });
});

// Real Express routes on loopback. Persistence, storage and collectors are fixtures.
const tenant = randomUUID(), key = randomBytes(32), objects = new Map(), rows = new Map(), sessions = new Map();
const bucket = kind => rows.get(kind) ?? rows.set(kind, new Map()).get(kind);
const db = {
  reserveLogin: async () => true,
  resetLogin: async () => {},
  list: async (kind, email) => [...bucket(kind).values()].filter(r => !email || kind !== "auditor" || r["Auditor email"] === email),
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
vi.mock("./storage.mjs", () => ({
  check: async () => {}, inspect: async () => null,
  upload: async (ring, id, bytes) => objects.set(id, seal(key, [tenant, "objects", id, 1], bytes)),
  download: async (ring, id) => open(key, [tenant, "objects", id, 1], objects.get(id)),
}));
vi.mock("./auth.mjs", async original => ({ ...await original(), roleFor: async (env, store, email) => email.split("@")[0] }));

let server, app, apiBase, origin;
const roles = ["operator", "admin", "editor", "viewer", "auditor"];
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
  rows.clear(); objects.clear(); sessions.clear();
  await db.remember("session", sid.operator, { local: true });
  for (const role of ["admin", "editor", "viewer", "auditor"]) await db.remember("session", sid[role], { email: testAddress(role) });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve => server.close(resolve));
});
async function call(path, { body, as = "operator", status = 200, raw = false } = {}) {
  const response = await fetch(apiBase + path, { method: body === undefined ? "GET" : "POST",
    headers: { origin, cookie: "sid=" + sid[as], "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  expect(response.status, path).toBe(status);
  if (raw) return response;
  const type = response.headers.get("content-type") || "";
  return type.includes("json") ? response.json() : type.includes("csv") ? response.text() : null;
}
const store = (id, bytes) => objects.set(id, seal(key, [tenant, "objects", id, 1], bytes));

async function engagementFixture() {
  const c1 = await db.put("controls", { title: "Encrypted backups", Owner: testAddress("ops") });
  const c2 = await db.put("controls", { title: "Quarterly access review", Owner: testAddress("iam") });
  const bytes = Buffer.from("synthetic backup job log\n");
  store("obj-1", bytes);
  const evidence = await db.put("evidence-vault", { title: "Backup job log", Control: c1, object: "obj-1", digest: sha(bytes), form: "file",
    uploadedAt: "2026-01-10T00:00:00.000Z", uploadedBy: testAddress("uploader"), Owner: testAddress("ops") });
  const { id: audit } = await call("data/audits", { body: { title: "Synthetic annual review", "Auditor email": testAddress("auditor"), Control: c1, Frequency: "Annual", Scope: "Backups and access" } });
  return { c1, c2, audit, evidence, bytes };
}

describe("audit engagement routes", () => {
  it("names a role check on every route and mounts after the session gate", () => {
    const api = readFileSync(new URL("./api.mjs", import.meta.url), "utf8").replace(/\r/g, "");
    const gate = api.indexOf("app.use((req, res, next) => (req.user ? next() : res.sendStatus(401)))");
    expect(gate).toBeGreaterThan(0);
    expect(api.indexOf("mountAuditEngagement(app")).toBeGreaterThan(gate);
    const source = readFileSync(new URL("./uplift/audits/routes.mjs", import.meta.url), "utf8").replace(/\r/g, "");
    const found = [...source.matchAll(/app\.(get|post|put|patch|delete|all)\(\s*"([^"]+)"/g)];
    expect(found.map(m => m[1] + " " + m[2]).sort()).toEqual(["get /api/audits/:id/board", "get /api/audits/:id/board.csv",
      "post /api/audits/:id/engagement", "post /api/audits/:id/requests", "post /api/audits/:id/requests/:rid/plan",
      "post /api/audits/:id/requests/:rid/withdraw", "post /api/audits/:id/verified-close"]);
    for (const m of found) expect(source.slice(m.index, m.index + 90), m[2]).toMatch(m[1] === "get" ? /staffOnly/ : /adminOnly/);
  });

  it("plans scope and milestones with revision checks and keeps them through a generic edit", async () => {
    const { c1, c2, audit } = await engagementFixture();
    const plan = { controls: [c2], lead: testAddress("lead"), objectives: "Annual readiness", responseDays: 7,
      milestones: { kickoff: "2099-01-05", fieldworkStart: "2099-01-12", fieldworkEnd: "2099-02-01", reportDue: "2099-03-01" } };
    await call("audits/" + audit + "/engagement", { as: "editor", body: { ...plan, expectedRevision: null }, status: 403 });
    expect((await call("audits/" + audit + "/engagement", { body: { ...plan, milestones: { kickoff: "2099-02-01", fieldworkStart: "2099-01-01" }, expectedRevision: null }, status: 400 })).code).toBe("milestone-order");
    expect((await call("audits/" + audit + "/engagement", { body: { ...plan, controls: [randomUUID()], expectedRevision: null }, status: 400 })).code).toBe("unknown-control");
    const { revision } = await call("audits/" + audit + "/engagement", { body: { ...plan, expectedRevision: null } });
    expect((await call("audits/" + audit + "/engagement", { body: { ...plan, expectedRevision: null }, status: 409 })).code).toBe("stale-engagement");
    // A generic edit of the audit form must not drop the engagement plan.
    await call("data/audits", { body: { id: audit, title: "Synthetic annual review", "Auditor email": testAddress("auditor"), Control: c1, Frequency: "Annual" } });
    const board = await call("audits/" + audit + "/board", { as: "viewer" });
    expect(board.engagement).toMatchObject({ lead: testAddress("lead"), responseDays: 7, revision, controls: [c2] });
    expect(board.engagement.scope.map(s => [s.title, s.primary])).toEqual([["Encrypted backups", true], ["Quarterly access review", false]]);
    expect(board.deadlines.milestones.next.key).toBe("kickoff");
    await call("audits/" + audit + "/board", { as: "auditor", status: 403 });
    const history = [...bucket("events").values()].filter(e => e.action === "plan");
    expect(history).toHaveLength(1);
  });

  it("runs requests from sampling through discussion, withdrawal, acceptance and verified closure into the pack", async () => {
    const { c1, c2, audit, evidence, bytes } = await engagementFixture();
    await call("audits/" + audit + "/engagement", { body: { controls: [c2], expectedRevision: null, responseDays: 10 } });
    // A reproducible sample pins the drawn version and digest.
    const drawn = await call("audits/" + audit + "/sample", { body: { mode: "files" } });
    expect(drawn.size).toBe(1);
    // Manual request on the second control, then validation and role checks.
    await call("audits/" + audit + "/requests", { as: "editor", body: { title: "Access review export", request: "Q2 sign-off" }, status: 403 });
    expect((await call("audits/" + audit + "/requests", { body: { title: "x", request: "y", control: randomUUID() }, status: 400 })).code).toBe("out-of-scope");
    const { id: manual } = await call("audits/" + audit + "/requests", { body: { title: "Access review export", request: "Q2 reviewer sign-off", control: c2 } });
    let board = await call("audits/" + audit + "/board");
    const sampled = board.stages[0].items.find(c => c.id !== manual);
    expect(sampled.sampled).toMatchObject({ evidenceId: evidence, version: 1, sha256: sha(bytes), source: "sampled", newerVersion: false });
    const manualCard = board.stages[0].items.find(c => c.id === manual);
    expect(manualCard).toMatchObject({ controlTitle: "Quarterly access review", owner: testAddress("iam"), due: addDays(new Date().toISOString().slice(0, 10), 10) });
    expect(board.counts).toMatchObject({ total: 2, requested: 2 });
    // Deadlines and bottlenecks follow the owner and due date set by the lead.
    await call("audits/" + audit + "/requests/" + manual + "/plan", { body: { due: "2000-01-01", assignee: testAddress("reviewer") } });
    await call("audits/" + audit + "/requests/" + manual + "/plan", { body: { control: randomUUID() }, status: 400 });
    board = await call("audits/" + audit + "/board");
    expect(board.counts.overdue).toBe(1);
    expect(board.bottlenecks[0]).toMatchObject({ owner: testAddress("reviewer"), overdue: 1 });
    // Removing a control that requests still use is refused.
    const plan = board.engagement;
    expect((await call("audits/" + audit + "/engagement", { body: { controls: [], expectedRevision: plan.revision }, status: 409 })).code).toBe("control-in-use");
    // Discussion is shared with the board.
    await call("auditor/" + manual + "/comment", { as: "viewer", body: { message: "Export pending from the directory team" } });
    // Closure stays blocked with reasons.
    const blocked = await call("audits/" + audit + "/verified-close", { body: { statement: "Done" }, status: 409 });
    expect(blocked.blockers.map(b => b.code)).toEqual(["open", "nothing-accepted"]);
    // Withdraw the manual request with a reason recorded in the discussion.
    await call("audits/" + audit + "/requests/" + manual + "/withdraw", { as: "editor", body: { reason: "Out of scope" }, status: 403 });
    expect((await call("audits/" + audit + "/requests/" + manual + "/withdraw", { body: {}, status: 400 })).code).toBe("reason-required");
    await call("audits/" + audit + "/requests/" + manual + "/withdraw", { body: { reason: "Covered by the second engagement" } });
    await call("audits/" + audit + "/requests/" + manual + "/withdraw", { body: { reason: "Again" }, status: 409 });
    board = await call("audits/" + audit + "/board");
    const withdrawn = board.stages.find(s => s.key === "withdrawn").items[0];
    expect(withdrawn).toMatchObject({ id: manual, withdrawn: { reason: "Covered by the second engagement" } });
    expect(withdrawn.comments.map(c => c.action)).toEqual(["comment", "withdraw"]);
    expect(board.counts.overdue).toBe(0);
    // A generic edit cannot reopen a withdrawn request.
    await call("data/auditor", { body: { id: manual, title: "Access review export", Audit: audit, "Auditor email": testAddress("auditor"), Status: "Open" }, status: 409 });
    // The owner responds and the auditor accepts the sampled version.
    await call("auditor/" + sampled.id + "/respond", { as: "editor", body: { Response: "Attached job log for the period." } });
    await call("auditor/" + sampled.id + "/accept", { as: "auditor", body: {} });
    board = await call("audits/" + audit + "/board");
    expect(board.progress).toBe(100);
    expect(board.closable).toEqual({ ready: true, blockers: [] });
    // Tampered storage blocks verified closure.
    store("obj-1", Buffer.from("tampered"));
    const tampered = await call("audits/" + audit + "/verified-close", { body: { statement: "Fieldwork complete" }, status: 409 });
    expect(tampered.blockers[0]).toMatchObject({ code: "unverified", request: sampled.id });
    expect(bucket("audits").get(audit).closedAt).toBeUndefined();
    store("obj-1", bytes);
    await call("audits/" + audit + "/verified-close", { as: "editor", body: { statement: "x" }, status: 403 });
    const { closure } = await call("audits/" + audit + "/verified-close", { body: { statement: "Fieldwork complete" } });
    expect(closure).toMatchObject({ accepted: 1, withdrawn: 1, verifiedFiles: 1, statement: "Fieldwork complete", verifiedBy: "Operator" });
    expect(verifyClosure(closure)).toBe(true);
    const saved = bucket("audits").get(audit);
    expect(saved).toMatchObject({ closedBy: "Operator", closure: { sha256: closure.sha256 } });
    expect([...bucket("events").values()].find(e => e.action === "close")).toMatchObject({ verified: true, sha256: closure.sha256 });
    // Closed engagements reject further work.
    expect((await call("audits/" + audit + "/requests", { body: { title: "Late", request: "More" }, status: 409 })).code).toBe("audit-closed");
    expect((await call("audits/" + audit + "/verified-close", { body: { statement: "Again" }, status: 409 })).code).toBe("audit-closed");
    await call("audits/" + audit + "/engagement", { body: { expectedRevision: saved.engagement.revision }, status: 409 });
    await call("data/audits", { body: { id: audit, title: "Renamed", Control: c1 }, status: 409 });
    await call("auditor/" + sampled.id + "/comment", { as: "viewer", body: { message: "Late" }, status: 409 });
    // The audit pack manifest carries the verified closure record.
    const response = await call("pack/" + audit + "?format=zip", { raw: true });
    const entries = readZip(Buffer.from(await response.arrayBuffer()));
    const manifest = JSON.parse(entries["manifest.json"].toString());
    expect(manifest.audit.closure.sha256).toBe(closure.sha256);
    expect(verifyClosure(manifest.audit.closure)).toBe(true);
    expect(Object.keys(entries).some(name => name.startsWith("evidence/_files/"))).toBe(true);
    // CSV export for staff, formula neutralized.
    const csv = await call("audits/" + audit + "/board.csv", { as: "viewer" });
    expect(csv).toContain('"Sampled SHA-256"');
    expect(csv).toContain('"Withdrawn"');
    expect(csv).toContain(sha(bytes));
    await call("audits/" + audit + "/board.csv", { as: "auditor", status: 403 });
  });

  it("returns 404 for unknown audits and requests from another audit", async () => {
    const { audit } = await engagementFixture();
    const { id: other } = await call("data/audits", { body: { title: "Other", "Auditor email": testAddress("auditor"), Control: [...bucket("controls").keys()][0] } });
    const { id: request } = await call("audits/" + other + "/requests", { body: { title: "Other request", request: "Something" } });
    await call("audits/" + randomUUID() + "/board", { status: 404 });
    await call("audits/" + audit + "/requests/" + request + "/plan", { body: { due: "2099-01-01" }, status: 404 });
    await call("audits/" + audit + "/requests/" + request + "/withdraw", { body: { reason: "x" }, status: 404 });
  });
});
