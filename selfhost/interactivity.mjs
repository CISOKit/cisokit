/** Staff workflows, control history and role-checked mutations. */
import { manualDecision } from "./policy-exceptions.mjs";
import { createHash } from "node:crypto";
import { sections, choices } from "./model.mjs";
import { can } from "./policy.mjs";
import { validDate, versionsFor } from "./audit-period.mjs";
import { accessEdit, invalidateReviews } from "./reviews.mjs";
import { revocationAction } from "./workflows.mjs";

const DAY = 86400000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const closed = status => /^(done|closed|complete|completed|resolved)$/i.test(status || "");
const text = (value, max) => typeof value === "string" && value.length <= max;

export const LAYOUT_LIMIT = 4096;
export const BULK_LIMIT = 200;
export const bulkKinds = ["controls", "actions", "access", "evidence-mapping"];
export const bulkFields = ["Owner", "Cadence days", "Status", "Decision", "Due date"];

// Stable per user record id, so each person keeps exactly one saved layout.
export function preferenceId(actor, name) {
  const h = createHash("sha256").update("cisokit-preference:" + name + ":" + actor.toLowerCase()).digest("hex");
  return [h.slice(0, 8), h.slice(8, 12), "4" + h.slice(13, 16), "8" + h.slice(17, 20), h.slice(20, 32)].join("-");
}

// Accepts only {version:1, widgets:[{id, visible}]} under 4 KB. Returns null when invalid.
export function overviewLayout(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (Buffer.byteLength(JSON.stringify(body)) > LAYOUT_LIMIT) return null;
  if (Object.keys(body).some(k => !["version", "widgets"].includes(k))) return null;
  if (body.version !== 1 || !Array.isArray(body.widgets) || body.widgets.length > 64) return null;
  const seen = new Set();
  const widgets = [];
  for (const w of body.widgets) {
    if (!w || typeof w !== "object" || Array.isArray(w)) return null;
    if (Object.keys(w).some(k => !["id", "visible"].includes(k))) return null;
    if (typeof w.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(w.id) || seen.has(w.id)) return null;
    if (typeof w.visible !== "boolean") return null;
    seen.add(w.id);
    widgets.push({ id: w.id, visible: w.visible });
  }
  return { version: 1, widgets };
}

// Normalizes the optional risk field to unique, existing control IDs joined by ", ".
// Returns null when any entry is not a known control.
export function mitigatingControls(value, controls) {
  if (!value) return "";
  const known = new Set(controls.map(c => c.id));
  const ids = [...new Set(value.split(",").map(s => s.trim()).filter(Boolean))];
  if (ids.length > 100 || ids.some(id => !known.has(id))) return null;
  return ids.join(", ");
}

// Validates a bulk "set" object for one kind. Returns the normalized changes or null.
export function bulkChanges(kind, set) {
  if (!bulkKinds.includes(kind) || !set || typeof set !== "object" || Array.isArray(set)) return null;
  const keys = Object.keys(set);
  if (!keys.length) return null;
  const changes = {};
  for (const key of keys) {
    if (!bulkFields.includes(key) || !sections[kind].includes(key)) return null;
    const value = set[key];
    if (!text(value, 200)) return null;
    const v = value.trim();
    if (key === "Cadence days" && !/^[1-9][0-9]{0,3}$/.test(v)) return null;
    if (key === "Due date" && !validDate(v)) return null;
    if (key === "Decision" && !choices.Decision.includes(v)) return null;
    if (key === "Status" && !v) return null;
    changes[key] = v;
  }
  return changes;
}

// Control Compliance Playbook checklist ticks, shared by the team for each control.
export const PROGRESS_STEPS = 64;
const stepId = /^[a-z0-9][a-z0-9-]{0,63}$/;
export function progressId(controlId) {
  return preferenceId("control:" + controlId, "playbook-progress");
}
// Accepts {done:[stepId...]}. Returns unique step IDs in order, or null when invalid.
export function playbookSteps(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (Object.keys(body).some(k => !["version", "done"].includes(k))) return null;
  if (body.version !== undefined && body.version !== 1) return null;
  if (!Array.isArray(body.done) || body.done.length > PROGRESS_STEPS) return null;
  if (body.done.some(s => typeof s !== "string" || !stepId.test(s))) return null;
  return [...new Set(body.done)];
}
// Accepts {step, done:boolean} for a single tick. Returns null when invalid.
export function playbookTick(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (Object.keys(body).some(k => !["step", "done"].includes(k))) return null;
  if (typeof body.step !== "string" || !stepId.test(body.step) || typeof body.done !== "boolean") return null;
  return { step: body.step, done: body.done };
}

// Keeps records whose time falls inside [from, to] by calendar day in UTC.
export function timelineWindow(query, now = Date.now()) {
  const to = query.to ?? new Date(now).toISOString().slice(0, 10);
  if (typeof to !== "string" || !validDate(to)) return null;
  const from = query.from ?? new Date(Date.parse(to) - 365 * DAY).toISOString().slice(0, 10);
  if (typeof from !== "string" || !validDate(from) || from > to) return null;
  return { from, to, start: Date.parse(from), end: Date.parse(to) + DAY };
}

async function currentEvidence(store, id) {
  const file = await store.lockRecord("evidence-vault", id);
  return file && !file.archivedAt && !file.supersededBy;
}

export function mountInteractivity(app, { db, actorOf }) {
  const staffOnly = (req, res, next) => (can(req.user.role, "staff") ? next() : res.sendStatus(403));
  const writer = kind => (req, res, next) => (can(req.user.role, "write", kind) ? next() : res.sendStatus(403));
  const stamp = () => new Date().toISOString();

  app.get("/api/preferences/overview-layout", staffOnly, async (req, res) => {
    const id = preferenceId(actorOf(req.user), "overview-layout");
    const saved = (await db.list("preferences")).find(row => row.id === id);
    res.json(saved?.layout ?? { version: 1, widgets: [] });
  });
  app.put("/api/preferences/overview-layout", staffOnly, async (req, res) => {
    if (Buffer.byteLength(JSON.stringify(req.body ?? null)) > LAYOUT_LIMIT) return res.sendStatus(413);
    const layout = overviewLayout(req.body);
    if (!layout) return res.sendStatus(400);
    const actor = actorOf(req.user);
    await db.put("preferences", { title: "Overview layout", name: "overview-layout", owner: actor, layout },
      preferenceId(actor, "overview-layout"));
    res.json(layout);
  });

  // Checklist ticks live in the tenant store, so they survive reloads and other browsers.
  const progressOf = async (store, controlId) => {
    const saved = (await store.list("playbook-progress")).find(row => row.id === progressId(controlId));
    return saved
      ? { version: 1, control: controlId, done: saved.done || [], updatedAt: saved.at || "", updatedBy: saved.actor || "" }
      : { version: 1, control: controlId, done: [], updatedAt: "", updatedBy: "" };
  };
  const controlExists = async id => uuid.test(id) && (await db.list("controls")).some(c => c.id === id);
  const saveProgress = async (store, controlId, done, actor) => {
    const at = stamp();
    await store.put("playbook-progress", { title: "Playbook progress", control: controlId, done, actor, at },
      progressId(controlId));
    await store.put("events", { title: "Playbook checklist", action: "checklist", kind: "controls", record: controlId,
      steps: done.length, actor, at });
    return { version: 1, control: controlId, done, updatedAt: at, updatedBy: actor };
  };
  app.get("/api/controls/:id/playbook-progress", staffOnly, async (req, res) => {
    if (!(await controlExists(req.params.id))) return res.sendStatus(404);
    res.json(await progressOf(db, req.params.id));
  });
  app.put("/api/controls/:id/playbook-progress", writer("controls"), async (req, res) => {
    const done = playbookSteps(req.body);
    if (!done) return res.sendStatus(400);
    if (!(await controlExists(req.params.id))) return res.sendStatus(404);
    res.json(await db.withCollectionLock(store => saveProgress(store, req.params.id, done, actorOf(req.user))));
  });
  app.patch("/api/controls/:id/playbook-progress", writer("controls"), async (req, res) => {
    const tick = playbookTick(req.body);
    if (!tick) return res.sendStatus(400);
    if (!(await controlExists(req.params.id))) return res.sendStatus(404);
    const outcome = await db.withCollectionLock(async store => {
      const current = (await progressOf(store, req.params.id)).done;
      const next = tick.done ? [...new Set([...current, tick.step])] : current.filter(s => s !== tick.step);
      if (next.length > PROGRESS_STEPS) return null;
      return saveProgress(store, req.params.id, next, actorOf(req.user));
    });
    if (!outcome) return res.sendStatus(400);
    res.json(outcome);
  });

  app.post("/api/controls/:id/runs", writer("controls"), async (req, res) => {
    const {id, owner, dueDate, status, note = "", evidenceId = ""} = req.body ?? {};
    const pending = ["Scheduled", "In progress"].includes(status);
    if (!uuid.test(req.params.id) || (id !== undefined && (!text(id,36) || !uuid.test(id))) ||
        !text(owner,200) || !owner.trim() || !validDate(dueDate) || !text(note,2000) ||
        (!pending && !["Passed","Failed","Exception"].includes(status)) ||
        !text(evidenceId,36) || (evidenceId && !uuid.test(evidenceId))) return res.sendStatus(400);
    const actor = actorOf(req.user);
    const saved = await db.transaction(async store => {
      // Serialize by parent first. Collector results and other controls' runs are immutable here.
      const control = await store.lockRecord("controls", req.params.id);
      if (!control) return null;
      const previous = id && await store.lockRecord("control-tests", id);
      if (id && (previous?.source !== "assigned" || previous.control !== control.id)) return null;
      if (evidenceId && !await currentEvidence(store, evidenceId)) return null;
      const recordedAt = stamp();
      const policy = pending ? null : await manualDecision(store,control,status,actor);
      if (status === "Exception" && policy.decision !== "excepted") return null;
      if (previous) await store.put("history", {kind:"control-tests", previous});
      const record = await store.put("control-tests", {
        title:control.title + " test", control:control.id, source:"assigned", Owner:owner.trim(),
        dueDate, status, policy, evidenceId, note:note.trim(), recordedAt, recordedBy:actor,
        // A scheduled assignment is not a completed check for public monitoring.
        result:pending ? "Not run" : status, ...(!pending && {at:recordedAt}),
      }, id);
      await store.put("events", {title:"Assigned control test", action:id ? "update" : "create",
        kind:"control-tests", record, actor, status});
      return record;
    });
    if (!saved) return res.sendStatus(400);
    res.json({id:saved});
  });

  app.post("/api/controls/:id/test", writer("controls"), async (req, res) => {
    const { result, note, evidenceId } = req.body ?? {};
    if (!["Passed", "Failed"].includes(result) || !text(note, 2000) || !note.trim()) return res.sendStatus(400);
    if (evidenceId !== undefined && evidenceId !== null && evidenceId !== "" &&
        (typeof evidenceId !== "string" || !uuid.test(evidenceId)))
      return res.sendStatus(400);
    const actor = actorOf(req.user);
    const at = stamp();
    const outcome = await db.transaction(async store => {
      const control = await store.lockRecord("controls", req.params.id);
      if (!control) return null;
      if (evidenceId && !await currentEvidence(store, evidenceId)) return false;
      const policy = await manualDecision(store,control,result,actor);
      const test = await store.put("control-tests", {
        title: control.title + " manual test", control: control.id, result, policy, note: note.trim(),
        ...(evidenceId ? { evidenceId } : {}), source: "manual", recordedBy: actor, recordedAt: at, at,
      });
      const { id, updated, ...data } = control;
      await store.put("history", { kind: "controls", previous: control });
      await store.put("controls", { ...data, "Test result": result, "Last tested": at }, id);
      await store.put("events", { title: "Manual control test", action: "test", kind: "controls", record: id,
        test, result, actor, reviewer: actor, at });
      return { id: test, at };
    });
    if (outcome === false) return res.sendStatus(400);
    if (!outcome) return res.sendStatus(404);
    res.json(outcome);
  });

  app.post("/api/bulk/:kind", async (req, res, next) => {
    const { kind } = req.params;
    if (!bulkKinds.includes(kind)) return res.sendStatus(404);
    return writer(kind)(req, res, next);
  }, async (req, res) => {
    const { kind } = req.params;
    const { ids, set } = req.body ?? {};
    if (!Array.isArray(ids) || !ids.length || ids.length > BULK_LIMIT ||
        ids.some(id => typeof id !== "string" || !uuid.test(id)) || new Set(ids).size !== ids.length)
      return res.sendStatus(400);
    const changes = bulkChanges(kind, set);
    if (!changes) return res.sendStatus(400);
    const actor = actorOf(req.user);
    const update = kind === "access" ? db.withCollectionLock : db.transaction;
    const updated = await update(async store => {
      // Lock every record before writing so a missing ID changes nothing.
      const rows = [];
      for (const id of ids) {
        const row = await store.lockRecord(kind, id);
        if (!row) return null;
        rows.push(row);
      }
      for (const previous of rows) {
        const { id, updated: _, ...rest } = previous;
        const data = { ...rest, ...changes };
        if (kind === "access") accessEdit(data, previous);
        await store.put("history", { kind, previous });
        await store.put(kind, data, id);
        const revocation = kind === "access" && revocationAction(data, previous);
        if (revocation) {
          const record = await store.put("actions", { ...revocation, access: id });
          await store.put("events", { title: "Access remediation", action: "create", kind: "actions",
            record, access: id, actor });
        }
        await store.put("events", { title: "bulk update " + kind, action: "bulk-update", kind, record: id,
          fields: Object.keys(changes), actor });
      }
      if (kind === "access")
        await invalidateReviews(store, rows.filter(row => row.Decision !== changes.Decision), actor);
      return rows.length;
    });
    if (updated === null) return res.sendStatus(404);
    res.json({ updated });
  });

  app.post("/api/actions/from-gap", writer("actions"), async (req, res) => {
    const body = req.body ?? {};
    const links = { control: "controls", evidence: "evidence-vault", risk: "risks" };
    const title = body.title, owner = body.Owner, due = body["Due date"];
    if (!text(title, 500) || !title.trim() || !text(owner, 200) || !validDate(due)) return res.sendStatus(400);
    const linked = {};
    for (const [field, target] of Object.entries(links)) {
      const value = body[field];
      if (value === undefined || value === null || value === "") continue;
      if (typeof value !== "string" || !(await db.list(target)).some(row => row.id === value)) return res.sendStatus(400);
      linked[field] = value;
    }
    if (!Object.keys(linked).length) return res.sendStatus(400);
    const actor = actorOf(req.user);
    const outcome = await db.withCollectionLock(async store => {
      const open = linked.control &&
        (await store.list("actions")).find(a => a.control === linked.control && !closed(a.Status));
      if (open) return { id: open.id, duplicate: true };
      const id = await store.put("actions", { title: title.trim(), Owner: owner.trim(), "Due date": due,
        Status: "Open", ...linked });
      await store.put("events", { title: "Gap action", action: "create", kind: "actions", record: id,
        source: "gap", ...linked, actor });
      return { id, duplicate: false };
    });
    res.json(outcome);
  });

  app.get("/api/history/:kind/:id", staffOnly, async (req, res) => {
    const { kind, id } = req.params;
    if (!Object.hasOwn(sections, kind)) return res.sendStatus(404);
    if (!can(req.user.role, "read", kind)) return res.sendStatus(403);
    if (!(await db.list(kind)).some(row => row.id === id)) return res.sendStatus(404);
    const when = e => {
      const value = e.at || e.updated;
      return value instanceof Date ? value.toISOString() : String(value ?? "");
    };
    const rows = (await db.list("events"))
      .filter(e => e.kind === kind && e.record === id)
      .map(e => ({ when: when(e), actor: e.actor || "System", action: e.action || "" }))
      .sort((a, b) => b.when.localeCompare(a.when))
      .slice(0, 200);
    res.json(rows);
  });

  app.get("/api/controls/:id/timeline", staffOnly, async (req, res) => {
    const span = timelineWindow(req.query);
    if (!span) return res.sendStatus(400);
    const id = req.params.id;
    const [controls, tests, vault, mapping, history] = await Promise.all(
      ["controls", "control-tests", "evidence-vault", "evidence-mapping", "history"].map(k => db.list(k)));
    if (!controls.some(c => c.id === id)) return res.sendStatus(404);
    const inside = value => {
      const t = Date.parse(value);
      return Number.isFinite(t) && t >= span.start && t < span.end;
    };
    const testRows = tests
      .filter(t => t.control === id && inside(t.recordedAt || t.at))
      .map(t => ({ id: t.id, at: t.recordedAt || t.at, result: t.result, source: t.source || "automated",
        ...(t.check ? { check: t.check } : {}), ...(t.detail ? { detail: t.detail } : {}),
        ...(t.note ? { note: t.note } : {}), ...(t.recordedBy ? { recordedBy: t.recordedBy } : {}),
        ...(t.evidenceId ? { evidenceId: t.evidenceId } : {}) }))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const linked = new Set([...vault.filter(f => f.Control === id).map(f => f.id),
      ...mapping.filter(m => m.Control === id).map(m => m.Evidence)]);
    const evidence = vault.filter(f => !f.archivedAt && !f.supersededBy && linked.has(f.id)).flatMap(file => versionsFor(file, history)
      .filter(v => inside(v.Uploaded instanceof Date ? v.Uploaded.toISOString() : v.Uploaded))
      .map(v => ({ evidence: file.id, title: file.title, version: v.Version, form: v.Form, digest: v.Digest,
        uploaded: v.Uploaded instanceof Date ? v.Uploaded.toISOString() : v.Uploaded })))
      .sort((a, b) => Date.parse(a.uploaded) - Date.parse(b.uploaded));
    res.json({ control: id, from: span.from, to: span.to, tests: testRows, evidence });
  });
}
