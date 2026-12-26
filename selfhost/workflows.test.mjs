import { testAddress } from "./test-address.mjs";
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  trustRequest,
  decideTrustRequest,
  visibleRows,
  campaignEntries,
  revocationAction,
} from "./workflows.mjs";
import { inviteRole } from "./auth.mjs";

function memoryDb() {
  const store = new Map();
  const bucket = (k) => store.get(k) ?? store.set(k, new Map()).get(k);
  return {
    list: async (kind) => [...bucket(kind).values()],
    put: async (kind, data, id = randomUUID()) => {
      bucket(kind).set(id, { ...data, id, updated: new Date().toISOString() });
      return id;
    },
  };
}

const trustRows = [
  { id: "1", title: "Uptime", Statement: "Public statement", Audience: "Public" },
  { id: "2", title: "Pen test summary", Readers: "Every approved reader", Statement: "NDA statement", Audience: "NDA approved" },
  {
    id: "3",
    title: "Customer bridge letter",
    Statement: "Recipient statement",
    Audience: "NDA approved",
    "Approved email": " "+testAddress("Reader","Example.test")+" ",
  },
  { id: "4", title: "Internal note", Statement: "Staff only", Audience: "Internal" },
];

describe("Trust Center NDA request flow", () => {
  it("validates and normalizes public requests", () => {
    expect(trustRequest({ email: " "+testAddress("Reader","Example.test")+" ", title: " Acme ", reason: " review " })).toEqual({
      title: "Acme",
      Email: testAddress("reader"),
      Reason: "review",
      Status: "Pending",
    });
    for (const body of [
      undefined,
      {},
      { email: "not-an-email", title: "Acme" },
      { email: testAddress("reader"), title: "  " },
      { email: testAddress("reader"), title: "x".repeat(201) },
      { email: testAddress("reader"), title: "Acme", reason: 5 },
      { email: testAddress("reader"), title: "Acme", reason: "x".repeat(2001) },
      { email: [testAddress("reader")], title: "Acme" },
    ])
      expect(trustRequest(body)).toBeNull();
  });

  it("decides each request once and refuses unknown decisions", () => {
    const pending = { id: "r1", updated: "t", title: "Acme", Email: testAddress("reader"), Status: "Pending" };
    expect(decideTrustRequest(pending, "approve")).toEqual({
      id: "r1",
      record: { title: "Acme", Email: testAddress("reader"), Status: "Approved" },
    });
    expect(decideTrustRequest(pending, "decline").record.Status).toBe("Declined");
    expect(decideTrustRequest({ ...pending, Status: "Approved" }, "decline")).toEqual({ status: 409 });
    expect(decideTrustRequest(pending, "escalate")).toEqual({ status: 404 });
    expect(decideTrustRequest(undefined, "approve")).toEqual({ status: 404 });
  });

  it("walks request, approval, guest invite, scoped reading and revocation", async () => {
    const db = memoryDb();
    const requestId = await db.put(
      "trust-requests",
      trustRequest({ email: testAddress("reader"), title: "Acme security review" }),
    );
    const outcome = decideTrustRequest((await db.list("trust-requests")).find((r) => r.id === requestId), "approve");
    await db.put("trust-requests", outcome.record, outcome.id);
    expect((await db.list("trust-requests"))[0].Status).toBe("Approved");
    // Mirrors the approval handler: one guest invite for the requesting address.
    const inviteId = await db.put("invites", {
      role: "guest",
      email: outcome.record.Email,
      expires: new Date(Date.now() + 86400000).toISOString(),
      revoked: false,
      request: outcome.id,
    });
    const scoped = await inviteRole(db, inviteId);
    expect(scoped).toEqual({ role: "guest", email: testAddress("reader") });
    const reader = { ...scoped, nda: true };
    const seen = visibleRows(reader, "trust", trustRows);
    expect(seen.map((r) => r.title)).toEqual(["Uptime", "Pen test summary", "Customer bridge letter"]);
    for (const row of seen) expect(Object.keys(row).sort()).toEqual(["Audience", "Statement", "title"]);
    const other = { role: "guest", email: testAddress("other"), nda: true };
    expect(visibleRows(other, "trust", trustRows).map((r) => r.title)).toEqual(["Uptime", "Pen test summary"]);
    // A second decision is refused and revocation ends access.
    expect(decideTrustRequest((await db.list("trust-requests"))[0], "approve")).toEqual({ status: 409 });
    const invite = (await db.list("invites")).find((i) => i.id === inviteId);
    await db.put("invites", { ...invite, revoked: true }, inviteId);
    expect(await inviteRole(db, inviteId)).toBeNull();
  });
});

describe("outside party visibility", () => {
  const requests = [
    { id: "a", title: "Sample 1", "Auditor email": testAddress("Audit", "Example.test"), objectId: "obj-1" },
    { id: "b", title: "Sample 2", "Auditor email": testAddress("audit") },
    { id: "c", title: "Other audit", "Auditor email": testAddress("second"), objectId: "obj-2" },
  ];
  it("passes staff rows through unchanged", () => {
    for (const role of ["admin", "editor", "viewer"])
      expect(visibleRows({ role, email: testAddress("staff") }, "auditor", requests)).toBe(requests);
  });
  it("scopes auditors to their own requests and hides object ids", () => {
    const rows = visibleRows({ role: "auditor", email: testAddress("audit") }, "auditor", requests);
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(rows.every((r) => !("objectId" in r))).toBe(true);
    expect(rows.map((r) => r.file)).toEqual([true, false]);
  });
  it("limits invite access to one audit even for a returning auditor", () => {
    const user = {role:"auditor", email:testAddress("audit"), invite:"issued"};
    const records = requests.map((row, n) => ({...row, Audit:n === 1 ? "second" : "first"}));
    expect(visibleRows(user,"auditor",records)).toEqual([]);
    expect(visibleRows({...user,audit:"first"},"auditor",records).map(row => row.id)).toEqual(["a"]);
  });
  it("never shows auditor requests to NDA readers", () => {
    expect(visibleRows({ role: "guest", email: testAddress("audit"), nda: true }, "auditor", requests)).toEqual([]);
  });
  it("shows auditors only public Trust Center statements", () => {
    expect(
      visibleRows({ role: "auditor", email: testAddress("reader") }, "trust", trustRows).map((r) => r.title),
    ).toEqual(["Uptime"]);
    expect(
      visibleRows({ role: "auditor", email: testAddress("audit") }, "trust", trustRows).map((r) => r.title),
    ).toEqual(["Uptime"]);
  });
});

describe("access reviews", () => {
  const people = [
    { title: "Ana", Email: testAddress("ana"), Status: "Active" },
    { title: "Ben", Email: testAddress("ben"), Status: "Left" },
    { title: "Cai", Email: testAddress("cai"), Status: "inactive" },
    { title: "Dee", Status: "Active" },
    { title: "Eli", Email: testAddress("Eli", "Example.test"), Status: "" },
  ];
  it("creates one pending entry per active person without an open review", () => {
    const existing = [{ Account: testAddress("eli"), System: "Payroll", Decision: "Pending" }];
    const entries = campaignEntries(people, existing, " Payroll ", "2026-12-01");
    expect(entries).toEqual([
      {
        title: "Review Ana on Payroll",
        Reviewer: "",
        Account: testAddress("ana"),
        System: "Payroll",
        Decision: "Pending",
        campaign: "2026-12-01",
      },
    ]);
  });
  it("reopens people whose earlier review was decided or covered another system", () => {
    const existing = [
      { Account: testAddress("ana"), System: "Payroll", Decision: "Approved" },
      { Account: testAddress("eli"), System: "Email", Decision: "Pending" },
    ];
    expect(campaignEntries(people, existing, "Payroll", "2026-12-01").map((e) => e.Account)).toEqual([
      testAddress("ana"),
      testAddress("Eli", "Example.test"),
    ]);
  });
  it("refuses a missing or oversized system name", () => {
    for (const system of [undefined, "", "   ", 7, "x".repeat(201)])
      expect(campaignEntries(people, [], system, "2026-12-01")).toBeNull();
  });
  it("opens one remediation item when access is rejected", () => {
    const now = Date.UTC(2026, 11, 1);
    const data = { title: "Review Ana", Account: testAddress("ana"), System: "Payroll", Reviewer: "Lee", Decision: "Rejected" };
    expect(revocationAction(data, { Decision: "Pending" }, now)).toEqual({
      title: "Remove access for "+testAddress("ana","example.test")+" on Payroll",
      Owner: "Lee",
      "Due date": "2026-12-08",
      Status: "Open",
    });
    expect(revocationAction(data, { Decision: "Rejected" }, now)).toBeNull();
    expect(revocationAction({ ...data, Decision: "Approved" }, undefined, now)).toBeNull();
    expect(revocationAction({ title: "Old row", Decision: "Rejected" }, undefined, now).title).toBe(
      "Remove access for Old row",
    );
  });
});

// Deny by default: every API route is either on the reviewed anonymous list (declared before the
// session gate) or sits behind the gate and names its role check in the handler.
describe("API route guards", () => {
  const source = readFileSync(new URL("./api.mjs", import.meta.url), "utf8").replace(/\r/g, "");
  const gate = source.indexOf("app.use((req, res, next) => (req.user ? next() : res.sendStatus(401)))");
  const routes = [...source.matchAll(/app\.(get|post|put|patch|delete|all)\(\s*"([^"]+)"/g)].map((m) => ({
    method: m[1],
    path: m[2],
    at: m.index,
    head: source.slice(m.index, source.indexOf("(req, res)", m.index)),
    body: source.slice(m.index, m.index + 400),
  }));
  const anonymous = [
    "/api/health",
    "/scim/v2/:kind{/:id}",
    "/sso/start",
    "/sso/callback",
    "/api/password-reset/request",
    "/api/password-reset/confirm",
    "/api/login",
    "/api/logout",
    "/api/public",
    "/api/public/status",
    "/api/public/request",
    "/api/invite/accept",
    "/api/config",
  ];
  const adminRoutes = [
    "/api/storage/check",
    "/api/identity/check",
    "/api/cloud/check",
    "/api/audits/:id/sample",
    "/api/pack/:id",
    "/api/export",
    "/api/export-cloud",
    "/api/invite",
    "/api/invite/:id/revoke",
    "/api/trust-requests/:id/:decision",
    "/api/access/campaign",
    "/api/access/nudge",
    "/api/email/status",
    "/api/email/test",
    "/api/setup",
  ];
  it("finds the session gate and the routes", () => {
    expect(gate).toBeGreaterThan(0);
    expect(routes.length).toBeGreaterThan(20);
  });
  it("declares only reviewed routes before the session gate", () => {
    const before = routes.filter((r) => r.at < gate).map((r) => r.path);
    expect(before.filter((p) => !anonymous.includes(p))).toEqual([]);
    for (const path of anonymous) expect(before, path).toContain(path);
  });
  it("names a role check on every authenticated route", () => {
    for (const route of routes.filter((r) => r.at > gate))
      expect(route.body, route.method + " " + route.path).toMatch(/adminOnly|staffOnly|req\.user\.role/);
  });
  it("keeps key, export, invite, decision, setup and audit pack routes admin only", () => {
    for (const path of adminRoutes) {
      const found = routes.filter((r) => r.path === path);
      expect(found.length, path).toBeGreaterThan(0);
      for (const route of found) {
        expect(route.at, path).toBeGreaterThan(gate);
        expect(route.head, path).toContain("adminOnly");
      }
    }
  });
});
