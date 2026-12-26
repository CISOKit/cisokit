// Framework views built on the loaded packs: filter pills, mapped badges, the Unified Crosswalk,
// the single framework view and the Overview readiness cards. Every count comes from the server.
import { useEffect, useMemo, useState } from "react";
import { sample } from "../api";
import { ArrowRight, Layers } from "lucide-react";
import Surface from "@/components/primitives/Surface";
import { OverlapBadge, StatusPill } from "../pages/Crosswalk";
import { ManageFrameworks } from "./FrameworkPicker";
import {
  formalFrameworks, packHref, percent, usePackParam, useFrameworkState,
  type FrameworkControl, type FrameworkState, type LoadedFramework, type RequirementStatus,
} from "./framework-state";

const STATUSES: RequirementStatus[] = ["Covered", "Partial", "Gap"];
const controlHref = (id: string) => (sample ? "/sample" : "") + "/controls#control=" + encodeURIComponent(id);

/* ------------------------------------------------------------------ */
/* Pills and badges                                                    */
/* ------------------------------------------------------------------ */

export function FrameworkFilterPills({ frameworks, value, onChange, counts, allCount, noun = "controls" }: {
  frameworks: LoadedFramework[]; value: string; onChange: (id: string) => void;
  counts: Record<string, number>; allCount: number; noun?: string;
}) {
  return (
    <div role="group" aria-label="Filter by framework" className="fw-pills" data-framework-pills="">
      <button type="button" className="fw-pill" aria-pressed={!value} onClick={() => onChange("")}
        title={allCount + " " + noun}>
        All Frameworks<span className="fw-pill-count">{allCount}</span>
      </button>
      {frameworks.map((f) => (
        <button key={f.id} type="button" className="fw-pill" aria-pressed={value === f.id} data-framework={f.id}
          onClick={() => onChange(value === f.id ? "" : f.id)} title={f.name + ": " + (counts[f.id] ?? 0) + " " + noun}>
          {f.shortName}<span className="fw-pill-count">{counts[f.id] ?? 0}</span>
        </button>
      ))}
    </div>
  );
}

/** One badge per framework with the requirement codes this control satisfies. */
export function MappedBadges({ control, frameworks, limit = 0 }: { control: FrameworkControl; frameworks: LoadedFramework[]; limit?: number }) {
  const groups = frameworks
    .map((f) => ({ f, codes: control.requirements.filter((r) => r.frameworkId === f.id).map((r) => r.requirementCode) }))
    .filter((g) => g.codes.length);
  if (!groups.length) return <span className="text-sm text-muted-foreground">Not mapped to a loaded framework</span>;
  const shown = limit ? groups.slice(0, limit) : groups;
  return (
    <span className="fw-mapped">
      {shown.map(({ f, codes }) => (
        <span key={f.id} className="fw-map-badge" data-framework={f.id} title={f.shortName + ": " + codes.join(", ")}>
          <b>{f.shortName}</b>
          <span>{codes.slice(0, 3).join(", ")}{codes.length > 3 ? " +" + (codes.length - 3) : ""}</span>
        </span>
      ))}
      {limit > 0 && groups.length > limit && <span className="fw-map-more">+{groups.length - limit} more</span>}
    </span>
  );
}

/** Compact framework names for a Controls row. */
export function FrameworkNameBadges({ names, limit = 2 }: { names: string[]; limit?: number }) {
  if (!names.length) return <span className="fw-count-pill" data-overlap={0}>No frameworks</span>;
  return (
    <span className="fw-mapped fw-mapped-compact" title={names.join(", ")}>
      <span className="fw-count-pill" data-overlap={names.length}>{names.length + (names.length === 1 ? " framework" : " frameworks")}</span>
      {names.slice(0, limit).map((n) => <span key={n} className="fw-name-badge">{n}</span>)}
      {names.length > limit && <span className="fw-map-more">+{names.length - limit}</span>}
    </span>
  );
}

function ReadinessBar({ value, label }: { value: number; label: string }) {
  return (
    <span className="fw-bar" role="img" aria-label={label + " " + value + " percent"}>
      <span className="fw-bar-fill" style={{ width: Math.max(0, Math.min(100, value)) + "%" }} />
    </span>
  );
}

function Totals({ totals }: { totals: Record<RequirementStatus, number> }) {
  return (
    <dl className="fw-totals" aria-label="Requirement status">
      {STATUSES.map((s) => (
        <div key={s}><dt><StatusPill status={s} /></dt><dd className="tabular-nums">{totals[s] ?? 0}</dd></div>
      ))}
    </dl>
  );
}

/* ------------------------------------------------------------------ */
/* Unified Crosswalk: every shared control across every loaded pack    */
/* ------------------------------------------------------------------ */

export function UnifiedCrosswalk({ state }: { state: FrameworkState }) {
  const frameworks = state.loadedFrameworks;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("most");
  const mapped = state.controls.filter((c) => c.requirements.length);
  const words = query.trim().toLowerCase();
  const shown = mapped.filter((c) => !words || [c.title, c.key ?? "", c.domain ?? "",
    ...c.requirements.map((r) => r.frameworkName + " " + r.requirementCode + " " + r.requirementTitle)].join(" ").toLowerCase().includes(words));
  if (sort === "most") shown.sort((a, b) => b.frameworks.length - a.frameworks.length || a.title.localeCompare(b.title));
  if (sort === "az") shown.sort((a, b) => a.title.localeCompare(b.title));
  if (sort === "gaps") shown.sort((a, b) => Number(a.ready) - Number(b.ready) || b.frameworks.length - a.frameworks.length);
  const links = mapped.reduce((n, c) => n + c.requirements.length, 0);
  const multi = mapped.filter((c) => c.frameworks.length > 1).length;
  return (
    <div className="grid gap-3" data-unified-crosswalk="">
      <div className="fw-stat-row">
        <div className="fw-stat"><strong>{mapped.length}</strong><span>shared controls</span></div>
        <div className="fw-stat"><strong>{state.totals.requirements}</strong><span>requirements</span></div>
        <div className="fw-stat"><strong>{links}</strong><span>requirement links</span></div>
        <div className="fw-stat"><strong>{multi}</strong><span>controls serve more than one framework</span></div>
        <div className="fw-stat"><strong>{mapped.filter((c) => c.ready).length}</strong><span>ready with fresh evidence</span></div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex-1">Search controls and requirements
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Control, framework or requirement code" />
        </label>
        <label>Sort by
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="most">Most frameworks first</option><option value="gaps">Not ready first</option><option value="az">Control A-Z</option>
          </select>
        </label>
      </div>
      <p role="status" className="!m-0 text-sm text-muted-foreground">{shown.length} of {mapped.length} shared controls shown</p>
      <div className="fw-table-wrap" role="region" aria-label="Unified crosswalk" tabIndex={0}>
        <table className="fw-table">
          <thead><tr><th scope="col">Shared control</th><th scope="col">Status</th><th scope="col">Mapped requirements by framework</th></tr></thead>
          <tbody>
            {!shown.length && <tr><td colSpan={3} data-empty-state="">No controls match this search.</td></tr>}
            {shown.map((c) => (
              <tr key={c.id}>
                <th scope="row">
                  <a href={controlHref(c.id)} className="fw-control-link">{c.title}</a>
                  <span className="fw-sub">{[c.key, c.domain].filter(Boolean).join(" | ")}</span>
                  <OverlapBadge count={c.frameworks.length} />
                </th>
                <td><StatusPill status={c.ready ? "Covered" : c.testResult === "Failed" ? "Gap" : "Partial"} /></td>
                <td><MappedBadges control={c} frameworks={frameworks} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Framework-filtered view: one pack's requirements                    */
/* ------------------------------------------------------------------ */

export function FrameworkRequirementsView({ framework, state }: { framework: LoadedFramework; state: FrameworkState }) {
  const [query, setQuery] = useState("");
  const [domain, setDomain] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => { setQuery(""); setDomain(""); setStatus(""); }, [framework.id]);
  const overlap = new Map(state.controls.map(c => [c.id, c.frameworks.length]));
  const titles = useMemo(() => new Map(state.controls.map((c) => [c.id, c.title])), [state.controls]);
  const words = query.trim().toLowerCase();
  const shown = framework.requirements.filter((r) => (!domain || r.domain === domain) && (!status || r.status === status) &&
    (!words || [r.code, r.title, r.summary ?? "", r.domain, ...r.controls.map((id) => titles.get(id) ?? "")].join(" ").toLowerCase().includes(words)));
  const domains = framework.domains;
  const domainTotals = (name: string) => {
    const rows = framework.requirements.filter((r) => r.domain === name);
    return { met: rows.filter((r) => r.status === "Covered").length, total: rows.length };
  };
  return (
    <div className="grid gap-4" data-framework-view={framework.id}>
      <div className="fw-summary">
        <div className="grid gap-1">
          <span className="fw-badge" data-category={framework.category}>{framework.category}</span>
          <h3 className="!m-0">{framework.name}</h3>
          <p className="!m-0 text-sm text-muted-foreground">{framework.version}. {framework.description}</p>
        </div>
        <div className="fw-readiness">
          <strong className="tabular-nums">{framework.readiness}%</strong>
          <span>ready</span>
          <ReadinessBar value={framework.readiness} label={framework.shortName + " readiness"} />
          <span className="text-xs text-muted-foreground">{framework.requirementCount} requirements, {framework.controlCount} controls, {framework.readyControls} ready</span>
        </div>
        <Totals totals={framework.totals} />
      </div>
      <div className="fw-domain-grid" aria-label={framework.shortName + " domains"}>
        {domains.map((d) => {
          const t = domainTotals(d.name);
          return (
            <button key={d.name} type="button" className="fw-domain" aria-pressed={domain === d.name}
              onClick={() => setDomain(domain === d.name ? "" : d.name)}>
              <span className="fw-domain-name">{d.name}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{t.met} of {t.total} met</span>
              <ReadinessBar value={percent(t.met, t.total)} label={d.name} />
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex-1">Search {framework.shortName}
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Code, requirement or control" />
        </label>
        <label>Domain
          <select value={domain} onChange={(e) => setDomain(e.target.value)}>
            <option value="">All domains</option>{domains.map((d) => <option key={d.name}>{d.name}</option>)}
          </select>
        </label>
        <label>Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{s === "Covered" ? "Met" : s}</option>)}
          </select>
        </label>
      </div>
      <p role="status" className="!m-0 text-sm text-muted-foreground">{shown.length} of {framework.requirementCount} requirements shown</p>
      <div className="fw-table-wrap" role="region" aria-label={framework.shortName + " requirements"} tabIndex={0}>
        <table className="fw-table">
          <thead><tr><th scope="col">Code</th><th scope="col">Requirement</th><th scope="col">Status</th><th scope="col">Controls</th></tr></thead>
          <tbody>
            {!shown.length && <tr><td colSpan={4} data-empty-state="">No requirements match this view.</td></tr>}
            {shown.map((r) => (
              <tr key={r.code}>
                <td className="fw-code">{r.code}</td>
                <th scope="row"><span className="font-semibold">{r.title}</span>
                  {r.summary && <span className="fw-sub">{r.summary}</span>}
                  {r.guidance?.length ? <details className="fw-sub">
                    <summary>Tests and evidence</summary>
                    {r.guidance.map(g => <p key={g.key}>
                      <strong>{g.key} (every {g.cadenceDays} {g.cadenceDays === 1 ? "day" : "days"})</strong>{" "}
                      {g.procedure} {g.evidencePrompt}
                    </p>)}
                  </details> : null}
                  <span className="fw-sub">{r.domain}</span></th>
                <td><StatusPill status={r.status} /></td>
                <td>{r.controls.length
                  ? <ul className="fw-control-stack">{r.controls.map((id) => <li key={id}><a href={controlHref(id)}>{titles.get(id) ?? "Control"}</a><OverlapBadge count={overlap.get(id) ?? 0} /></li>)}</ul>
                  : <span className="text-muted-foreground">No control loaded</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Crosswalk page section                                              */
/* ------------------------------------------------------------------ */

export function FrameworkCrosswalk({ canLoad, enabled }: { canLoad: boolean; enabled: boolean }) {
  const { state } = useFrameworkState(enabled);
  const [pack, setPack] = usePackParam();
  if (!enabled || !state) return null;
  const frameworks = state.loadedFrameworks;
  const selected = frameworks.find((f) => f.id === pack);
  const counts = Object.fromEntries(frameworks.map((f) => [f.id, f.requirementCount]));
  return (
    <Surface as="section" aria-labelledby="fw-crosswalk-title" className="grid gap-4" data-framework-crosswalk="">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid max-w-3xl gap-1">
          <h2 id="fw-crosswalk-title" className="!m-0">{selected ? selected.shortName + " requirements" : "Unified crosswalk"}</h2>
          <p className="!m-0 text-sm text-muted-foreground">
            {selected
              ? "Every " + selected.shortName + " requirement with the shared controls that satisfy it. Pick a domain or search to narrow the list."
              : "Each shared control with the requirement codes it satisfies in every loaded framework, side by side. Test a control once and it counts everywhere."}
          </p>
        </div>
        <ManageFrameworks canLoad={canLoad} />
      </div>
      {frameworks.length > 0 ? <>
        <FrameworkFilterPills frameworks={frameworks} value={selected?.id ?? ""} onChange={setPack} counts={counts}
          allCount={state.totals.requirements} noun="requirements" />
        {selected ? <FrameworkRequirementsView framework={selected} state={state} /> : <UnifiedCrosswalk state={state} />}
      </> : <p className="!m-0 text-sm text-muted-foreground">No frameworks are loaded yet. {canLoad ? "Pick one to see its requirements here." : "Ask an administrator to load a framework."}</p>}
    </Surface>
  );
}

/* ------------------------------------------------------------------ */
/* Controls page bar: pills drive the table's Framework filter         */
/* ------------------------------------------------------------------ */

const FILTER_KEY = "f.Framework";
const readFilter = () => typeof location === "undefined" ? "" : new URLSearchParams(location.search).get(FILTER_KEY) || "";

export function ControlsFrameworkBar({ canLoad, enabled, total }: { canLoad: boolean; enabled: boolean; total: number }) {
  const { state } = useFrameworkState(enabled);
  const [value, setValue] = useState(readFilter);
  useEffect(() => {
    // The table can change the filter from its own select, so re-read after any change or click.
    const sync = () => setTimeout(() => setValue(readFilter()), 0);
    window.addEventListener("popstate", sync);
    document.addEventListener("change", sync);
    document.addEventListener("click", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      document.removeEventListener("change", sync);
      document.removeEventListener("click", sync);
    };
  }, []);
  if (!enabled || !state) return null;
  const frameworks = state.loadedFrameworks;
  const counts = Object.fromEntries(frameworks.map((f) => [f.id, state.controls.filter((c) => c.frameworks.includes(f.id)).length]));
  const byName = new Map(frameworks.map((f) => [f.shortName, f.id]));
  const change = (id: string) => {
    const name = frameworks.find((f) => f.id === id)?.shortName ?? "";
    const url = new URL(location.href);
    url.searchParams.delete("view");
    if (name) url.searchParams.set(FILTER_KEY, name);
    else url.searchParams.delete(FILTER_KEY);
    history.replaceState(history.state, "", url);
    // The records table restores its filters from the URL on popstate.
    window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
    setValue(name);
  };
  return (
    <Surface as="section" aria-label="Framework filter" className="fw-controls-bar" data-controls-frameworks="">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="!m-0 text-sm text-muted-foreground">
          <Layers size={14} aria-hidden="true" className="mr-1 inline" />
          {formalFrameworks(state).length
            ? state.totals.controls + " shared controls cover " + state.totals.requirements.toLocaleString() + " requirements across " + frameworks.length + " loaded frameworks."
            : "Load a framework to filter controls by the requirements they satisfy."}
        </p>
        <ManageFrameworks canLoad={canLoad} />
      </div>
      {frameworks.length > 0 && <FrameworkFilterPills frameworks={frameworks} value={byName.get(value) ?? ""} onChange={change}
        counts={counts} allCount={total} />}
    </Surface>
  );
}

/* ------------------------------------------------------------------ */
/* Overview readiness for every loaded framework                       */
/* ------------------------------------------------------------------ */

export function LoadedFrameworkReadiness({ canLoad, enabled, crosswalk }: { canLoad: boolean; enabled: boolean; crosswalk: string }) {
  const { state } = useFrameworkState(enabled);
  if (!enabled || !state) return null;
  const frameworks = state.loadedFrameworks;
  const formal = formalFrameworks(state);
  if (!formal.length && canLoad) return (
    <Surface as="section" className="fw-overview grid gap-3" data-framework-readiness="">
      <h2 className="!m-0">Choose your frameworks</h2>
      <p className="!m-0">{state.frameworkCatalog.filter(f => f.category !== "Starter").length} compliance frameworks plus Essentials.
        {frameworks.length ? " Essentials is loaded." : " Choose one to add controls and requirements."}</p>
      <ManageFrameworks canLoad />
    </Surface>
  );
  return (
    <Surface as="section" aria-labelledby="fw-readiness-title" className="fw-overview grid gap-4" data-framework-readiness="">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="fw-readiness-title" className="!m-0">Framework readiness</h2>
          <p className="!m-0 text-sm text-muted-foreground">
            {frameworks.length} loaded {frameworks.length === 1 ? "framework" : "frameworks"} share {state.totals.controls} controls
            across {state.totals.requirements.toLocaleString()} requirements. Select a framework to see its requirements.
          </p>
        </div>
        <ManageFrameworks canLoad={canLoad} />
      </div>
      {frameworks.length ? (
        <ul className="fw-ready-grid">
          {frameworks.map((f) => (
            <li key={f.id}>
              <a href={packHref(crosswalk, f.id)} className="fw-ready-card" data-framework={f.id}>
                <span className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{f.shortName}</span>
                  <span className="fw-ready-pct tabular-nums">{f.readiness}%</span>
                </span>
                <ReadinessBar value={f.readiness} label={f.shortName + " readiness"} />
                <span className="text-xs text-muted-foreground tabular-nums">
                  {f.totals.Covered} of {f.requirementCount} requirements met | {f.controlCount} controls
                </span>
                <span className="fw-ready-open">Open requirements<ArrowRight size={13} aria-hidden="true" /></span>
              </a>
            </li>
          ))}
        </ul>
      ) : <p className="!m-0 text-sm text-muted-foreground">No frameworks are loaded yet. Ask an administrator to pick one.</p>}
    </Surface>
  );
}
