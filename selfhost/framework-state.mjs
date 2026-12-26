import { createHash } from "node:crypto";
import { frameworkPacks, frameworkById, frameworkSummary, sharedControls } from "./catalog.mjs";

// Stable record ids for starter content so running setup or a load twice never duplicates it.
export function stableId(name) {
  const h = createHash("sha256").update("cisokit-starter:" + name).digest("hex");
  return [h.slice(0, 8), h.slice(8, 12), "4" + h.slice(13, 16), "8" + h.slice(17, 20), h.slice(20, 32)].join("-");
}

const controlByKey = new Map(sharedControls.map(c => [c.key, c]));

// Both workspaces project the same control evaluation into forward and reverse mappings.
export function projectFrameworks(ids, controls, result) {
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
      return { code: r.code, title: r.title, summary: r.summary, guidance: r.guidance, domain: r.domain, status, controls: found.map((c) => c.id) };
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
