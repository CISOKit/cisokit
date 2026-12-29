/**
 * Owner-grouped year-over-year evidence (slice entry point, see ../assurance/registry.mjs).
 *
 * GET  /api/owner-evidence             staff: comparison grouped by control owner
 * GET  /api/owner-evidence/export.csv  staff: one owner's rows as CSV
 * GET  /api/owner-evidence/guide       staff: cached guide for an owner, period and page
 * POST /api/owner-evidence/guide       admin for any owner, editor for their own owner group
 *
 * An owner is named either by the opaque group id from the comparison or by
 * the full owner identity. Grouping and authorization always compare full
 * normalized identities, never truncated ones.
 *
 * Auditors and guests get 403; the existing rules give them no control register
 * access. Guides are advisory and never change a record other than the stored
 * guide itself. A guide built from file content is never served while the
 * evidence key is locked. Nothing here runs in the worker; there are no
 * background jobs.
 */
import { can } from "../../policy.mjs";
import { aiStatus } from "../../ai-advisor.mjs";
import { advisory, readAISettings } from "../../ai-invoke.mjs";
import { assertNotProtected } from "../../encryption-guard.mjs";
import { log } from "../../crypto.mjs";
import { assuranceKinds } from "../assurance/kinds.mjs";
import { compareOwners, groupIdOf, ownerKey, publicGroup, resolvePeriods, UNASSIGNED } from "./compare.mjs";
import { csvName, ownerCsv } from "./csv.mjs";
import { generateGuide, guideId, inputHash, pageOf, RETRY_AFTER_MS } from "./guide.mjs";

const recordId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const groupPattern = /^(?:[a-f0-9]{40}|unassigned)$/;
const periodKey = /^(?:rolling-(?:prior-)?\d{4}-\d{2}-\d{2}|audit-[a-f0-9-]{36})$/;
const MAX_OWNER = 4000;

async function records(db) {
  const [controls, vault, history, mappings, reviews, audits, events] = await Promise.all(
    ["controls", "evidence-vault", "history", "evidence-mapping", "evidence-reviews", "audits", "events"].map(k => db.list(k)));
  return { controls, vault, history, mappings, reviews, audits, events: events.filter(e => e?.action === "review") };
}

/** Owner group id from a group id or a full owner identity. undefined when invalid. */
export function groupFrom(value) {
  if (typeof value !== "string" || !value.trim() || value.length > MAX_OWNER) return undefined;
  return groupPattern.test(value) ? value : groupIdOf(ownerKey(value));
}

/** Parse audit and prior params. Returns {query} or {status}. */
function auditQuery(source) {
  const audit = source?.audit || undefined, prior = source?.prior || undefined;
  if ((audit && !recordId.test(String(audit))) || (prior && !recordId.test(String(prior)))) return { status: 400 };
  return { query: { audit, prior } };
}

async function load(db, source, user, extra = {}) {
  const parsed = auditQuery(source);
  if (parsed.status) return { status: parsed.status, body: { message: "Invalid audit id." } };
  const data = await records(db);
  const periods = resolvePeriods(parsed.query, data.audits);
  if (periods.error) return { status: periods.status, body: { message: periods.error } };
  return { data, periods, view: compareOwners(data, { periods, email: user.email || "", ...extra }) };
}

const refuse = (res, error) => {
  if (error?.status === 423) return res.status(423).json({ message: error.message || "Protected data is locked.", code: error.code, advisory });
  return res.sendStatus(500);
};

/** Editors may generate only for the owner group whose full identity matches their own email. */
export const mayGenerate = (user, group) =>
  user?.role === "admin" || (user?.role === "editor" && !!user.email && ownerKey(user.email) !== UNASSIGNED &&
    groupIdOf(ownerKey(user.email)) === group);

function pageParam(value) {
  if (value === undefined || value === "") return 0;
  const page = Number(value);
  return Number.isInteger(page) && page >= 0 && page < 1000 ? page : undefined;
}

async function guideContext(db, env, body, user) {
  const group = groupFrom(body?.owner);
  if (group === undefined) return { status: 400, body: { message: "Choose an owner." } };
  const page = pageParam(body?.page);
  if (page === undefined) return { status: 400, body: { message: "Invalid page." } };
  const loaded = await load(db, body, user, { group });
  if (loaded.status) return loaded;
  const { periods, view } = loaded;
  if (body?.period !== undefined && (!periodKey.test(String(body.period)) || body.period !== periods.current.key))
    return { status: 409, body: { message: "The period changed. Reload and try again." } };
  const entry = view.owners.find(g => g.id === group);
  if (!entry) return { status: 404, body: { message: "Owner unavailable." } };
  const missing = entry.controls.filter(r => r.status === "missing");
  const { pages, rows } = pageOf(missing, page);
  if (page >= pages) return { status: 404, body: { message: "Page unavailable." } };
  const settings = await readAISettings(db);
  const ai = aiStatus(env);
  const hash = inputHash(entry.owner, periods, rows, entry.artifacts,
    { ai: ai.enabled, provider: ai.provider || null, model: ai.model || null, content: settings.contentAccess });
  return { group, key: entry.owner, periods, rows, artifacts: entry.artifacts, hash, page, pages, missing: missing.length,
    id: guideId(entry.owner, periods.current.key, page), label: entry.label };
}

/** A retryable fallback stops being reusable once its cooldown passes. */
const reusable = (stored, hash, now = Date.now()) => !!stored && stored.inputHash === hash &&
  !(stored.retryable && !(now < Date.parse(stored.retryAfter || "")));

/** Content-derived guides are served only while every evidence key used is available. */
async function guardStored(stored) {
  if (stored?.basis !== "content") return;
  await assertNotProtected({ kind: "evidence-vault", purpose: "owner.guide" });
  for (const id of Array.isArray(stored.contentIds) ? stored.contentIds : [])
    await assertNotProtected({ kind: "evidence-vault", id, purpose: "owner.guide" });
}

const view = (stored, context) => stored && {
  owner: stored.owner, group: stored.group, label: stored.label, periodKey: stored.periodKey, period: stored.period,
  generatedAt: stored.generatedAt, method: stored.method, provider: stored.provider, model: stored.model, basis: stored.basis,
  aiNote: stored.aiNote, items: stored.items, retryable: !!stored.retryable, retryAfter: stored.retryAfter || null,
  page: context.page, pages: context.pages, missing: context.missing, current: reusable(stored, context.hash) };

export function mount(app, { db, env = process.env, actorOf = u => u.email || "Operator", rateLimit, readObject }) {
  const staff = (req, res, next) => (can(req.user?.role, "staff") ? next() : res.sendStatus(403));
  const limit = rateLimit ? rateLimit({ windowMs: 60000, limit: 6 }) : (req, res, next) => next();

  app.get("/api/owner-evidence", staff, async (req, res) => {
    const mine = req.query?.mine === "1" || req.query?.mine === "true";
    const loaded = await load(db, req.query, req.user, { mine });
    if (loaded.status) return res.status(loaded.status).json(loaded.body);
    const ai = aiStatus(env);
    res.set("Cache-Control", "private, no-store").json({ ...loaded.view, owners: loaded.view.owners.map(publicGroup), mine,
      email: req.user.email || "", canGenerate: ["admin", "editor"].includes(req.user.role), admin: req.user.role === "admin",
      ai: { enabled: ai.enabled, provider: ai.provider }, advisory });
  });

  app.get("/api/owner-evidence/export.csv", staff, async (req, res) => {
    const group = groupFrom(req.query?.owner);
    if (group === undefined) return res.sendStatus(400);
    const loaded = await load(db, req.query, req.user, { group });
    if (loaded.status) return res.status(loaded.status).json(loaded.body);
    const entry = loaded.view.owners.find(g => g.id === group);
    if (!entry) return res.sendStatus(404);
    res.set("Cache-Control", "private, no-store").type("text/csv; charset=utf-8")
      .attachment(csvName(entry.label)).send(ownerCsv(entry, loaded.periods));
  });

  app.get("/api/owner-evidence/guide", staff, async (req, res) => {
    try {
      await assertNotProtected({ kind: assuranceKinds.ownerGuides, purpose: "owner.guide" });
      const q = req.query || {};
      const context = await guideContext(db, env, { owner: q.owner, period: q.period, audit: q.audit, prior: q.prior, page: q.page }, req.user);
      if (context.status) return res.status(context.status).json(context.body);
      const stored = (await db.list(assuranceKinds.ownerGuides)).find(g => g.id === context.id);
      await guardStored(stored);
      res.set("Cache-Control", "private, no-store").json({ guide: view(stored, context) || null, page: context.page,
        pages: context.pages, missing: context.missing, canGenerate: mayGenerate(req.user, context.group), advisory });
    } catch (error) { return refuse(res, error); }
  });

  app.post("/api/owner-evidence/guide", limit, async (req, res) => {
    if (!["admin", "editor"].includes(req.user?.role)) return res.sendStatus(403);
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      if (Object.keys(body).some(k => !["owner", "period", "audit", "prior", "page"].includes(k))) return res.sendStatus(400);
      const group = groupFrom(body.owner);
      if (group !== undefined && !mayGenerate(req.user, group)) return res.sendStatus(403);
      await assertNotProtected({ kind: assuranceKinds.ownerGuides, purpose: "owner.guide" });
      const context = await guideContext(db, env, body, req.user);
      if (context.status) return res.status(context.status).json(context.body);
      const cached = (await db.list(assuranceKinds.ownerGuides)).find(g => g.id === context.id);
      if (reusable(cached, context.hash)) {
        await guardStored(cached);
        return res.json({ guide: view(cached, context), cached: true, advisory });
      }
      const actor = actorOf(req.user);
      const built = await generateGuide({ env, db, readObject, actor, actorRole: req.user.role, owner: context.key,
        periods: context.periods, rows: context.rows, artifacts: context.artifacts });
      const now = Date.now();
      const row = { owner: context.key, group: context.group, label: context.label, periodKey: context.periods.current.key,
        page: context.page, period: { current: context.periods.current, prior: context.periods.prior }, inputHash: context.hash,
        generatedAt: new Date(now).toISOString(), generatedBy: actor, ...built,
        retryAfter: built.retryable ? new Date(now + RETRY_AFTER_MS).toISOString() : null };
      await db.put(assuranceKinds.ownerGuides, row, context.id);
      await db.put("events", { kind: assuranceKinds.ownerGuides, title: "Owner evidence guide", action: "owner.guide",
        record: context.id, actor, outcome: built.method, controls: built.items.length });
      res.json({ guide: view({ ...row, id: context.id }, context), cached: false, advisory });
    } catch (error) {
      if (error?.status !== 423) log("failed", console.info, { source: "owner-guide" });
      return refuse(res, error);
    }
  });
}

export const workerJobs = [];
export const apiJobs = [];
