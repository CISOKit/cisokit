import { createHash } from "node:crypto";
import { advisory } from "../../ai-invoke.mjs";
import { assertNotProtected } from "../../encryption-guard.mjs";
import { can } from "../../policy.mjs";
import { assuranceKinds } from "../assurance/kinds.mjs";
import { assessWithAI, scopeFor, withoutAI } from "./ai.mjs";
import { hasArtifact, linkedControls, rubricVerdict } from "./rubric.mjs";

const vault = "evidence-vault";
const kind = assuranceKinds.evidenceVerdicts;
const path = "/api/evidence/:id/verdict";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const versionFields = row => ({
  revision: row.revision || "", digest: row.digest || "",
  atVersion: new Date(row.updated).toISOString(),
});
// Human reviews and verdicts share revision, fingerprint and update-time bindings.
const sameVersion = (row, result) => row && result &&
  Object.entries(versionFields(row)).every(([key, value]) => result[key] === value);
const current = (row, result) => sameVersion(row, result) && row.id === result.evidenceId;
const retired = row => row.archivedAt || row.supersededBy;
const reject = (res, status) => res.status(status).json({ advisory });

async function contextFor(db, row) {
  if (!hasArtifact(row)) return { controls: [] };
  // These encrypted collections have no lookup index on evidence ID.
  const mapping = (await db.list("evidence-mapping")).filter(m => m.Evidence === row.id);
  const ids = [...new Set([row.Control, ...mapping.map(m => m.Control)])].filter(id => uuid.test(id));
  // Bound point queries for heavily mapped artifacts. Each lockRecord here is a separate short transaction.
  const controls = ids.length <= 8
    ? (await Promise.all(ids.map(id => db.lockRecord("controls", id)))).filter(Boolean)
    : linkedControls(row, await db.list("controls"), mapping);
  const audits = (await db.list("audits")).filter(a => a["Period start"] && a["Period end"]);
  const requests = audits.length ? (await db.list("auditor")).filter(r => r.evidenceId === row.id) : [];
  const history = (await db.list("history")).filter(h => h.kind === vault && h.previous?.id === row.id);
  const review = await db.lockRecord("evidence-reviews", row.id);
  return { controls, mapping, audits, requests, history, review: sameVersion(row, review) ? review : undefined };
}

async function assess(req, res, deps, save) {
  const { id } = req.params;
  const { db, actorOf } = deps;
  const role = req.user?.role;
  if (!can(role, save ? "write" : "read", vault)) return reject(res, 403);
  if (!uuid.test(id) || (save && (Number(req.get("content-length")) > 256 || typeof req.body?.useAI !== "boolean" ||
      Object.keys(req.body).length !== 1))) return reject(res, 400);

  const guard = () => assertNotProtected(scopeFor(id));
  await guard();
  const row = await db.lockRecord(vault, id, true);
  if (!row) {
    await guard();
    if (save) return reject(res, 404);
    return res.json({ ...withoutAI(rubricVerdict(null), "No evidence record."), stored: false, advisory });
  }
  if (save && retired(row)) return reject(res, 409);
  const actor = actorOf(req.user);
  const context = await contextFor(db, row);
  const { controls: linked, review } = context;
  const base = rubricVerdict(row, context);
  // A saved assessment also expires when its rubric checks or control context change.
  const inputHash = createHash("sha256").update(JSON.stringify([
    base, review?.reviewId, linked.map(c => [c.id, c.title, c["Test procedure"], c["Cadence days"]]),
  ])).digest("hex");
  const result = { evidenceId: id, ...versionFields(row), inputHash, assessedAt: new Date().toISOString(), assessedBy: actor };
  if (!save) {
    const saved = await db.lockRecord(kind, id, true);
    await guard();
    if (current(row, saved) && saved.inputHash === inputHash)
      return res.json({ ...saved, stored: true, advisory });
    return res.json({ ...result, ...withoutAI(base, "Automatic rubric check."), stored: false, advisory });
  }

  const assessment = req.body.useAI && base.verdict !== "missing"
    ? await assessWithAI(deps, { row, controls: linked, actor, actorRole: role, base })
    : withoutAI(base, req.body.useAI ? "No artifact attached." : "Rubric only selected.");
  const record = { ...result, ...assessment };
  // Never hold the database lock over a provider request.
  const stored = await db.transaction(async store => {
    const latest = await store.lockRecord(vault, id, true);
    await guard();
    if (!current(latest, record) || retired(latest)) return false;
    await store.put(kind, record, id);
    return true;
  });
  if (!stored) return reject(res, 409);
  await guard();
  res.json({ ...record, stored: true, advisory });
}

export function mount(app, deps) {
  const route = save => async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try { await assess(req, res, deps, save); }
    catch (error) {
      if (error?.status === 423) return reject(res, 423);
      throw error;
    }
  };
  app.get(path, deps.rateLimit({
    windowMs: 60000, limit: 60, handler: (_req, res) => reject(res, 429),
    keyGenerator: req => deps.actorOf(req.user).trim().toLowerCase(),
    skip: req => !can(req.user?.role, "read", vault),
  }), route(false));
  app.post(path, deps.rateLimit({
    windowMs: 60000, limit: 10, handler: (_req, res) => reject(res, 429),
    skip: req => !can(req.user?.role, "write", vault),
  }), route(true));
}

export const workerJobs = [];
export const apiJobs = [];
