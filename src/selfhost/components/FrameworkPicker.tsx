// Framework Picker: search, category pills and selectable cards for every framework pack.
// Loading is an administrator action. The server decides access; this only hides the button.
import { useId, useMemo, useState } from "react";
import { Check, CheckCircle2, Layers, Search, Star, X } from "lucide-react";
import { Drawer } from "@/components/ui/drawer";
import Surface from "@/components/primitives/Surface";
import { RequestError } from "../api";
import { FRAMEWORK_CATEGORIES, filterFrameworks, type FrameworkSummary } from "./framework-filter";
import { loadFrameworks, useFrameworkState, type LoadResult } from "./framework-state";
import "../frameworks.css";

const plural = (n: number, one: string, many = one + "s") => n.toLocaleString() + " " + (n === 1 ? one : many);

export { filterFrameworks, frameworkSearchText } from "./framework-filter";

export interface FrameworkPickerProps {
  /** Shows the load button. Only administrators can load frameworks. */
  canLoad: boolean;
  /** Heading level for the picker title. */
  heading?: "h2" | "h3";
  /** Called after a successful load with the server summary. */
  onLoaded?: (result: LoadResult) => void;
  onClose?: () => void;
}

export function FrameworkPicker({ canLoad, heading = "h2", onLoaded, onClose }: FrameworkPickerProps) {
  const { state, error } = useFrameworkState();
  const catalog = state?.frameworkCatalog ?? [];
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [details, setDetails] = useState<FrameworkSummary>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LoadResult | null>(null);
  const [failure, setFailure] = useState("");
  const titleId = useId();
  const Heading = heading;

  const shown = useMemo(() => filterFrameworks(catalog, query, category), [catalog, query, category]);
  const counts = useMemo(() => Object.fromEntries(FRAMEWORK_CATEGORIES.map((c) =>
    [c, filterFrameworks(catalog, query, c).length])), [catalog, query]);
  const standard = catalog.filter((f) => f.category !== "Starter").length;
  const byId = new Map(catalog.map((f) => [f.id, f]));
  const picks = selected.map((id) => byId.get(id)).filter((f): f is FrameworkSummary => !!f);
  const requirementTotal = picks.reduce((n, f) => n + f.requirementCount, 0);

  const toggle = (f: FrameworkSummary) => {
    if (f.loaded || !canLoad) return setDetails(f);
    setResult(null);
    setSelected((list) => list.includes(f.id) ? list.filter((id) => id !== f.id) : [...list, f.id]);
  };
  async function load() {
    if (!picks.length) return;
    setBusy(true);
    setFailure("");
    try {
      const done = await loadFrameworks(picks.map((f) => f.id));
      setResult(done);
      setSelected([]);
      onLoaded?.(done);
    } catch (e) {
      setFailure(e instanceof RequestError && e.status === 403
        ? "Only administrators can load frameworks."
        : "The frameworks could not be loaded. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (error && !state) return (
    <Surface as="section" className="fw-picker" data-framework-picker="">
      <p role="alert" className="!m-0 text-sm text-muted-foreground">Framework packs could not be read. Reload the page to try again.</p>
    </Surface>
  );

  return (
    <Surface as="section" aria-labelledby={titleId} className="fw-picker" data-framework-picker="">
      <div className="fw-picker-head">
        <div className="grid gap-1">
          <p role="status" className="fw-eyebrow"><Layers size={14} aria-hidden="true" />
            {state ? <button type="button" className="compliance-action" title="Show the full catalog" onClick={() => { setQuery(""); setCategory(""); document.getElementById(titleId + "-catalog")?.focus(); }}>{standard} compliance frameworks plus Essentials</button> : "Loading frameworks"}
          </p>
          <Heading id={titleId} className="!m-0">Pick your frameworks</Heading>
          <p className="!m-0 max-w-3xl text-sm text-muted-foreground">
            {canLoad ? "Select a framework to add its controls and requirements. Shared controls count toward each framework you load."
              : "Browse requirements and control counts. An administrator can load frameworks for your team."}
          </p>
        </div>
        {onClose && <button type="button" className="fw-icon-button" onClick={onClose} title="Close framework picker" aria-label="Close framework picker"><X size={16} aria-hidden="true" /></button>}
      </div>

      <div className="fw-toolbar">
        <label className="fw-search">
          <span className="sr-only">Search frameworks</span>
          <Search size={16} aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            // The picker can sit inside the setup form, so Enter filters instead of submitting it.
            onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
            placeholder="Search frameworks by name, category, or standard..." />
        </label>
        <div role="group" aria-label="Filter frameworks by category" className="fw-pills" data-category-pills="">
          {["", ...FRAMEWORK_CATEGORIES].map((c) => {
            const n = c ? counts[c] : filterFrameworks(catalog, query, "").length;
            return (
              <button key={c || "all"} type="button" className="fw-pill" aria-pressed={category === c}
                onClick={() => setCategory(c)}>
                {c || "All"}<span className="fw-pill-count">{n}</span>
              </button>
            );
          })}
        </div>
      </div>

      <p role="status" className="!m-0 text-sm text-muted-foreground">
        {state ? plural(shown.length, "framework") + " shown" + (category ? " in " + category : "") : "Reading the framework catalog"}
      </p>

      {state && !shown.length && (
        <div className="fw-empty" data-empty-state="">
          <p className="!m-0">No frameworks match that search.</p>
          <button type="button" className="fw-link-button" onClick={() => { setQuery(""); setCategory(""); }}>Clear search and filters</button>
        </div>
      )}

      <ul id={titleId + "-catalog"} tabIndex={-1} className="fw-grid" aria-label="Frameworks">
        {shown.map((f) => {
          const on = selected.includes(f.id);
          return (
            <li key={f.id}>
              <button type="button" className="fw-card" data-framework={f.id} data-state={f.loaded ? "loaded" : on ? "selected" : "idle"}
                aria-pressed={f.loaded || !canLoad ? undefined : on} aria-haspopup={f.loaded || !canLoad ? "dialog" : undefined} onClick={() => toggle(f)}
                title={f.loaded || !canLoad ? "View " + f.shortName + " domains" : undefined}>
                <span className="fw-card-top">
                  <span className="fw-badge" data-category={f.category}>{f.category}</span>
                  {f.recommended && f.category !== "Starter" && <span className="fw-recommended"><Star size={12} aria-hidden="true" />Top pick</span>}
                  <span className="fw-check" aria-hidden="true">{(f.loaded || on) && <Check size={14} />}</span>
                </span>
                <span className="fw-card-name">{f.name}</span>
                <span className="fw-card-version">{f.version}</span>
                <span className="fw-card-desc">{f.description}</span>
                <span className="fw-card-stats">
                  <span><strong>{f.requirementCount}</strong> requirements</span>
                  <span><strong>{f.controlCount}</strong> controls</span>
                  <span><strong>{f.domains.length}</strong> domains</span>
                </span>
                <span className="fw-card-state">
                  {f.loaded ? <><CheckCircle2 size={14} aria-hidden="true" />Loaded</> : on ? "Selected" : canLoad ? "Select" : "Not loaded"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {details && <Drawer open title={details.name} onClose={() => setDetails(undefined)}
        description={details.version + " - " + details.description}>
        <h3>Requirements by domain</h3>
        {details.domains.length ? <ul className="divide-y divide-border">
          {details.domains.map(domain => <li key={domain.name} className="flex justify-between gap-3 py-2">
            <span>{domain.name}</span><strong className="tabular-nums">{domain.requirementCount}</strong>
          </li>)}
        </ul> : <p>No domains listed for this framework.</p>}
      </Drawer>}
      {(canLoad || result || failure) && (
        <div className="fw-selection" data-framework-selection="">
          <div className="grid gap-0.5">
            <details className="compliance-list" open><summary>{picks.length ? plural(picks.length, "framework") + " selected" : result ? "Frameworks loaded" : "No frameworks selected"}</summary>
              <span className="text-sm text-muted-foreground">
                {picks.length
                  ? picks.map((f) => f.shortName).join(", ") + ". " + plural(requirementTotal, "requirement") + " before shared controls are combined."
                  : result
                    ? "Added " + plural(result.addedControls, "control") + " and " + plural(result.addedRequirements, "requirement") + ". " +
                      "Your workspace now tracks " + plural(result.totalRequirements, "requirement") + " with " + plural(result.totalControls, "shared control") + ". " +
                      (result.sharedControlLinks > 0 ? plural(result.sharedControlLinks, "control link") + " reuse a control another framework already uses, so you collect that evidence once." : "")
                    : canLoad ? "Select one or more frameworks above." : ""}
              </span>
            </details>
            {failure && <span role="alert" className="text-sm text-destructive">{failure}</span>}
          </div>
          {canLoad && <span className="flex flex-wrap gap-2">
            {picks.length > 0 && <button type="button" className="fw-secondary" onClick={() => setSelected([])}>Clear</button>}
            <button type="button" className="fw-primary" disabled={!picks.length || busy} onClick={() => void load()} data-load-frameworks="">
              {busy ? "Loading..." : "Load selected frameworks"}
            </button>
          </span>}
        </div>
      )}
      {!canLoad && <p className="!m-0 text-sm text-muted-foreground">Ask an administrator to load more frameworks.</p>}
    </Surface>
  );
}

/** A button that opens the picker in place, for Controls, Crosswalk, Overview and Setup. */
export function ManageFrameworks({ canLoad, label, defaultOpen = false }: { canLoad: boolean; label?: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const { state } = useFrameworkState();
  const loaded = (state?.loadedFrameworks ?? []).filter((f) => f.category !== "Starter").length;
  return (
    <div className="fw-manage" data-manage-frameworks="">
      {!open && (
        <button type="button" className="fw-secondary" onClick={() => setOpen(true)} aria-expanded={false}>
          <Layers size={15} aria-hidden="true" />{label ?? (loaded ? "Manage frameworks" : "Pick frameworks")}
        </button>
      )}
      {open && <FrameworkPicker canLoad={canLoad} heading="h3" onClose={() => setOpen(false)} />}
    </div>
  );
}

export default FrameworkPicker;
