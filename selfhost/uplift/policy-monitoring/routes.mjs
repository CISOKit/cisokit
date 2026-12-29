import { randomUUID } from "node:crypto";
import { advisory } from "../../ai-invoke.mjs";
import { protectionStatus } from "../../encryption-guard.mjs";
import { can } from "../../policy.mjs";
import { assuranceKinds as kinds } from "../assurance/kinds.mjs";
import { draftFields, ensurePublication } from "../policies/routes.mjs";
import { allResults } from "./baseline.mjs";
import { enrichMonitor } from "./ai.mjs";
import { configure, dataOf, iso, notePolicyChange, recent, runMonitor, saveSettings, scope, settingsOf } from "./schedule.mjs";

export { notePolicyChange };
export const workerJobs = [runMonitor];
export const apiJobs = [enrichMonitor];
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const base = "/api/policy-monitoring";
const response = (res, status, body) => res.status(status).json({ ...body, advisory });
const problem = (status, message) => ({ status, message });

function access(action) {
  return async (req, res, next) => {
    if (!can(req.user?.role, action, "policies")) return res.sendStatus(403);
    res.set("Cache-Control", "no-store");
    if ((await protectionStatus(scope)).protected) return response(res, 423, { message: "Protected data is locked." });
    if (req.body != null && (typeof req.body !== "object" || Array.isArray(req.body) ||
        Buffer.byteLength(JSON.stringify(req.body)) > 1024)) return res.sendStatus(400);
    next();
  };
}

function publicSettings({ enabled, cadenceHours, useAI, lastRunAt, nextRunAt, pendingReason }) {
  return { enabled, cadenceHours, useAI, lastRunAt, nextRunAt, pendingReason };
}

async function overview(store, writable) {
  const settings = await settingsOf(store);
  const runs = await recent(store, 10);
  const [run] = runs;
  const trend = runs.filter(r => r.baselineCounts || r.method === "baseline")
    .map(r => ({ finishedAt: r.finishedAt, counts: r.baselineCounts ?? r.counts })).reverse();
  const current = run ? (await store.list(kinds.policySuggestions)).filter(s => s.runId === run.runId) : [];
  const suggestions = current.filter(s => s.state === "Open").map(s => ({ ...dataOf(s), id: s.suggestionId }));
  const accepted = new Map(current.filter(s => s.state === "Accepted").map(s => [s.requirementId, s.acceptedDraftPolicyId]));
  const results = allResults(run).map(row => accepted.has(row.requirementId)
    ? { ...row, pendingDraftId: accepted.get(row.requirementId) } : row);
  const policies = writable && suggestions.length ? (await store.list("policies"))
    .filter(p => p["Review state"] !== "In review")
    .map(p => ({ id: p.id, title: p.title, revision: p.revision ?? "", state: p["Review state"] || "Draft" })) : [];
  const latest = run && { id: run.runId, startedAt: run.startedAt, finishedAt: run.finishedAt, trigger: run.trigger,
    counts: run.counts, drift: run.drift, results, checked: run.results.length, method: run.method, aiPending: run.aiPending,
    aiReason: run.aiReason, requirementLimit: run.requirementLimit, total: run.total };
  return { settings: publicSettings(settings), trend, latest: latest || null, suggestions, policies };
}

// Use the lifecycle's field validation and immutable publication snapshot.
// A suggestion can start a new policy or append to a selected working copy.
async function addDraft(store, item, body, actor) {
  const policy = body.policyId ? await store.lockRecord("policies", body.policyId, true) : null;
  if (body.policyId && (!policy || (policy.revision ?? "") !== body.revision || policy["Review state"] === "In review"))
    return problem(409, "The selected policy changed or is in review. Refresh before adding text.");
  const text = [policy?.["Policy text"], item.proposedText].filter(Boolean).join("\n\n");
  const { data, problem: invalid } = draftFields({
    title: policy?.title ?? "Policy for " + item.requirementId, "Policy text": text,
  }, policy || {});
  if (invalid) return problem(invalid.status, invalid.body.message);
  const published = policy?.["Review state"] === "Approved";
  if (published) await ensurePublication(store, policy, { publishedAt: policy.publishedAt || policy.updated,
    backfilled: !policy.publishedAt });
  if (policy) await store.put("history", { kind: "policies", previous: policy });
  const next = { ...(policy ? dataOf(policy) : { createdAt: iso(Date.now()), createdBy: actor }), ...data,
    editedBy: actor, revision: randomUUID(), version: (Number(policy?.version) || 1) + Number(published),
    "Review state": "Draft", approvals: [] };
  if (published) next.changeNote = "";
  for (const key of ["approvedBy", "publishedAt", "publishedVersion", "submittedAt", "submittedBy", "returnNote"]) delete next[key];
  const id = await store.put("policies", next, policy?.id);
  await store.put("events", { title: "Add monitoring suggestion to policy draft", kind: "policies", record: id,
    action: published ? "revise" : policy ? "update" : "create", actor, version: next.version });
  await notePolicyChange(store);
  return { acceptedDraftPolicyId: id };
}

async function decide(store, id, accept, body, actor) {
  const [run] = await recent(store, 1);
  const item = (await store.list(kinds.policySuggestions)).find(s => s.suggestionId === id && s.runId === run?.runId);
  if (!item || item.state !== "Open") return problem(409, "This suggestion is no longer open. Refresh the results.");
  const change = accept ? await addDraft(store, item, body, actor) : {};
  if (change.status) return change;
  const decision = { ...change, state: accept ? "Accepted" : "Dismissed", decidedBy: actor, decidedAt: iso(Date.now()) };
  await store.put(kinds.policySuggestions, { ...dataOf(item), ...decision }, item.id);
  await store.put("events", { title: decision.state + " policy suggestion", actor, kind: kinds.policySuggestions,
    record: id, runId: run.runId, requirementId: item.requirementId, ...decision });
  return decision;
}

export function mount(app, { db, actorOf, rateLimit }) {
  app.get(base, access("staff"), async (req, res) => {
    response(res, 200, await overview(db, can(req.user.role, "write", "policies")));
  });
  app.put(base + "/settings", access("admin"), async (req, res) => {
    const { enabled, cadenceHours, useAI } = req.body || {};
    if (typeof enabled !== "boolean" || typeof useAI !== "boolean" || ![24, 72, 168].includes(cadenceHours) ||
        Object.keys(req.body).length !== 3) return res.sendStatus(400);
    const actor = actorOf(req.user);
    const settings = await db.withCollectionLock(async store => {
      const changes = { enabled, cadenceHours, useAI };
      const saved = await configure(store, changes, actor, Date.now());
      await store.put("events", { kind: kinds.policyMonitor, title: "Update policy monitoring", actor, ...changes });
      return saved;
    });
    response(res, 200, { settings: publicSettings(settings) });
  });
  app.post(base + "/run", access("admin"), rateLimit({ windowMs: 60000, limit: 2 }), async (req, res) => {
    if (Object.keys(req.body || {}).length) return res.sendStatus(400);
    const queued = await db.withCollectionLock(async store => {
      const settings = await settingsOf(store, true);
      if (!settings.enabled) return false;
      await saveSettings(store, { ...settings, pendingReason: "manual", nextRunAt: iso(Date.now()) });
      await store.put("events", { kind: kinds.policyMonitor, title: "Queue policy check", actor: actorOf(req.user) });
      return true;
    });
    response(res, queued ? 202 : 409, { queued });
  });
  for (const action of ["accept", "dismiss"]) {
    app.post(base + "/suggestions/:id/" + action, access("write"), async (req, res) => {
      const body = req.body ?? {};
      if (!uuid.test(req.params.id)) return res.sendStatus(404);
      if (Object.keys(body).length && (action === "dismiss" || Object.keys(body).length !== 2 ||
          typeof body.policyId !== "string" || !uuid.test(body.policyId) ||
          typeof body.revision !== "string" || body.revision.length > 100)) return res.sendStatus(400);
      const result = await db.withCollectionLock(store =>
        decide(store, req.params.id, action === "accept", body, actorOf(req.user)));
      response(res, result.status || 200, result);
    });
  }
}
