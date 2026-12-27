import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { expect, it, vi } from "vitest";
import { testAddress } from "./test-address.mjs";
import { roleFor } from "./auth.mjs";
import { can } from "./policy.mjs";
import { mountIdentityAdmin } from "./uplift/identity-performance/routes.mjs";
import { IDENTITY_KIND } from "./uplift/identity-performance/directory.mjs";

vi.mock("./db.mjs", () => ({}));

// In-memory store with a case-insensitive lookup like the blind index and recorded session purges.
function repository() {
  const records = new Map(), purged = [], sessions = new Set();
  const bucket = kind => records.get(kind) ?? records.set(kind, new Map()).get(kind);
  const lookupOf = (kind, data) => kind === "Users" ? data.userName : kind === "Groups" ? data.displayName : null;
  const db = {
    reads: 0,
    list: async (kind, lookup = null) => {
      db.reads++;
      const rows = [...bucket(kind).values()];
      return lookup ? rows.filter(r => lookupOf(kind, r)?.toLowerCase() === lookup.toLowerCase()) : rows;
    },
    put: async (kind, data, id = randomUUID()) => {
      bucket(kind).set(id, { ...structuredClone(data), id, updated: new Date() });
      return id;
    },
    lockRecord: async (kind, id) => bucket(kind).get(id),
    purgeSessions: async email => { purged.push(email); sessions.delete(email); },
    signedInAccounts: async () => new Set(sessions),
    transaction: work => work(db),
    withCollectionLock: work => work(db),
  };
  return { db, purged, sessions };
}

const env = () => ({
  SSO_PROVIDER: "okta", SSO_PROTOCOL: "oidc", SSO_DOMAIN: "example.test", SSO_JIT: "false",
  SSO_DEFAULT_ROLE: "viewer", SSO_GROUP_ROLES: JSON.stringify({ "GRC Admins": "admin", "GRC Editors": "editor" }),
});

async function directory(db, people) {
  const ids = {};
  for (const [local, active = true] of people) ids[local] = await db.put("Users", { userName: testAddress(local), active });
  return ids;
}

async function fixture(onTestFinished, config = env()) {
  const app = express(), store = repository();
  const adminOnly = (req, res, next) => can(req.user.role, "admin") ? next() : res.sendStatus(403);
  const actorOf = user => user.email || "Operator";
  app.use(express.json(), (req, res, next) => {
    const as = req.get("x-as");
    req.user = as === "operator" ? { local: true, role: "admin" } : { email: as, role: req.get("x-role") };
    next();
  });
  mountIdentityAdmin(app, { db: store.db, env: config, adminOnly, actorOf });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => new Promise(resolve => server.close(resolve)));
  const call = async (path, body, { as = "operator", role = "admin" } = {}) => {
    const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/identity/" + path, {
      method: body ? "POST" : "GET", headers: { "content-type": "application/json", "x-as": as, "x-role": role },
      body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return { ...store, call, env: config };
}

it("limits every identity administration route to admins", async ({ onTestFinished }) => {
  const { db, call } = await fixture(onTestFinished);
  await directory(db, [["member"]]);
  for (const role of ["editor", "viewer", "auditor", "guest"]) {
    const as = { as: testAddress(role), role };
    expect((await call("accounts", undefined, as)).status).toBe(403);
    for (const path of ["role", "suspend", "restore", "sessions"])
      expect((await call("accounts/" + path, { email: testAddress("member"), role: "admin", revision: null }, as)).status, path).toBe(403);
  }
  expect(await db.list(IDENTITY_KIND)).toEqual([]);
  expect(await db.list("events")).toEqual([]);
});

it("refuses to remove the last identity-provider admin and any change to the acting admin", async ({ onTestFinished }) => {
  const { db, call } = await fixture(onTestFinished);
  const ids = await directory(db, [["first"], ["second"]]);
  await db.put("Groups", { displayName: "GRC Admins", active: true, members: [{ value: ids.first }] });
  const listed = await call("accounts");
  expect(listed.body.summary.roles.admin).toBe(1);
  expect(listed.body.rows.find(r => r.email === testAddress("first"))).toMatchObject({ effective: "admin", directoryRole: "admin" });

  // The local operator cannot demote or suspend the only directory admin.
  const demote = await call("accounts/role", { email: testAddress("first"), role: "viewer", revision: null });
  expect(demote).toMatchObject({ status: 409, body: { code: "last-admin", fix: { href: "/people#identity-admin" } } });
  expect((await call("accounts/suspend", { email: testAddress("first"), revision: null })).body.code).toBe("last-admin");
  expect(await db.list(IDENTITY_KIND)).toEqual([]);

  // Promote a second admin, then the first may be demoted.
  const promoted = await call("accounts/role", { email: testAddress("second"), role: "admin", revision: null });
  expect(promoted).toMatchObject({ status: 200, body: { account: { effective: "admin", assignedRole: "admin" } } });
  expect((await call("accounts/role", { email: testAddress("first"), role: "viewer", revision: null })).status).toBe(200);
  // Now the second is the only admin again; clearing the assignment would drop it to the default role.
  const second = (await call("accounts?q=second")).body.rows[0];
  expect((await call("accounts/role", { email: testAddress("second"), role: "", revision: second.revision })).body.code).toBe("last-admin");

  // An identity-provider admin can never change their own access, even with other admins present.
  const self = { as: testAddress("second"), role: "admin" };
  expect((await call("accounts/role", { email: testAddress("second"), role: "editor", revision: second.revision }, self)).body.code).toBe("self");
  expect((await call("accounts/suspend", { email: testAddress("second"), revision: second.revision }, self)).body.code).toBe("self");
  expect((await call("accounts/sessions", { email: testAddress("second") }, self)).body.code).toBe("self");
  // A token-group admin outside the directory keeps admin while acting, so demoting the only listed admin is allowed.
  const token = { as: testAddress("token-admin"), role: "admin" };
  expect((await call("accounts/role", { email: testAddress("second"), role: "editor", revision: second.revision }, token)).status).toBe(200);
  expect((await call("accounts")).body.summary.roles.admin).toBe(0);
});

it("rejects stale revisions and unknown, malformed or out-of-domain accounts", async ({ onTestFinished }) => {
  const { db, call, env: config } = await fixture(onTestFinished);
  await directory(db, [["member"]]);
  expect((await call("accounts/role", { email: testAddress("member"), role: "editor", revision: null })).status).toBe(200);
  expect((await call("accounts/role", { email: testAddress("member"), role: "viewer", revision: null })).body.code).toBe("stale");
  expect((await call("accounts/role", { email: testAddress("member"), role: "owner", revision: null })).status).toBe(400);
  expect((await call("accounts/role", { email: "not an address", role: "viewer", revision: null })).status).toBe(400);
  expect((await call("accounts/suspend", { email: testAddress("nobody"), revision: null })).body.code).toBe("unknown");
  // Without just-in-time sign-in a pre-assignment would never apply.
  expect((await call("accounts/role", { email: testAddress("newcomer"), role: "viewer", revision: null })).body.code).toBe("not-provisioned");
  config.SSO_JIT = "true";
  expect((await call("accounts/role", { email: testAddress("newcomer", "other.test"), role: "viewer", revision: null })).body.code).toBe("domain");
  const added = await call("accounts/role", { email: testAddress("Newcomer"), role: "editor", revision: null });
  expect(added.body.account).toMatchObject({ email: testAddress("newcomer"), source: "Assignment", effective: "editor" });
  expect(await roleFor(config, db, testAddress("newcomer"), [])).toBe("editor");
  delete config.SSO_PROVIDER;
  expect((await call("accounts/role", { email: testAddress("member"), role: "viewer", revision: null })).body.code).toBe("provider");
  expect((await call("accounts")).body).toMatchObject({ total: 0, provisioning: { provider: null } });
});

it("suspends sign-in at once, ends sessions, restores access and records each change", async ({ onTestFinished }) => {
  const { db, call, purged, sessions, env: config } = await fixture(onTestFinished);
  const ids = await directory(db, [["admin"], ["member"]]);
  await db.put("Groups", { displayName: "GRC Admins", active: true, members: [{ value: ids.admin }] });
  await db.put("Groups", { displayName: "GRC Editors", active: true, members: [{ value: ids.member }] });
  sessions.add(testAddress("member"));
  const email = testAddress("member");
  expect(await roleFor(config, db, email)).toBe("editor");
  expect((await call("accounts?q=member")).body.rows[0]).toMatchObject({ signedIn: true, effective: "editor" });

  const suspended = await call("accounts/suspend", { email, revision: null, reason: "Contract ended" }, { as: testAddress("admin"), role: "admin" });
  expect(suspended.body.account).toMatchObject({ status: "Suspended", effective: null, suspended: { reason: "Contract ended" } });
  expect(purged).toEqual([email]);
  expect(await roleFor(config, db, email)).toBeNull();
  expect((await call("accounts?status=Suspended")).body.total).toBe(1);

  // A role assignment while suspended keeps the suspension.
  let row = (await call("accounts?q=member")).body.rows[0];
  await call("accounts/role", { email, role: "viewer", revision: row.revision });
  expect(await roleFor(config, db, email)).toBeNull();
  row = (await call("accounts?q=member")).body.rows[0];
  expect((await call("accounts/restore", { email, revision: row.revision })).body.account).toMatchObject({ status: "Active", effective: "viewer" });
  expect(await roleFor(config, db, email)).toBe("viewer");
  row = (await call("accounts?q=member")).body.rows[0];
  expect((await call("accounts/restore", { email, revision: row.revision })).body.code).toBe("not-suspended");
  // Clearing the assignment returns to the mapped directory role and removes the stored entry.
  await call("accounts/role", { email, role: "", revision: row.revision });
  expect(await roleFor(config, db, email)).toBe("editor");
  expect((await db.list(IDENTITY_KIND))[0].accounts).toEqual({});

  const events = (await db.list("events")).map(e => e.action);
  expect(events).toEqual(["identity-suspend", "identity-role", "identity-restore", "identity-role"]);
  expect((await db.list("events"))[0]).toMatchObject({ actor: testAddress("admin"), account: email, from: "editor", to: null, record: ids.member });

  await call("accounts/sessions", { email });
  expect(purged).toEqual([email, email]);
});

it("keeps directory deactivation authoritative over any workspace assignment", async ({ onTestFinished }) => {
  const { db, call, env: config } = await fixture(onTestFinished);
  const ids = await directory(db, [["admin"], ["leaver"]]);
  await db.put("Groups", { displayName: "GRC Admins", active: true, members: [{ value: ids.admin }] });
  const email = testAddress("leaver");
  await call("accounts/role", { email, role: "admin", revision: null });
  expect(await roleFor(config, db, email)).toBe("admin");
  await db.put("Users", { userName: email, active: false }, ids.leaver);
  expect(await roleFor(config, db, email)).toBeNull();
  const row = (await call("accounts?q=leaver")).body.rows[0];
  expect(row).toMatchObject({ status: "Deactivated", effective: null, assignedRole: "admin" });
  // Token groups cannot bypass a directory entry, and SSO never yields the local operator.
  expect(await roleFor(config, db, email, ["GRC Admins"])).toBeNull();
  expect((await call("accounts")).body.summary).toMatchObject({ deactivated: 1, roles: { admin: 1 } });
});

it("matches mapped group names exactly although the index ignores case", async () => {
  const { db } = repository();
  const config = env();
  const [id] = Object.values(await directory(db, [["member"]]));
  await db.put("Groups", { displayName: "grc admins", active: true, members: [{ value: id }] });
  expect(await roleFor(config, db, testAddress("member"))).toBe("viewer");
  await db.put("Groups", { displayName: "GRC Admins", active: false, members: [{ value: id }] });
  expect(await roleFor(config, db, testAddress("member"))).toBe("viewer");
  await db.put("Groups", { displayName: "GRC Editors", active: true, members: [{ value: id }] });
  expect(await roleFor(config, db, testAddress("member"))).toBe("editor");
  expect(await roleFor({ ...config, SSO_DEFAULT_ROLE: "none", SSO_GROUP_ROLES: "{}" }, db, testAddress("member"))).toBeNull();
});
