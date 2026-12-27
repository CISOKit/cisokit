import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { expect, it, vi } from "vitest";
import { testAddress } from "./test-address.mjs";
import { roleFor } from "./auth.mjs";
import { accountRows, pageOf, summarize, membershipIndex, INDEXED_GROUP_LIMIT } from "./uplift/identity-performance/directory.mjs";
vi.mock("./db.mjs", () => ({}));

// Minimal store with the case-insensitive lookup the blind index provides.
function repository() {
  const records = new Map();
  const bucket = kind => records.get(kind) ?? records.set(kind, new Map()).get(kind);
  const lookupOf = (kind, data) => kind === "Users" ? data.userName : kind === "Groups" ? data.displayName : null;
  return { db: {
    list: async (kind, lookup = null) => {
      const rows = [...bucket(kind).values()];
      return lookup ? rows.filter(r => lookupOf(kind, r)?.toLowerCase() === lookup.toLowerCase()) : rows;
    },
    put: async (kind, data, id = randomUUID()) => { bucket(kind).set(id, { ...data, id }); return id; },
  } };
}

// Synthetic enterprise directory: 10,000 accounts and 600 groups, four of them mapped to roles.
const USERS = 10000, GROUPS = 600;
function dataset() {
  const users = Array.from({ length: USERS }, (_, i) => ({
    id: randomUUID(), userName: testAddress("person" + String(i).padStart(5, "0")), active: i % 50 !== 0,
    displayName: "Person " + i,
  }));
  const groups = Array.from({ length: GROUPS }, (_, g) => ({
    id: randomUUID(), active: true, displayName: g < 4 ? ["GRC Admins", "GRC Editors", "GRC Viewers", "GRC Audit"][g] : "Team " + g,
    members: users.filter((_, i) => g === 0 ? i % 1000 === 1 : (i + g) % 40 === 0).map(u => ({ value: u.id })),
  }));
  return { users, groups };
}
const env = {
  SSO_PROVIDER: "entra_id", SSO_DOMAIN: "example.test", SSO_JIT: "false", SSO_DEFAULT_ROLE: "guest",
  SSO_GROUP_ROLES: JSON.stringify({ "GRC Admins": "admin", "GRC Editors": "editor", "GRC Viewers": "viewer", "GRC Audit": "auditor" }),
};
const timed = async work => { const start = performance.now(); const value = await work(); return { value, ms: performance.now() - start }; };

it("projects, filters and pages 10,000 accounts within interactive budgets", async () => {
  const { users, groups } = dataset();
  const state = { accounts: Object.fromEntries(users.slice(0, 200).map((u, i) =>
    [u.userName, i % 2 ? { role: "editor", revision: randomUUID() } : { suspended: { at: "2026-12-01T00:00:00.000Z", reason: "" }, revision: randomUUID() }])) };
  const { value: rows, ms } = await timed(() => accountRows({ env, users, groups, state, signedIn: new Set(users.slice(0, 500).map(u => u.userName)) }));
  expect(rows).toHaveLength(USERS);
  expect(ms).toBeLessThan(1500);
  const summary = summarize(rows);
  expect(summary).toMatchObject({ accounts: USERS, deactivated: USERS / 50, signedIn: 500, assigned: 100 });
  expect(summary.active + summary.suspended + summary.deactivated).toBe(USERS);
  // One mapped admin (person00001) carries an editor assignment, which replaces the group role.
  expect(summary.roles.admin).toBe(rows.filter(r => r.groups.includes("GRC Admins") && r.status === "Active" && !r.assignedRole).length);
  expect(summary.roles.admin).toBe(9);

  const filtering = await timed(() => pageOf(rows, { q: "person09", role: "editor", status: "Active", page: "2", size: "25" }));
  expect(filtering.ms).toBeLessThan(200);
  expect(filtering.value.size).toBe(25);
  expect(filtering.value.rows.every(r => r.email.includes("person09") && r.effective === "editor" && r.status === "Active")).toBe(true);
  // Oversized and invalid paging falls back to bounded values.
  expect(pageOf(rows, { size: "100000", page: "-4" })).toMatchObject({ size: 200, page: 1, pages: USERS / 200 });
  expect(pageOf(rows, { page: "999999" }).page).toBe(USERS / 50);
  expect(pageOf(rows, { role: "owner", status: "bogus" }).total).toBe(USERS);
});

it("resolves sign-in roles by reading only mapped groups", async () => {
  const { users, groups } = dataset();
  const { db } = repository();
  for (const u of users) await db.put("Users", u, u.id);
  for (const g of groups) await db.put("Groups", g, g.id);
  const fullScan = db.list;
  let groupRowsRead = 0;
  db.list = async (kind, lookup) => {
    const rows = await fullScan(kind, lookup);
    if (kind === "Groups") groupRowsRead += rows.length;
    return rows;
  };
  const admin = users[1], member = users[39];
  const { value, ms } = await timed(async () => {
    const results = [];
    for (let i = 0; i < 200; i++) results.push(await roleFor(env, db, (i % 2 ? admin : member).userName));
    return results;
  });
  expect(value.slice(0, 2)).toEqual(["editor", "admin"]);
  // Two hundred sign-ins read four mapped groups each, never the 596 unmapped ones.
  expect(groupRowsRead).toBe(200 * 4);
  expect(ms).toBeLessThan(3000);
  // A very large mapping falls back to one full read and still resolves the same role.
  const wide = { ...env, SSO_GROUP_ROLES: JSON.stringify({ ...JSON.parse(env.SSO_GROUP_ROLES),
    ...Object.fromEntries(Array.from({ length: INDEXED_GROUP_LIMIT }, (_, i) => ["Team " + (i + 10), "guest"])) }) };
  groupRowsRead = 0;
  expect(await roleFor(wide, db, admin.userName)).toBe("admin");
  expect(groupRowsRead).toBe(GROUPS);
});

it("builds the membership index in one pass over large groups", () => {
  const ids = Array.from({ length: 50000 }, () => randomUUID());
  const groups = [
    { active: true, displayName: "GRC Editors", members: ids.map(value => ({ value })) },
    { active: false, displayName: "GRC Admins", members: ids.slice(0, 10).map(value => ({ value })) },
    { active: true, displayName: "Unmapped", members: ids.map(value => ({ value })) },
  ];
  const start = performance.now();
  const index = membershipIndex(groups, { "GRC Editors": "editor", "GRC Admins": "admin" });
  expect(performance.now() - start).toBeLessThan(500);
  expect(index.size).toBe(50000);
  expect([...index.get(ids[0]).roles]).toEqual(["editor"]);
});
