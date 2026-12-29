/**
 * Owner-grouped year-over-year evidence (slice entry point, see ../assurance/registry.mjs).
 *
 * GET  /api/owner-evidence             staff: comparison grouped by control owner
 * GET  /api/owner-evidence/export.csv  staff: one owner's rows as CSV
 * GET  /api/owner-evidence/guide       staff: cached guide for an owner and period
 * POST /api/owner-evidence/guide       admin for any owner, editor for their own owner group
 *
 * Auditors and guests get 403; the existing rules give them no control register
 * access. Guides are advisory and never change a record other than the stored
 * guide itself. Nothing here runs in the worker; there are no background jobs.
 */
import { can } from "../../policy.mjs";
import { aiStatus } from "../../ai-advisor.mjs";
import { advisory, readAISettings } from "../../ai-invoke.mjs";
import { assertNotProtected } from "../../encryption-guard.mjs";
import { log } from "../../crypto.mjs";
import { assuranceKinds } from "../assurance/kinds.mjs";
import { compareOwners, ownerKey, priorArtifacts, resolvePeriods } from "./compare.mjs";
import { csvName, ownerCsv } from "./csv.mjs";
import { generateGuide, guideId, inputHash } from "./guide.mjs";

const recordId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const periodKey = /^(?:rolling-(?:prior-)?\d{4}-\d{2}-\d{2}|audit-[a-f0-9-]{36})$/;
const text = (value, max) => typeof value === "string" && value.length <= max ? value : undefined;

async function records(db) {
  const [controls, vault, history, mappings, reviews, audits] = await Promise.all(
    ["controls", "evidence-vault", "history", "evidence-mapping", "evidence-reviews", "audits"].map(k => db.list(k)));
  return { controls, vault, history, mappings, reviews, audits };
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

/** Editors may generate only for the owner group that matches their own email. */
export const mayGenerate = (user, owner) =>
  user?.role === "admin" || (user?.role === "editor" && !!user.email && ownerKey(user.email) === owner);

async function guideContext(db, env, body, user) {
  const owner = text(body?.owner, 200);
  if (owner === undefined || !owner.trim()) return { status: 400, body: { message: "Choose an owner." } };
  const key = ownerKey(owner);
  const loaded = await load(db, body, user, { owner: key });
  if (loaded.status) return loaded;
  const { data, periods, view } = loaded;
  if (body?.period !== undefined && (!periodKey.test(String(body.period)) || body.period !== periods.current.key))
    return { status: 409, body: { message: "The period changed. Reload and try again." } };
  const group = view.owners.find(g => g.owner === key);
  if (!group) return { status: 404, body: { message: "Owner unavailable." } };
  const rows = group.controls.filter(r => r.status === "missing");
  const artifacts = priorArtifacts(data, periods, rows.map(r => r.controlId));
  const settings = await readAISettings(db);
  const hash = inputHash(key, periods, rows, artifacts, { ai: aiStatus(env).enabled, content: settings.contentAccess });
  return { key, periods, rows, artifacts, hash, id: guideId(key, periods.current.key), label: group.label };
}

const view = (stored, hash) => stored && {
  owner: stored.owner, label: stored.label, periodKey: stored.periodKey, period: stored.period, generatedAt: stored.generatedAt,
  method: stored.method, provider: stored.provider, model: stored.model, basis: stored.basis, aiNote: stored.aiNote,
  items: stored.items, current: hash ? stored.inputHash === hash : undefined };

export function mount(app, { db, env = process.env, actorOf = u => u.email || "Operator", rateLimit, readObject }) {
  const staff = (req, res, next) => (can(req.user?.role, "staff") ? next() : res.sendStatus(403));
  const limit = rateLimit ? rateLimit({ windowMs: 60000, limit: 6 }) : (req, res, next) => next();

  app.get("/api/owner-evidence", staff, async (req, res) => {
    const mine = req.query?.mine === "1" || req.query?.mine === "true";
    const loaded = await load(db, req.query, req.user, { mine });
    if (loaded.status) return res.status(loaded.status).json(loaded.body);
    const ai = aiStatus(env);
    res.set("Cache-Control", "private, no-store").json({ ...loaded.view, mine, email: req.user.email || "",
      canGenerate: ["admin", "editor"].includes(req.user.role), admin: req.user.role === "admin",
      ai: { enabled: ai.enabled, provider: ai.provider }, advisory });
  });

  app.get("/api/owner-evidence/export.csv", staff, async (req, res) => {
    const owner = text(req.query?.owner, 200);
    if (owner === undefined || !owner.trim()) return res.sendStatus(400);
    const loaded = await load(db, req.query, req.user, { owner: ownerKey(owner) });
    if (loaded.status) return res.status(loaded.status).json(loaded.body);
    const group = loaded.view.owners[0];
    if (!group) return res.sendStatus(404);
    res.set("Cache-Control", "private, no-store").type("text/csv; charset=utf-8")
      .attachment(csvName(group.label)).send(ownerCsv(group, loaded.periods));
  });

  app.get("/api/owner-evidence/guide", staff, async (req, res) => {
    try {
      await assertNotProtected({ kind: assuranceKinds.ownerGuides, purpose: "owner.guide" });
      const context = await guideContext(db, env, { owner: req.query?.owner, period: req.query?.period, audit: req.query?.audit, prior: req.query?.prior }, req.user);
      if (context.status) return res.status(context.status).json(context.body);
      const stored = (await db.list(assuranceKinds.ownerGuides)).find(g => g.id === context.id);
      res.set("Cache-Control", "private, no-store").json({ guide: view(stored, context.hash) || null,
        canGenerate: mayGenerate(req.user, context.key), advisory });
    } catch (error) { return refuse(res, error); }
  });

  app.post("/api/owner-evidence/guide", limit, async (req, res) => {
    if (!["admin", "editor"].includes(req.user?.role)) return res.sendStatus(403);
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      if (Object.keys(body).some(k => !["owner", "period", "audit", "prior"].includes(k))) return res.sendStatus(400);
      if (typeof body.owner === "string" && !mayGenerate(req.user, ownerKey(body.owner))) return res.sendStatus(403);
      await assertNotProtected({ kind: assuranceKinds.ownerGuides, purpose: "owner.guide" });
      const context = await guideContext(db, env, body, req.user);
      if (context.status) return res.status(context.status).json(context.body);
      const all = await db.list(assuranceKinds.ownerGuides);
      const cached = all.find(g => g.id === context.id);
      if (cached && cached.inputHash === context.hash)
        return res.json({ guide: view(cached, context.hash), cached: true, advisory });
      const actor = actorOf(req.user);
      const built = await generateGuide({ env, db, readObject, actor, actorRole: req.user.role, owner: context.key,
        periods: context.periods, rows: context.rows, artifacts: context.artifacts });
      const row = { owner: context.key, label: context.label, periodKey: context.periods.current.key,
        period: { current: context.periods.current, prior: context.periods.prior }, inputHash: context.hash,
        generatedAt: new Date().toISOString(), generatedBy: actor, ...built };
      await db.put(assuranceKinds.ownerGuides, row, context.id);
      await db.put("events", { kind: assuranceKinds.ownerGuides, title: "Owner evidence guide", action: "owner.guide",
        record: context.id, actor, outcome: built.method, controls: built.items.length });
      res.json({ guide: view({ ...row, id: context.id }, context.hash), cached: false, advisory });
    } catch (error) {
      if (error?.status !== 423) log("failed", console.info, { source: "owner-guide" });
      return refuse(res, error);
    }
  });
}

export const workerJobs = [];
export const apiJobs = [];
