import { createHash } from "node:crypto";
import { advisory } from "../../ai-invoke.mjs";
import { assertNotProtected } from "../../encryption-guard.mjs";
import { can } from "../../policy.mjs";
import { assuranceKinds } from "../assurance/kinds.mjs";
import { reviewFields } from "../evidence-storage/review.mjs";
import { assessWithAI, scopeFor, withoutAI } from "./ai.mjs";
import { linkedControls, rubricVerdict } from "./rubric.mjs";

const vault = "evidence-vault";
const kind = assuranceKinds.evidenceVerdicts;
const path = "/api/evidence/:id/verdict";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const binding = row => ({
  evidenceId: row.id, revision: row.revision || "", digest: row.digest || "",
  atVersion: new Date(row.updated).toISOString(),
});
const current = (row, result) => row && result &&
  Object.entries(binding(row)).every(([key, value]) => result[key] === value);
const reject = (res, status) => res.status(status).json({ advisory });

async function assess(req, res, deps, save) {
  const { id } = req.params;
  const { db, actorOf } = deps;
  const role = req.user?.role;
  if (!can(role, save ? "write" : "read", vault)) return reject(res, 403);
  if (!uuid.test(id) || (save && (Number(req.get("content-length")) > 256 || typeof req.body?.useAI !== "boolean" ||
      Object.keys(req.body).length !== 1))) return reject(res, 400);

  const guard = () => assertNotProtected(scopeFor(id));
  await guard();
  const row = (await db.list(vault)).find(item => item.id === id);
  if (!row) {
    await guard();
    if (save) return reject(res, 404);
    return res.json({ ...withoutAI(rubricVerdict(null), "No evidence record."), stored: false, advisory });
  }
  const actor = actorOf(req.user);
  const [controls, mapping, audits, requests, history, fields] = await Promise.all([
    db.list("controls"), db.list("evidence-mapping"), db.list("audits"), db.list("auditor"),
    db.list("history"), reviewFields(db, actor, role === "admin"),
  ]);
  const review = fields(row);
  const linked = linkedControls(row, controls, mapping);
  const base = rubricVerdict(row, { controls: linked, mapping, audits, requests, history, review });
  // A saved assessment also expires when its rubric checks or control context change.
  const inputHash = createHash("sha256").update(JSON.stringify([
    base, review.reviewId, linked.map(c => [c.id, c.title, c["Test procedure"], c["Cadence days"]]),
  ])).digest("hex");
  const result = { ...binding(row), inputHash, assessedAt: new Date().toISOString(), assessedBy: actor };
  if (!save) {
    const saved = (await db.list(kind)).find(item => item.id === id);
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
    if (!current(latest, record)) return false;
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
  app.get(path, route(false));
  app.post(path, deps.rateLimit({
    windowMs: 60000, limit: 10, handler: (_req, res) => reject(res, 429),
    skip: req => !can(req.user?.role, "write", vault),
  }), route(true));
}

export const workerJobs = [];
export const apiJobs = [];
