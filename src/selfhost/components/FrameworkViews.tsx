// Framework views built on the loaded packs: filter pills, mapped badges, the Unified Crosswalk,
// the single framework view and the Overview readiness cards. Every count comes from the server.
import { Fragment, useEffect, useMemo, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { sample } from "../api";
import { ArrowRight, Layers } from "lucide-react";
import Surface from "@/components/primitives/Surface";
import { OverlapBadge, StatusPill } from "../pages/Crosswalk";
import { ManageFrameworks } from "./FrameworkPicker";
import {
  formalFrameworks, packHref, percent, usePackParam, useFrameworkState,
  type FrameworkControl, type FrameworkState, type LoadedFramework, type RequirementStatus,
} from "./framework-state";
import { groupRecords, OrderSelectors } from "@/components/ui/RecordOrder";
import { sortRows } from "@/lib/table-state";
import { controlDomain, controlOrder, controlReadiness } from "./control-order";
import { StatusChip } from "./StatusChip";

function countText(n: number, plural: string) {
  return n + " " + (n === 1 ? plural.slice(0, -1) : plural);
}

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
        title={countText(allCount, noun)}>
        All Frameworks{" "}<span className="fw-pill-count">{allCount}</span>
      </button>
      {frameworks.map((f) => (
        <button key={f.id} type="button" className="fw-pill" aria-pressed={value === f.id} data-framework={f.id}
          onClick={() => onChange(value === f.id ? "" : f.id)} title={f.name + ": " + countText(counts[f.id] ?? 0, noun)}>
          {f.shortName}{" "}<span className="fw-pill-count">{counts[f.id] ?? 0}</span>
        </button>
      ))}
    </div>
  );
}

/** One badge per framework with the requirement codes linked to this control. */
export function MappedBadges({ control, frameworks, limit = 0 }: { control: FrameworkControl; frameworks: LoadedFramework[]; limit?: number }) {
  const groups = frameworks
    .map((f) => ({ f, codes: control.requirements.filter((r) => r.frameworkId === f.id).map((r) => r.requirementCode) }))
    .filter((g) => g.codes.length);
  if (!groups.length) return <span className="text-sm text-muted-foreground">Not mapped to a loaded framework</span>;
  const shown = limit ? groups.slice(0, limit) : groups;
  return (
    <span className="fw-mapped">
      {shown.map(({ f, codes }) => (
        <a key={f.id} href={packHref(sample ? "/sample/crosswalk" : "/control-crosswalk", f.id)} className="fw-map-badge" data-framework={f.id} title={f.shortName + ": " + codes.join(", ")}>
          <b>{f.shortName}</b>
          <span>{codes.slice(0, 3).join(", ")}{codes.length > 3 ? " +" + (codes.length - 3) : ""}</span>
        </a>
      ))}
      {limit > 0 && groups.length > limit && <a href={controlHref(control.id)} className="fw-map-more">+{groups.length - limit} more</a>}
    </span>
  );
}

/** Compact framework names for a Controls row. */
export function FrameworkNameBadges({ names, limit = 2 }: { names: string[]; limit?: number }) {
  return (
    <Popover><PopoverTrigger asChild>
      <button type="button" className="compliance-action fw-mapped fw-mapped-compact" title="View framework mappings">
        <span className="fw-count-pill" data-overlap={names.length}>{names.length ? names.length + (names.length === 1 ? " framework" : " frameworks") : "No frameworks"}</span>
        {names.slice(0, limit).map((n) => <span key={n} className="fw-name-badge">{n}</span>)}
        {names.length > limit && <span className="fw-map-more">+{names.length - limit}</span>}
      </button>
    </PopoverTrigger><PopoverContent align="start" className="max-h-72 overflow-auto">
      <strong>Framework mappings</strong>
      {names.length ? <ul>{names.map(name => <li key={name}>{name}</li>)}</ul>
        : <p>No loaded framework maps a requirement to this control.</p>}
    </PopoverContent></Popover>
  );
}

function ReadinessBar({ value, label }: { value: number; label: string }) {
  return (
    <span className="fw-bar" role="img" aria-label={label + " " + value + " percent"}>
      <span className="fw-bar-fill" style={{ width: Math.max(0, Math.min(100, value)) + "%" }} />
    </span>
  );
}

function Totals({ totals, select }: { select:(value:string)=>void; totals: Record<RequirementStatus, number> }) {
  return (
    <div role="group" className="fw-totals" aria-label="Requirement status">
      {STATUSES.map((s) => (
        <button key={s} type="button" className="metric-count inline-flex items-center gap-1.5" aria-label={"Show " + countText(totals[s] ?? 0, s.toLowerCase() + " requirements")} title={"Show " + s.toLowerCase() + " requirements"} onClick={() => select(s)}><StatusPill inline status={s} />{totals[s] ?? 0}</button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Unified Crosswalk: every shared control across every loaded pack    */
/* ------------------------------------------------------------------ */

const order = controlOrder((c: FrameworkControl) => c);
order.sorts.push({ key: "gaps", label: "Not ready first", value: c => Number(c.ready) });

export function UnifiedCrosswalk({ state, selected }: { state: FrameworkState; selected?: LoadedFramework }) {
  const frameworks = state.loadedFrameworks;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("Frameworks");
  const [group, setGroup] = useState("");
  const packs = selected ? [selected] : frameworks;
  const requested = typeof location === "undefined" ? "" : new URLSearchParams(location.search).get("coverage");
  const initial = STATUSES.find(status => status === requested) ?? "";
  const openRequirements = selected && typeof location !== "undefined" && new URLSearchParams(location.hash.slice(1)).get("detail") === "requirements";
  const [scope,setScope] = useState(initial || openRequirements ? "requirements" : "all");
  const [filter,setFilter] = useState<string>(initial);
  const titles = new Map(state.controls.map(c => [c.id,c.title]));
  const requirements = scope !== "requirements" && scope !== "links" ? [] : packs.flatMap(f =>
    f.requirements.filter(r => !filter || r.status === filter).flatMap(r =>
      scope === "links" ? r.controls.map(id => ({f,r,ids:[id]})) : [{f,r,ids:r.controls}]));
  const mapped = state.controls.filter(c => c.requirements.length && (!selected || c.frameworks.includes(selected.id)));
  const words = query.trim().toLowerCase();
  const filtered = mapped.filter(c => scope === "multi" ? c.frameworks.length > 1 : scope === "tested" ? c.tested : scope !== "ready" || c.ready).filter((c) => !words || [c.title, c.key ?? c.id, controlDomain(c), controlReadiness(c),
    ...c.requirements.map((r) => r.frameworkName + " " + r.requirementCode + " " + r.requirementTitle)].join(" ").toLowerCase().includes(words));
  const option = order.sorts.find(s => s.key === sort)!;
  const sorted = sortRows(sortRows(filtered, c => c.title, "asc"), option.value, option.dir ?? "asc");
  const { shown, headings } = groupRecords(sorted, order.groups.find(g => g.label === group));
  const links = packs.reduce((n, f) => n + f.requirements.reduce((sum, r) => sum + r.controls.length, 0), 0);
  const multi = mapped.filter((c) => c.frameworks.length > 1).length;
  return (
    <div className="grid gap-3" data-unified-crosswalk="">
      <div className="fw-stat-row">
        {([
          ["all", mapped.length, "shared controls"],
          ["requirements", selected?.requirementCount ?? state.totals.requirements, "requirements"],
          ["links", links, "requirement links"],
          ["multi", multi, "controls serving multiple frameworks"],
          ["tested", mapped.filter(c => c.tested).length, "tested within cadence"],
          ["ready", mapped.filter(c => c.ready).length, "verified with evidence"],
        ] as const).map(([key,count,label]) => <button type="button" key={key} className="fw-stat"
          title={"Show " + label} aria-pressed={scope === key} onClick={() => {setScope(key); setQuery(""); setFilter("");}}>
          <strong>{count}</strong><span>{count === 1 ? label.replace(/controls|requirements|links/, word => word.slice(0, -1)) : label}</span>
        </button>)}
      </div>
      {scope === "requirements" && selected ? <FrameworkRequirementsView framework={selected} state={state} /> :
        scope === "requirements" || scope === "links" ? <>
        <label>Requirement status<select value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map(s => <option key={s} value={s}>{s === "Covered" ? "Met" : s}</option>)}
        </select></label>
        <div className="fw-table-wrap" role="region" aria-label="Loaded requirements" tabIndex={0}>
          <table className="fw-table"><thead><tr><th>Framework</th><th>Requirement</th><th>Status</th><th>Controls</th></tr></thead>
            <tbody>{requirements.map(({f,r,ids}) => <tr key={JSON.stringify([f.id,r.code,ids])}>
              <td><a href={packHref(sample ? "/sample/crosswalk" : "/control-crosswalk",f.id)}>{f.shortName}</a></td>
              <th scope="row">{r.code} {r.title}</th><td><button type="button" className="compliance-action" title="Filter by requirement status" onClick={() => setFilter(filter === r.status ? "" : r.status)}><StatusPill embedded status={r.status}/></button></td>
              <td>{ids.length ? ids.map(id => <a key={id} className="block" href={controlHref(id)}>{titles.get(id) || "Control"}</a>) : "No control linked"}</td>
            </tr>)}
            {!requirements.length && <tr><td colSpan={4}>No matching requirements.</td></tr>}</tbody>
          </table>
        </div>
      </> : <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex-1">Search controls and requirements
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Control, framework or requirement code" />
        </label>
        <OrderSelectors options={order} group={group} setGroup={setGroup} sort={sort}
          dir={option.dir ?? "asc"} change={setSort} />
      </div>
      <p role="status" className="!m-0 text-sm text-muted-foreground">{shown.length} of {countText(mapped.length, "shared controls")} shown</p>
      <div className="fw-table-wrap" role="region" aria-label="Unified crosswalk" tabIndex={0}>
        <table className="fw-table">
          <thead><tr><th scope="col">Shared control</th><th scope="col">Status</th><th scope="col">Mapped requirements by framework</th></tr></thead>
          <tbody>
            {!shown.length && <tr><td colSpan={3} data-empty-state="">No controls match this search.</td></tr>}
            {shown.map((c, index) => (
              <Fragment key={c.id}>
              {headings.has(index) && <tr><th colSpan={3} className="bg-muted text-left">{headings.get(index)}</th></tr>}
              <tr>
                <th scope="row">
                  <a href={controlHref(c.id)} className="fw-control-link">{c.title}</a>
                  <span className="fw-sub">{[c.key || c.id, controlDomain(c)].filter(Boolean).join(" | ")}</span>
                  <a href={controlHref(c.id)}><OverlapBadge count={c.frameworks.length} /></a>
                </th>
                <td><a href={controlHref(c.id)}><StatusChip inline label={controlReadiness(c)} /></a>{c.reason !== controlReadiness(c) && <span className="fw-sub">{c.reason}</span>}</td>
                <td><MappedBadges control={c} frameworks={frameworks} /></td>
              </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      </>}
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
  const tested = new Set(state.controls.filter(c => c.tested).map(c => c.id));
  const hasTest = (r: LoadedFramework["requirements"][number]) => r.controls.some(id => tested.has(id));
  const shown = framework.requirements.filter((r) => (!domain || r.domain === domain) &&
    (status === "Mapped" ? r.controls.length > 0 : status === "Tested" ? hasTest(r) : !status || r.status === status) &&
    (!words || [r.code, r.title, r.summary ?? "", r.domain, ...r.controls.map((id) => titles.get(id) ?? "")].join(" ").toLowerCase().includes(words)));
  function showStatus(value:string) {
    setStatus(value);
    setDomain("");
    setQuery("");
    document.getElementById("pack-results")?.focus();
  }
  const testedCount = framework.requirements.filter(hasTest).length;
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
        <div className="grid gap-1">
          <button type="button" className="fw-readiness"
            aria-label={framework.readiness + "% ready " + framework.shortName + " readiness " + framework.readiness + " percent " + countText(framework.requirementCount, "requirements") + " \u00b7 " + framework.mappedRequirements + " mapped \u00b7 " + testedCount + " tested \u00b7 " + framework.totals.Covered + " verified"} title="Show requirements met with passing tests and fresh evidence" onClick={() => showStatus("Covered")}>
            <strong className="tabular-nums">{framework.readiness}%</strong>
            <span>ready</span>
            <ReadinessBar value={framework.readiness} label={framework.shortName + " readiness"} />
          </button>
          <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">
            {[
              ["", countText(framework.requirementCount, "requirements")],
              ["Mapped", framework.mappedRequirements + " mapped"],
              ["Tested", testedCount + " tested"],
              ["Covered", framework.totals.Covered + " verified"],
            ].map(([value, label]) => <button key={value} type="button" className="compliance-action"
              aria-pressed={status === value && !domain && !query} onClick={() => showStatus(value)}>{label}</button>)}
          </div>
        </div>
        <Totals select={showStatus} totals={framework.totals} />
      </div>
      <div className="fw-domain-grid" aria-label={framework.shortName + " domains"}>
        {domains.map((d) => {
          const t = domainTotals(d.name);
          return (
            <button key={d.name} type="button" className="fw-domain" title={"Filter requirements by " + d.name} aria-pressed={domain === d.name}
              onClick={() => {
                setDomain(domain === d.name ? "" : d.name);
                setStatus("");
                setQuery("");
                document.getElementById("pack-results")?.focus();
              }}>
              <span className="fw-domain-name">{d.name}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{t.met} of {t.total} met</span>
              <ReadinessBar value={percent(t.met, t.total)} label={d.name} />
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 basis-full sm:flex-1">Search {framework.shortName}
          <input className="w-full min-w-0" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Code, requirement or control" />
        </label>
        <label>Domain
          <select value={domain} onChange={(e) => setDomain(e.target.value)}>
            <option value="">All domains</option>{domains.map((d) => <option key={d.name}>{d.name}</option>)}
          </select>
        </label>
        <label>Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option><option>Mapped</option><option>Tested</option>{STATUSES.map((s) => <option key={s} value={s}>{s === "Covered" ? "Met" : s}</option>)}
          </select>
        </label>
      </div>
      <p role="status" className="!m-0 text-sm text-muted-foreground">{shown.length} of {countText(framework.requirementCount, "requirements")} shown</p>
      <div id="pack-results" className="fw-table-wrap" role="region" aria-label={framework.shortName + " requirements"} tabIndex={0}>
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
                <td><button type="button" className="compliance-action" title="Filter by requirement status" onClick={() => showStatus(status === r.status ? "" : r.status)}><StatusPill embedded status={r.status} /></button></td>
                <td>{r.controls.length
                  ? <ul className="fw-control-stack">{r.controls.map((id) => <li key={id}><a href={controlHref(id)}>{titles.get(id) ?? "Control"}</a><a href={controlHref(id)}><OverlapBadge count={overlap.get(id) ?? 0} /></a></li>)}</ul>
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
  const counts = Object.fromEntries(frameworks.map((f) => [f.id, f.controlCount]));
  const entry = typeof location === "undefined" ? "" : new URLSearchParams(location.hash.slice(1)).get("detail") ||
    new URLSearchParams(location.search).get("coverage") || "";
  return (
    <Surface as="section" aria-labelledby="fw-crosswalk-title" className="grid gap-4" data-framework-crosswalk="">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid max-w-3xl gap-1">
          <h2 id="fw-crosswalk-title" className="!m-0">{selected ? selected.shortName + " controls" : "Unified crosswalk"}</h2>
          <p className="!m-0 text-sm text-muted-foreground">
            {selected
              ? "Select the requirements count to explore " + selected.shortName + " domains and linked controls."
              : "See where each control is mapped. A current pass and current evidence verify the control across its linked requirements."}
          </p>
        </div>
        <ManageFrameworks canLoad={canLoad} />
      </div>
      {frameworks.length > 0 ? <>
        <FrameworkFilterPills frameworks={frameworks} value={selected?.id ?? ""} onChange={setPack} counts={counts}
          allCount={state.totals.controls} />
        <UnifiedCrosswalk key={entry} state={state} selected={selected} />
      </> : <p className="!m-0 text-sm text-muted-foreground">No frameworks are loaded yet. {canLoad && "Pick one to see its requirements here."}</p>}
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
    history.pushState(history.state, "", url);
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
            ? <a href={sample ? "/sample/crosswalk" : "/control-crosswalk"}>{countText(state.totals.controls, "shared controls")} {state.totals.controls === 1 ? "covers" : "cover"} {countText(state.totals.requirements, "requirements")} across {countText(frameworks.length, "loaded frameworks")}.</a>
            : canLoad ? "Load a framework to filter controls by requirement." : "Shared controls"}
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
            <a href={crosswalk}>{countText(frameworks.length, "loaded frameworks")} {frameworks.length === 1 ? "uses" : "share"} {countText(state.totals.controls, "controls")}
            across {countText(state.totals.requirements, "requirements")}.</a> Select a framework to see its requirements.
          </p>
        </div>
        <ManageFrameworks canLoad={canLoad} />
      </div>
      {frameworks.length ? (
        <ul className="fw-ready-grid">
          {frameworks.map((f) => (
            <li key={f.id}>
              <a href={packHref(crosswalk, f.id) + "&detail=requirements"} className="fw-ready-card" title="Readiness is the share of requirements met. Open the full requirement list." data-framework={f.id}>
                <span className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{f.shortName}</span>
                  <span className="fw-ready-pct tabular-nums">{f.readiness}%</span>
                </span>
                <ReadinessBar value={f.readiness} label={f.shortName + " readiness"} />
                <span className="text-xs text-muted-foreground tabular-nums">
                  {f.totals.Covered} of {countText(f.requirementCount, "requirements")} met | {countText(f.controlCount, "controls")}
                </span>
                <span className="fw-ready-open">Open requirements<ArrowRight size={13} aria-hidden="true" /></span>
              </a>
            </li>
          ))}
        </ul>
      ) : <p className="!m-0 text-sm text-muted-foreground">No frameworks are loaded yet.</p>}
    </Surface>
  );
}
