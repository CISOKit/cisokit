// Multi-framework loading. Requirements from every loaded framework link to shared canonical
// controls, so overlapping requirements reuse one control and its evidence. Loading is
// idempotent: record ids are derived from stable keys, so a repeat load adds nothing.
// Server code decides access. The SPA only hides what a role cannot use.
import { createHash } from "node:crypto";
import { frameworkPacks, frameworkById, frameworkSummary, sharedControls } from "./frameworks/index.mjs";
import { requirements as baselineRequirements, singleton } from "./model.mjs";
import { coverage } from "./coverage.mjs";
import { can } from "./policy.mjs";

// Stable record ids for starter content so running setup or a load twice never duplicates it.
export function stableId(name) {
  const h = createHash("sha256").update("cisokit-starter:" + name).digest("hex");
  return [h.slice(0, 8), h.slice(8, 12), "4" + h.slice(13, 16), "8" + h.slice(17, 20), h.slice(20, 32)].join("-");
}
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

// Inserts any missing shared controls, baseline crosswalk links and requirement rows for the
// selected frameworks, then records the loaded set. Call inside a collection lock.
export async function loadFrameworks(store, ids, actor) {
  const packs = ids.map(frameworkById);
  const controls = new Set((await store.list("controls")).map((r) => r.id));
  const links = new Set((await store.list("control-crosswalk")).map((r) => r.id));
  const rows = new Set((await store.list("framework-requirements")).map((r) => r.id));
  const keys = new Set(packs.flatMap((p) => p.controlKeys));
  let addedControls = 0, addedRequirements = 0, addedLinks = 0;
  for (const key of keys) {
    const c = controlByKey.get(key);
    const id = stableId(key);
    if (!controls.has(id)) {
      await store.put("controls", {
        title: c.title,
        Owner: "",
        "Test procedure": c.procedure,
        "Test result": "Not run",
        Status: "Open",
        "Cadence days": String(c.cadenceDays),
        key,
        ...(c.check ? { check: c.check } : {}),
      }, id);
      controls.add(id);
      addedControls++;
    }
    for (const requirement of c.requirements) {
      const linkId = stableId(key + ":" + requirement);
      if (links.has(linkId) || !baselineRequirements.includes(requirement)) continue;
      await store.put("control-crosswalk",
        { title: c.title + " covers " + requirement, Control: id, Requirement: requirement, Rationale: "Starter mapping" }, linkId);
      links.add(linkId);
      addedLinks++;
    }
  }
  for (const pack of packs) {
    for (const r of pack.requirements) {
      const id = requirementId(pack.id, r.code);
      if (rows.has(id)) continue;
      await store.put("framework-requirements", {
        title: r.code + " " + r.title,
        framework: pack.id,
        code: r.code,
        requirementTitle: r.title,
        summary: r.summary,
        domain: r.domain,
        keys: r.controls,
        controls: r.controls.map(stableId),
      }, id);
      rows.add(id);
      addedRequirements++;
    }
  }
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
  const [controls, crosswalk, evidence, mapping, exceptions] = await Promise.all(
    ["controls", "control-crosswalk", "evidence-vault", "evidence-mapping", "exceptions"].map((k) => store.list(k)));
  const result = coverage({ requirements: baselineRequirements, controls, crosswalk, evidence, mapping, exceptions, now });
  const states = new Map(result.controls.map((s) => [s.id, s]));
  const present = new Map(controls.filter((c) => c.key).map((c) => [c.key, c]));
  const packs = ids.map(frameworkById);
  const frameworkName = new Map(frameworkPacks.map((p) => [p.id, p.shortName]));

  const loadedFrameworks = packs.map((pack) => {
    const totals = { Covered: 0, Partial: 0, Gap: 0 };
    const linked = new Set();
    const requirementRows = pack.requirements.map((r) => {
      const found = r.controls.map((key) => present.get(key)).filter(Boolean);
      for (const c of found) linked.add(c.id);
      const status = found.some((c) => states.get(c.id)?.ready) ? "Covered" : found.length ? "Partial" : "Gap";
      totals[status]++;
      return { code: r.code, title: r.title, summary: r.summary, domain: r.domain, status, controls: found.map((c) => c.id) };
    });
    const mapped = requirementRows.filter((r) => r.controls.length).length;
    return {
      ...frameworkSummary(pack, true),
      controlCount: linked.size,
      mappedRequirements: mapped,
      readyControls: [...linked].filter((id) => states.get(id)?.ready).length,
      totals,
      readiness: pack.requirementCount ? Math.round((totals.Covered / pack.requirementCount) * 100) : 0,
      requirements: requirementRows,
    };
  });

  const loadedSet = new Set(ids);
  const mappedFor = (key) => packs.flatMap((pack) => pack.requirements.filter((r) => r.controls.includes(key)).map((r) => ({
    frameworkId: pack.id,
    frameworkName: frameworkName.get(pack.id),
    requirementCode: r.code,
    requirementTitle: r.title,
  })));
  const controlRows = controls.map((c) => {
    const shared = c.key ? controlByKey.get(c.key) : undefined;
    const state = states.get(c.id);
    const requirements = shared ? mappedFor(c.key) : [];
    return {
      id: c.id,
      key: c.key ?? null,
      title: c.title,
      domain: shared?.domain ?? null,
      status: c.Status ?? "",
      testResult: c["Test result"] ?? "",
      ready: Boolean(state?.ready),
      reason: state?.reason ?? "",
      frameworks: [...new Set(requirements.map((r) => r.frameworkId))],
      requirements,
    };
  });
  return {
    loadedFrameworks,
    frameworkCatalog: frameworkPacks.map((p) => frameworkSummary(p, loadedSet.has(p.id))),
    controls: controlRows,
    totals: {
      controls: new Set(loadedFrameworks.flatMap((f) => f.requirements.flatMap((r) => r.controls))).size,
      requirements: loadedFrameworks.reduce((n, f) => n + f.requirementCount, 0),
    },
  };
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
