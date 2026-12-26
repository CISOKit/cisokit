// Risk register drill-down: which risks sit behind a heatmap cell, a level, a KPI chip
// or a compare count, and the links that open them. Pure functions, so tests and SSR share them.
// Scores use the illustrative likelihood times impact matrix only.

import { isScaleLabel, riskLevel, riskScore, type RiskLevel } from "./scoring";

type Row = Record<string, string>;
export type MatrixMode = "inherent" | "residual";

export interface Placement { likelihood: string; impact: string }

/** Where a risk sits on the matrix shown, or null when the residual rating is not set yet. */
export function placementOf(row: Row, mode: MatrixMode): Placement | null {
  const likelihood = mode === "inherent" ? row.Likelihood : row["Residual likelihood"];
  const impact = mode === "inherent" ? row.Impact : row["Residual impact"];
  return isScaleLabel(likelihood) && isScaleLabel(impact) ? { likelihood, impact } : null;
}

export function scoreOf(row: Row, mode: MatrixMode): number | null {
  const place = placementOf(row, mode);
  return place ? riskScore(place.likelihood, place.impact) : null;
}

export function levelOf(row: Row, mode: MatrixMode): RiskLevel | null {
  const score = scoreOf(row, mode);
  return score === null ? null : riskLevel(score);
}

/** IDs in one matrix cell, in register order. */
export function cellIds(rows: Row[], mode: MatrixMode, likelihood: string, impact: string): string[] {
  return rows.filter(r => {
    const place = placementOf(r, mode);
    return place?.likelihood === likelihood && place.impact === impact;
  }).map(r => r.id).filter(Boolean);
}

/** IDs at one level for the matrix shown. */
export function levelIds(rows: Row[], mode: MatrixMode, level: RiskLevel): string[] {
  return rows.filter(r => levelOf(r, mode) === level).map(r => r.id).filter(Boolean);
}

export interface KpiIds { total: string[]; highOrCritical: string[]; activeAcceptances: string[]; pendingApprovals: string[] }

/** The risks behind each KPI chip. Lengths match riskKpis for the same rows and mode. */
export function kpiIds(rows: Row[], mode: MatrixMode = "inherent"): KpiIds {
  const ids = (keep: (r: Row) => boolean) => rows.filter(keep).map(r => r.id).filter(Boolean);
  return {
    total: ids(() => true),
    highOrCritical: ids(r => { const l = levelOf(r, mode); return l === "High" || l === "Critical"; }),
    activeAcceptances: ids(r => r.acceptance === "Approved"),
    pendingApprovals: ids(r => r.acceptance === "Pending"),
  };
}

export type Change = "decreased" | "unchanged" | "increased";

/** Risks with both scores, grouped by how the residual score moved. */
export function changeIds(rows: Row[]): Record<Change, string[]> {
  const out: Record<Change, string[]> = { decreased: [], unchanged: [], increased: [] };
  for (const r of rows) {
    const before = scoreOf(r, "inherent"), after = scoreOf(r, "residual");
    if (before === null || after === null || !r.id) continue;
    out[after < before ? "decreased" : after > before ? "increased" : "unchanged"].push(r.id);
  }
  return out;
}

/** Signed change from inherent to residual. Negative means the treatment reduced the score. */
export function scoreDelta(row: Row): number | null {
  const before = scoreOf(row, "inherent"), after = scoreOf(row, "residual");
  return before === null || after === null ? null : after - before;
}

/** Register link limited to the given IDs. A single ID also expands that row. */
export function risksHref(ids: string[], base = "/risks"): string {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return base;
  return base + "?ids=" + unique.map(encodeURIComponent).join(",") + (unique.length === 1 ? "#" + encodeURIComponent(unique[0]) : "");
}

/**
 * Applies an ?ids= filter on the current page without a reload. Record tables listen
 * for popstate, and expanded rows follow hashchange.
 */
export function applyIdsFilter(ids: string[], focus?: string) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length) url.searchParams.set("ids", unique.join(","));
  else url.searchParams.delete("ids");
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith("f.") || ["q","status","view"].includes(key)) url.searchParams.delete(key);
  }
  const before = window.location.hash;
  url.hash = focus ? encodeURIComponent(focus) : "";
  window.history.replaceState(window.history.state, "", url);
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
  if (url.hash !== before) window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/* -------------------------------------------------------------------------- */
/* Mitigating controls                                                        */
/* -------------------------------------------------------------------------- */

export type ControlReadiness = "Passing" | "Failing" | "Not tested" | "Missing";

export interface MitigatingControl {
  id: string;
  title: string;
  readiness: ControlReadiness;
  owner: string;
  /** Opens the Control Compliance Playbook drawer on Controls. */
  href: string;
}

/** Control IDs from the comma separated "Mitigating controls" field. */
export function mitigatingIds(row: Row): string[] {
  return [...new Set((row["Mitigating controls"] || "").split(",").map(s => s.trim()).filter(Boolean))];
}

export function controlReadiness(control: Row | undefined): ControlReadiness {
  if (!control) return "Missing";
  const result = control["Test result"];
  if (result === "Passed") return "Passing";
  if (result === "Failed" || result === "Error") return "Failing";
  return "Not tested";
}

/** Playbook link for a control. The hash form keeps the href a plain route; Controls turns it into ?control=. */
export function controlHref(id: string, base = "/controls"): string {
  return base + "#control=" + encodeURIComponent(id);
}

/** Linked controls with readiness, failing first so the weakest mitigation leads. */
export function mitigatingControls(row: Row, controls: Row[] = [], base?: string): MitigatingControl[] {
  const byId = new Map(controls.map(c => [c.id, c]));
  const rank: Record<ControlReadiness, number> = { Failing: 0, Missing: 1, "Not tested": 2, Passing: 3 };
  return mitigatingIds(row)
    .map(id => {
      const control = byId.get(id);
      return { id, title: control?.title || "Control not found", readiness: controlReadiness(control),
        owner: control?.Owner || "", href: controlHref(id, base) };
    })
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank[a.item.readiness] - rank[b.item.readiness] || a.index - b.index)
    .map(({ item }) => item);
}

/** One line summary for the drawer header, for example "2 of 3 mitigating controls passing". */
export function mitigationSummary(items: MitigatingControl[]): string {
  if (!items.length) return "No mitigating controls linked yet.";
  const passing = items.filter(i => i.readiness === "Passing").length;
  return passing + " of " + items.length + " mitigating " + (items.length === 1 ? "control" : "controls") + " passing.";
}

/* -------------------------------------------------------------------------- */
/* History                                                                    */
/* -------------------------------------------------------------------------- */

export interface HistoryEntry { when: string; actor: string; action: string }

const ACTION_LABELS: Record<string, string> = {
  create: "Created", update: "Updated", delete: "Deleted", accept: "Acceptance approved",
  "bulk-update": "Updated in bulk", import: "Imported", restore: "Restored",
};

/** Plain English label for a history action. */
export function historyLabel(action: string): string {
  return ACTION_LABELS[action] || (action ? action.charAt(0).toUpperCase() + action.slice(1).replace(/-/g, " ") : "Changed");
}

/** Keeps well formed entries, newest first. */
export function normalizeHistory(input: unknown): HistoryEntry[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((e): e is HistoryEntry => !!e && typeof e === "object" &&
      typeof (e as HistoryEntry).when === "string" && typeof (e as HistoryEntry).action === "string")
    .map(e => ({ when: e.when, actor: typeof e.actor === "string" && e.actor ? e.actor : "System", action: e.action }))
    .sort((a, b) => b.when.localeCompare(a.when));
}
