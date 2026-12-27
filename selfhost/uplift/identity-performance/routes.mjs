/**
 * Admin routes for workspace identity administration. Every change runs under the tenant collection
 * lock, rechecks the account revision and refuses to remove the last identity-provider admin.
 */
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { roles, scimConfigured, groupMapping } from "../../sso-presets.mjs";
import { singleton } from "../../model.mjs";
import {
  IDENTITY_KIND, accountKey, validAccount, readState, accountRows, summarize, pageOf, remainingAdmins, defaultRole,
} from "./directory.mjs";

const fix = { href: "/people#identity-admin", label: "Review workspace accounts" };
const problems = {
  provider: "Connect an identity provider before administering workspace accounts.",
  stale: "This account changed since you loaded it. Refresh and try again.",
  self: "You cannot change your own role or suspend yourself. Ask another admin.",
  "last-admin": "This change would leave no identity-provider admin. Assign another admin first.",
  unknown: "No directory account or assignment matches this email.",
  domain: "Use an address in the configured sign-in domain.",
  "not-provisioned": "Just-in-time sign-in is off, so assign this person in the identity provider first.",
  "not-suspended": "This account is not suspended.",
};
class Refusal extends Error { constructor(code) { super(code); this.code = code; } }
const refuse = code => { throw new Refusal(code); };

const signedInSet = async store => {
  try { return store.signedInAccounts ? await store.signedInAccounts() : new Set(); }
  catch { return new Set(); }
};
// Sequential reads keep a locked transaction on one connection without overlapping queries.
async function snapshot(store) {
  const users = await store.list("Users");
  const groups = await store.list("Groups");
  return { users, groups, state: await readState(store) };
}
const rowsOf = (env, { users, groups, state }, signedIn) => accountRows({ env, users, groups, state, signedIn });

async function lastDirectoryChange(db) {
  try {
    const events = db.listRecent ? await db.listRecent("events", 500) : await db.list("events");
    const found = events.find(e => e.actor === "SCIM");
    return found ? { at: found.updated ?? null, action: found.action ?? null } : null;
  } catch { return null; }
}

export function mountIdentityAdmin(app, { db, env, adminOnly, actorOf }) {
  const ready = () => !!env.SSO_PROVIDER && env.SSO_PROVIDER !== "local";

  app.get("/api/identity/accounts", adminOnly, async (req, res) => {
    const started = performance.now();
    const facts = ready() ? await snapshot(db) : { users: [], groups: [], state: { accounts: {} } };
    const signedIn = await signedInSet(db);
    const rows = rowsOf(env, facts, signedIn);
    const page = pageOf(rows, req.query);
    const mapping = groupMapping(env) ?? {};
    res.json({
      ...page,
      summary: {
        ...summarize(rows),
        groups: facts.groups.length,
        mappedGroups: facts.groups.filter(g => g.active && Object.hasOwn(mapping, g.displayName)).length,
        memberships: facts.groups.reduce((n, g) => n + (Array.isArray(g.members) ? g.members.length : 0), 0),
      },
      provisioning: {
        provider: ready() ? env.SSO_PROVIDER : null,
        scim: scimConfigured(env) && Boolean(env.SCIM_SOURCE_CIDRS),
        jit: env.SSO_JIT === "true",
        defaultRole: ready() ? defaultRole(env) ?? "none" : null,
        lastDirectoryChange: ready() ? await lastDirectoryChange(db) : null,
      },
      self: req.user.local ? null : accountKey(req.user.email),
      roles,
      elapsedMs: Math.round(performance.now() - started),
    });
  });

  // Applies one change to one account. `change(entry, row)` returns the next entry or null to clear it.
  const mutate = (action, title, change) => async (req, res) => {
    const email = accountKey(req.body?.email);
    const revision = req.body?.revision ?? null;
    if (!validAccount(email) || (revision !== null && typeof revision !== "string")) return res.sendStatus(400);
    if (action === "role" && ![null, "", ...roles].includes(req.body.role ?? null)) return res.sendStatus(400);
    const actor = actorOf(req.user);
    const self = req.user.local ? null : accountKey(req.user.email);
    try {
      const result = await db.withCollectionLock(async store => {
        if (!ready()) refuse("provider");
        const facts = await snapshot(store);
        const before = rowsOf(env, facts);
        const row = before.find(r => r.email === email) ?? null;
        const current = facts.state.accounts[email] ?? null;
        if ((current?.revision ?? null) !== revision) refuse("stale");
        if (self && email === self) refuse("self");
        const next = change(current, row, req.body);
        const accounts = { ...facts.state.accounts };
        if (next) accounts[email] = { ...next, revision: randomUUID(), updatedAt: new Date().toISOString(), updatedBy: actor };
        else delete accounts[email];
        const after = rowsOf(env, { ...facts, state: { accounts } });
        if (row?.effective === "admin" && after.find(r => r.email === email)?.effective !== "admin" &&
            remainingAdmins(after, self) === 0) refuse("last-admin");
        await store.put(IDENTITY_KIND, { accounts }, singleton);
        if (action === "suspend" && next?.suspended) await store.purgeSessions(email);
        const updated = after.find(r => r.email === email) ?? null;
        await store.put("events", { title, kind: "people", action: "identity-" + action, actor,
          ...(row?.directoryId && { record: row.directoryId }), account: email,
          from: row?.effective ?? null, to: updated?.effective ?? null });
        return updated;
      });
      res.json({ account: result });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      res.status(409).json({ code: error.code, message: problems[error.code], fix });
    }
  };

  app.post("/api/identity/accounts/role", adminOnly, mutate("role", "Workspace role changed", (current, row, body) => {
    const role = body.role || null;
    if (!row && role === null) refuse("unknown");
    if (!row) {
      // Pre-provisioning an address is only useful when that person can sign in just in time.
      if (env.SSO_JIT !== "true") refuse("not-provisioned");
      if (env.SSO_DOMAIN && accountKey(body.email).split("@")[1] !== accountKey(env.SSO_DOMAIN)) refuse("domain");
    }
    const { role: _old, ...rest } = current ?? {};
    const next = role ? { ...rest, role } : rest;
    return next.role || next.suspended ? next : null;
  }));

  app.post("/api/identity/accounts/suspend", adminOnly, mutate("suspend", "Workspace access suspended", (current, row, body) => {
    if (!row) refuse("unknown");
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    return { ...(current ?? {}), suspended: { at: new Date().toISOString(), reason } };
  }));

  app.post("/api/identity/accounts/restore", adminOnly, mutate("restore", "Workspace access restored", (current, row) => {
    if (!row) refuse("unknown");
    if (!current?.suspended) refuse("not-suspended");
    const { suspended: _old, ...rest } = current;
    return rest.role ? rest : null;
  }));

  // Ends every session for an account without changing its role. The next request signs in again.
  app.post("/api/identity/accounts/sessions", adminOnly, async (req, res) => {
    const email = accountKey(req.body?.email);
    if (!validAccount(email)) return res.sendStatus(400);
    const self = req.user.local ? null : accountKey(req.user.email);
    if (self === email) return res.status(409).json({ code: "self", message: problems.self, fix });
    await db.transaction(async store => {
      await store.purgeSessions(email);
      await store.put("events", { title: "Workspace sessions ended", kind: "people", action: "identity-sessions",
        actor: actorOf(req.user), account: email });
    });
    res.json({ ok: true });
  });
}
