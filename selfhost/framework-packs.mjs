import { randomUUID } from "node:crypto";
// Multi-framework loading. Requirements from every loaded framework link to shared canonical
// controls, so overlapping requirements reuse one control and its evidence. Loading is
// idempotent: record ids are derived from stable keys, so a repeat load adds nothing.
// Server code decides access. The SPA only hides what a role cannot use.
import { library } from "./inventory-import.mjs";
import { projectFrameworks, stableId } from "./framework-state.mjs";
import { frameworkPacks, frameworkById, frameworkSummary, sharedControls } from "./catalog.mjs";
import { requirements as baselineRequirements, singleton } from "./model.mjs";
import { coverage } from "./coverage.mjs";
import { can } from "./policy.mjs";

export { stableId };
export const requirementId = (frameworkId, code) => stableId("framework:" + frameworkId + ":" + code);
const controlByKey = new Map(sharedControls.map((c) => [c.key, c]));

// Accepts {frameworks: [id, ...]} with known, unique ids. Returns the ids or null.
export function frameworkSelection(body) {
  const list = body?.frameworks;
  if (!Array.isArray(list) || !list.length || list.length > frameworkPacks.length) return null;
  if (list.some((id) => typeof id !== "string" || !frameworkById(id))) return null;
  return new Set(list).size === list.length ? list : null;
}

// Ids recorded as loaded. Essentials also counts as loaded once setup seeded the starter set.
export async function loadedIds(store) {
  const [saved] = (await store.list("frameworks")).filter((r) => r.id === singleton);
  const ids = new Set(saved?.loaded ?? []);
  if ((await store.list("setup")).some((r) => r.starter)) ids.add("essentials");
  return frameworkPacks.map((p) => p.id).filter((id) => ids.has(id));
}

async function insertRows(store, kind, batch) {
  if (!batch.length) return 0;
  if (store.insertStarters) return store.insertStarters(kind, batch);
  // Lightweight in-memory repositories implement only put.
  for (const { data, id } of batch) await store.put(kind, data, id);
  return batch.length;
}

// Both setup and framework selection seed the same controls under the collection lock.
export async function seedControls(store, catalog) {
  const controls = new Set((await store.list("controls")).map((r) => r.id));
  const links = new Set((await store.list("control-crosswalk")).map((r) => r.id));
  const newControls = [], newLinks = [];
  for (const c of catalog) {
    const key = c.key;
    const id = stableId(key);
    if (!controls.has(id)) {
      newControls.push({ id, data: {
        title: c.title,
        Owner: "",
        "Test procedure": c.procedure,
        "Test result": "Not run",
        Status: "Open",
        "Cadence days": String(c.cadenceDays),
        key,
        ...(c.check ? { check: c.check } : {}),
      } });
      controls.add(id);
    }
    for (const requirement of c.requirements) {
      const linkId = stableId(key + ":" + requirement);
      if (links.has(linkId) || (controlByKey.has(key) && !baselineRequirements.includes(requirement))) continue;
      newLinks.push({ id: linkId, data: { title: c.title + " covers " + requirement, Control: id, Requirement: requirement, Rationale: "Starter mapping" } });
      links.add(linkId);
    }
  }
  const addedControls = await insertRows(store, "controls", newControls);
  const addedLinks = await insertRows(store, "control-crosswalk", newLinks);
  return { addedControls, addedLinks };
}

// Inserts any missing shared controls, baseline crosswalk links and requirement rows for the
// selected frameworks, then records the loaded set. Call inside a collection lock.
export async function loadFrameworks(store, ids, actor) {
  const packs = ids.map(frameworkById);
  const keys = new Set(packs.flatMap(p => p.controlKeys));
  const { addedControls, addedLinks } = await seedControls(store, [...keys].map(key => controlByKey.get(key)));
  const rows = new Set((await store.list("framework-requirements")).map(r => r.id));
  const newRequirements = [];
  for (const pack of packs) {
    for (const r of pack.requirements) {
      const id = requirementId(pack.id, r.code);
      if (rows.has(id)) continue;
      newRequirements.push({ id, data: {
        title: r.code + " " + r.title,
        framework: pack.id,
        code: r.code,
        requirementTitle: r.title,
        summary: r.summary,
        domain: r.domain,
        keys: r.controls,
        controls: r.controls.map(stableId),
      } });
      rows.add(id);
    }
  }
  const addedRequirements = await insertRows(store, "framework-requirements", newRequirements);
  const [saved] = (await store.list("frameworks")).filter((r) => r.id === singleton);
  const previous = saved?.loaded ?? [];
  const loaded = frameworkPacks.map((p) => p.id).filter((id) => previous.includes(id) || ids.includes(id));
  if (loaded.length !== previous.length || !saved) {
    const loadedAt = { ...(saved?.loadedAt ?? {}) };
    for (const id of ids) loadedAt[id] ||= new Date().toISOString();
    await store.put("frameworks", { title: "Loaded frameworks", loaded, loadedAt }, singleton);
  }
  await store.put("events", {
    title: "load frameworks", action: "load", kind: "frameworks", record: singleton, actor,
    frameworks: ids, addedControls, addedRequirements, addedLinks,
  });
  return { addedControls, addedRequirements, addedLinks };
}

// Loaded framework metadata, the catalog, and every control with its mapped requirements.
export async function frameworkState(store, now = Date.now()) {
  const ids = await loadedIds(store);
  const [controls, crosswalk, evidence, mapping, exceptions, tests] = await Promise.all(
    ["controls", "control-crosswalk", "evidence-vault", "evidence-mapping", "exceptions", "control-tests"].map((k) => store.list(k)));
  const result = coverage({ requirements: baselineRequirements, controls, crosswalk, evidence, mapping, exceptions, tests, now });
  const imported = (await store.list("frameworks")).filter((p) => p.custom);
  const saved = imported.length ? await store.list("framework-requirements") : [];
  const custom = imported.map((p) => {
    const requirements = saved.filter((r) => r.framework === p.id).map((r) => ({ ...r, title: r.requirementTitle }));
    return { id: p.id, custom: true, name: p.title, shortName: p.title, version: p.version, category: "Custom",
      description: p.source, recommended: false, domains: [{ name: "Custom", requirementCount: requirements.length }], requirements, requirementCount: requirements.length };
  });
  return projectFrameworks(ids, controls, result, custom);
}

export function mountFrameworks(app, { db, actorOf }) {
  const staffOnly = (req, res, next) => (can(req.user.role, "staff") ? next() : res.sendStatus(403));
  const adminOnly = (req, res, next) => (can(req.user.role, "admin") ? next() : res.sendStatus(403));

  app.get("/api/frameworks/catalog", staffOnly, async (req, res) => {
    const loaded = new Set(await loadedIds(db));
    res.json(frameworkPacks.map((p) => frameworkSummary(p, loaded.has(p.id))));
  });
  app.get("/api/frameworks/state", staffOnly, async (req, res) => res.json(await frameworkState(db)));
  app.get("/api/state", staffOnly, async (req, res) => res.json(await frameworkState(db)));
  app.post("/api/frameworks/import", adminOnly, async (req, res) => {
    const mode = req.body?.mode;
    if (!["preview", "commit"].includes(mode)) return res.sendStatus(400);
    let parsed;
    try { parsed = library(req.body); }
    catch (error) { return res.sendStatus(error instanceof RangeError ? 413 : 400); }
    const { requirements, ...metadata } = parsed;
    const summary = { ...metadata, requirementCount: requirements.length };
    if (mode === "preview") return res.json(summary);
    // Use the same tenant transaction lock as built-in loads. Never accept pack IDs from a file.
    const id = await db.withCollectionLock(async (store) => {
      if ((await store.list("frameworks")).some((p) => p.custom && p.title === metadata.title && p.version === metadata.version)) return null;
      const record = await store.put("frameworks", { ...metadata, custom: true });
      await insertRows(store, "framework-requirements", requirements.map(r => ({ id: randomUUID(), data: {
        ...r, title: r.code + " " + r.requirementTitle, domain: "Custom", framework: record, controls: [], keys: [],
      } })));
      await store.put("events", { title: "Import requirements", kind: "frameworks", record, action: "import", actor: actorOf(req.user) });
      return record;
    });
    if (!id) return res.sendStatus(409);
    res.json({ id, ...summary });
  });
  app.post("/api/frameworks/map", async (req, res) => {
    if (!can(req.user.role, "write", "control-crosswalk")) return res.sendStatus(403);
    const { requirement, control, remove } = req.body ?? {};
    if (remove !== undefined && typeof remove !== "boolean") return res.sendStatus(400);
    // Only imported requirements can change. Serialize link edits with library loads.
    const ok = await db.withCollectionLock(async (store) => {
      const row = (await store.list("framework-requirements")).find((r) => r.id === requirement);
      if (!row || !(await store.list("frameworks")).some((p) => p.custom && p.id === row.framework) ||
          !(await store.list("controls")).some((c) => c.id === control)) return false;
      const { id, updated, ...data } = row;
      const links = new Set(row.controls);
      if (remove === true) links.delete(control);
      else links.add(control);
      await store.put("history", { kind: "framework-requirements", previous: row });
      await store.put("framework-requirements", { ...data, controls: [...links] }, id);
      await store.put("events", { title: "Map requirement", kind: "framework-requirements", record: id, action: "map", actor: actorOf(req.user) });
      return true;
    });
    if (!ok) return res.sendStatus(400);
    res.json({ ok });
  });
  app.post("/api/frameworks/load", adminOnly, async (req, res) => {
    const ids = frameworkSelection(req.body);
    if (!ids) return res.sendStatus(400);
    const added = await db.withCollectionLock((store) => loadFrameworks(store, ids, actorOf(req.user)));
    const state = await frameworkState(db);
    res.json({
      loadedFrameworks: state.loadedFrameworks.map((f) => f.id),
      addedControls: added.addedControls,
      addedRequirements: added.addedRequirements,
      totalControls: state.totals.controls,
      totalRequirements: state.totals.requirements,
      // Links from requirements to controls that reuse a control another loaded framework also uses.
      sharedControlLinks: state.loadedFrameworks.reduce((n, f) => n + f.controlCount, 0) - state.totals.controls,
      frameworks: state.loadedFrameworks.map(({ requirements, ...summary }) => summary),
    });
  });
}
