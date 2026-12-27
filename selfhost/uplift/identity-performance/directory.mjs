/**
 * Workspace identity administration: role assignments, local suspensions and directory projections.
 * The directory (SCIM or token groups) stays the source of truth for who exists and who left.
 * Assignments only narrow or replace the mapped role; a deactivated directory entry always denies.
 */
import { roles, groupMapping } from "../../sso-presets.mjs";
import { singleton } from "../../model.mjs";

// One encrypted record holds every assignment so each sign-in decrypts a single small row.
export const IDENTITY_KIND = "identity-admin";
export const PAGE_LIMIT = 200;
// Beyond this many mapped names one full read is cheaper than many indexed reads.
export const INDEXED_GROUP_LIMIT = 25;
const MAILBOX = /^[^@\s"<>]{1,128}@[a-z0-9.-]{1,190}$/;

export const accountKey = value => typeof value === "string" ? value.trim().toLowerCase() : "";
export const validAccount = value => MAILBOX.test(accountKey(value));

export function stateFrom(rows) {
  const row = Array.isArray(rows) ? rows.find(r => r?.id === singleton && r.accounts && typeof r.accounts === "object") : null;
  return { accounts: row ? { ...row.accounts } : {} };
}
export async function readState(db) {
  return stateFrom(await db.list(IDENTITY_KIND));
}
export function assignmentFor(state, email) {
  const entry = state.accounts[accountKey(email)];
  return entry && typeof entry === "object" ? entry : null;
}

// Reads only mapped groups by blind index. Exact names are rechecked because the index ignores case.
export async function mappedGroups(db, mapping) {
  const names = Object.keys(mapping);
  if (!names.length) return [];
  if (names.length > INDEXED_GROUP_LIMIT) return (await db.list("Groups")).filter(g => Object.hasOwn(mapping, g.displayName));
  const found = [];
  for (const name of names) found.push(...(await db.list("Groups", name)).filter(g => g.displayName === name));
  return found;
}
export const highest = list => roles.find(role => list.includes(role)) ?? null;

export function defaultRole(env) {
  if (env.SSO_DEFAULT_ROLE === "none") return null;
  return env.SSO_DEFAULT_ROLE === "viewer" ? "viewer" : "guest";
}

// Membership index built once per listing: user id to the roles its active mapped groups grant.
export function membershipIndex(groups, mapping) {
  const index = new Map();
  for (const group of groups) {
    const role = group.active ? mapping[group.displayName] : undefined;
    if (!role || !Array.isArray(group.members)) continue;
    for (const member of group.members) {
      const entry = index.get(member?.value) ?? index.set(member?.value, { roles: new Set(), groups: [] }).get(member?.value);
      entry.roles.add(role);
      entry.groups.push(group.displayName);
    }
  }
  return index;
}

// Same precedence as sign-in. Returns the directory role separately so admins see what an assignment replaces.
export function resolve({ env, user, entry, memberRoles }) {
  const directoryRole = highest([...(memberRoles ?? [])]) ?? defaultRole(env);
  let effective = entry?.role && roles.includes(entry.role) ? entry.role : directoryRole;
  let status = "Active";
  if (user && !user.active) { effective = null; status = "Deactivated"; }
  else if (!user && env.SSO_JIT !== "true") { effective = null; status = "Not provisioned"; }
  else if (entry?.suspended) { effective = null; status = "Suspended"; }
  return { directoryRole, effective, status };
}

const displayName = user => user.displayName || [user.name?.givenName, user.name?.familyName].filter(Boolean).join(" ") || user.userName;

// Projects every known account. Linear in users plus memberships, so 10,000 accounts stay interactive.
export function accountRows({ env, users, groups, state, signedIn = new Set() }) {
  const mapping = groupMapping(env) ?? {};
  const index = membershipIndex(groups, mapping);
  const rows = [];
  const seen = new Set();
  for (const user of users) {
    const email = accountKey(user.userName);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    const membership = index.get(user.id);
    const entry = assignmentFor(state, email);
    rows.push({
      email, name: displayName(user), source: "Directory", directoryId: user.id,
      groups: membership ? [...new Set(membership.groups)].sort() : [],
      assignedRole: entry?.role ?? null, suspended: entry?.suspended ?? null,
      revision: entry?.revision ?? null, signedIn: signedIn.has(email),
      ...resolve({ env, user, entry, memberRoles: membership?.roles }),
    });
  }
  // Pre-provisioned assignments for first sign-in. Only meaningful when just-in-time sign-in is on.
  for (const [email, entry] of Object.entries(state.accounts)) {
    if (seen.has(email)) continue;
    rows.push({
      email, name: email, source: "Assignment", directoryId: null, groups: [],
      assignedRole: entry.role ?? null, suspended: entry.suspended ?? null,
      revision: entry.revision ?? null, signedIn: signedIn.has(email),
      ...resolve({ env, user: null, entry, memberRoles: [] }),
    });
  }
  rows.sort((a, b) => a.email < b.email ? -1 : a.email > b.email ? 1 : 0);
  return rows;
}

export function summarize(rows) {
  const count = test => rows.reduce((n, r) => n + (test(r) ? 1 : 0), 0);
  return {
    accounts: rows.length,
    active: count(r => r.status === "Active"),
    suspended: count(r => r.status === "Suspended"),
    deactivated: count(r => r.status === "Deactivated"),
    signedIn: count(r => r.signedIn),
    assigned: count(r => r.assignedRole),
    roles: Object.fromEntries(roles.map(role => [role, count(r => r.effective === role)])),
  };
}

const STATUSES = ["Active", "Suspended", "Deactivated", "Not provisioned"];
// Server-side search, filters and paging. Invalid input falls back to safe defaults.
export function pageOf(rows, query = {}) {
  const q = typeof query.q === "string" ? query.q.trim().toLowerCase().slice(0, 120) : "";
  const role = roles.includes(query.role) ? query.role : query.role === "none" ? "none" : "";
  const status = STATUSES.includes(query.status) ? query.status : "";
  const size = Math.min(PAGE_LIMIT, Math.max(1, Number.parseInt(query.size, 10) || 50));
  const filtered = rows.filter(r => (!q || r.email.includes(q) || String(r.name).toLowerCase().includes(q)) &&
    (!role || (role === "none" ? r.effective === null : r.effective === role)) && (!status || r.status === status));
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const page = Math.min(pages, Math.max(1, Number.parseInt(query.page, 10) || 1));
  return { rows: filtered.slice((page - 1) * size, page * size), total: filtered.length, page, pages, size };
}

// Admins whose access survives the change. The acting identity-provider admin keeps access because
// self-demotion and self-suspension are refused separately.
export function remainingAdmins(rows, actorEmail) {
  const admins = new Set(rows.filter(r => r.effective === "admin").map(r => r.email));
  if (actorEmail) admins.add(accountKey(actorEmail));
  return admins.size;
}
