import { useEffect, useState, type ReactNode } from "react";
import { RequirementDrawer } from "@/components/crosswalk/RequirementDrawer";
import { useDrawerParam } from "@/components/ui/drawer";
import { csvDocument, downloadCsv } from "@/lib/csv-cell";
import { downloadText } from "@/components/audit/AuditorPacketButton";
import { READINESS_DISCLAIMER } from "@/lib/hosting-copy";
import Surface from "@/components/primitives/Surface";
import { Chart } from "../components/Chart";
import { frameworkRows, type CoverageRow } from "../../../selfhost/coverage.mjs";

/* ------------------------------------------------------------------ */
/* Shared crosswalk helpers. The Overview components import these so  */
/* status words, pills and framework matching stay identical.         */
/* ------------------------------------------------------------------ */

export type CrosswalkStatus = CoverageRow["status"];
export type StatusWord = "Met" | "Partial" | "Gap" | "Not started";

/** Display word for a coverage status. Covered reads as Met in the UI. */
export function statusWord(status: CrosswalkStatus): StatusWord {
  return status === "Covered" ? "Met" : status;
}

const PILL: Record<StatusWord, string> = {
  Met: "bg-success/10 text-success border-success/30",
  Partial: "bg-warning/10 text-warning border-warning/30",
  Gap: "bg-destructive/10 text-destructive border-destructive/30",
  "Not started": "bg-muted text-muted-foreground border-border",
};

export function StatusPill({ status, className = "", notStarted = false, inline = false, embedded = false }: { embedded?: boolean; inline?: boolean; status: CrosswalkStatus | StatusWord; className?: string; notStarted?: boolean }) {
  // Before any control is linked, a gap is "not started" rather than failing (same vocabulary as the Overview matrix).
  const word = notStarted && status === "Gap" ? "Not started" : status === "Covered" ? "Met" : (status as StatusWord);
  const hint = {
    Met: "A linked control has a current passing test and current evidence.",
    Partial: "Check the linked tests and evidence.",
    Gap: "Check for missing controls, failed tests or expired exceptions.",
    "Not started": "No control is mapped yet.",
  }[word];
  return (
    <span
      data-status={word}
      title={inline ? undefined : hint}
      role={inline ? undefined : "note"}
      aria-label={inline ? undefined : word + ". " + hint}
      tabIndex={inline || embedded ? undefined : 0}
      className={
        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold whitespace-nowrap " +
        PILL[word] +
        " " +
        className
      }
    >
      {word}
    </span>
  );
}

export type CoreFrameworkId = "soc2" | "nist-csf" | "iso27001" | "pci";

export interface CoreFramework {
  id: CoreFrameworkId;
  title: string;
  /** Normalised prefixes that identify a library name, for example "soc2" for "SOC 2 Type II". */
  prefixes: string[];
  /** Normalised names that only match exactly, for example "nist" but not "nist80053". */
  exact?: string[];
}

export const CORE_FRAMEWORKS: CoreFramework[] = [
  { id: "soc2", title: "SOC 2", prefixes: ["soc2"] },
  { id: "nist-csf", title: "NIST CSF", prefixes: ["nistcsf", "cybersecurityframework"], exact: ["nist"] },
  { id: "iso27001", title: "ISO 27001", prefixes: ["iso27001", "isoiec27001"], exact: ["iso"] },
  { id: "pci", title: "PCI DSS", prefixes: ["pci"] },
];

const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/** True when a library name such as "NIST CSF 2.0" belongs to a core framework. */
export function matchesFramework(library: string, framework: CoreFramework): boolean {
  const name = norm(library);
  if (!name) return false;
  return framework.prefixes.some((p) => name.startsWith(p)) || !!framework.exact?.includes(name);
}

/** Core framework for an id, title or alias such as "SOC2", "nist" or "PCI DSS". */
export function findCoreFramework(value: string): CoreFramework | undefined {
  const name = norm(value);
  return CORE_FRAMEWORKS.find((f) => norm(f.id) === name || matchesFramework(value, f));
}

/** Library name in `libraries` selected by a query value, or "" for the CISOKit baseline. */
export function resolveLibrary(value: string | null | undefined, libraries: string[]): string {
  if (!value) return "";
  const direct = libraries.find((l) => norm(l) === norm(value));
  if (direct) return direct;
  const core = findCoreFramework(value);
  return (core && libraries.find((l) => matchesFramework(l, core))) || "";
}

/**
 * Link to the crosswalk filtered to one framework. The value goes in the hash
 * so the link stays a plain route for the browser link check, and the page
 * also accepts the same value as `?framework=`.
 */
export function crosswalkHref(framework: string, base = "/control-crosswalk") {
  return base + "#framework=" + encodeURIComponent(framework);
}

/** Framework filter from `?framework=` or `#framework=` in the current URL. */
export function frameworkFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  const query = new URLSearchParams(window.location.search).get("framework");
  if (query) return query;
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("framework");
  return hash || null;
}

/* ------------------------------------------------------------------ */
/* Detail drawer                                                       */
/* ------------------------------------------------------------------ */

type DrawerRow = CoverageRow & { library?: string; ref?: string };

const HEAD = "sticky top-0 z-10 bg-card text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap px-3 py-2 border-b border-border";
const CELL = "px-3 py-2 border-b border-border/60 align-top";

export function OverlapBadge({ count }: { count: number }) {
  return <span className="fw-overlap" data-overlap={count}>
    {count ? "Mapped to " + count + (count === 1 ? " framework" : " frameworks") : "No framework mapping"}
  </span>;
}

/** The frame resets filters. Segment and legend links remain independent targets. */
function CoverageChart({ children, title, library }: { children: ReactNode; title: string; library?: string }) {
  return <div className="coverage-chart">
    <a className="coverage-all" aria-label={"Show all requirements for " + title}
      href={(library ? "?framework=" + encodeURIComponent(library) : "?") + "#coverage-table"} />
    {children}
  </div>;
}

const stages = {
  Mapped: (row: CoverageRow) => row.controls.length > 0,
  Tested: (row: CoverageRow) => row.controls.some(c => c.tested || c.ready),
  Verified: (row: CoverageRow) => row.controls.some(c => c.ready),
};

export function CoverageTable({ rows: initial, children, frameworkNames }: { frameworkNames?: Map<string, string[]>; rows: CoverageRow[]; children?: ReactNode }) {
  const [updated, setUpdated] = useState<CoverageRow[]>();
  const rows = updated ?? initial;
  const examples = frameworkNames ? [] : frameworkRows(rows);
  const libraries = [...new Set(examples.map(row => row.library))];
  const [requirement, show, close] = useDrawerParam("requirement");
  const open = rows.find(r => r.requirement === requirement);
  const read = () => {
    const params = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
    return { stage: params.get("stage") || "", framework: frameworkFromLocation(), q: params.get("q") || "", status: params.get("status") || "", sort: params.get("sort") || "" };
  };
  const [view, setView] = useState(read);
  useEffect(() => {
    const sync = () => setView(read());
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
    };
  }, []);
  function change(key: keyof typeof view, value: string, resetSearch = false) {
    const url = new URL(window.location.href);
    if (resetSearch) {
      url.searchParams.delete("q");
      url.searchParams.delete(key === "stage" ? "status" : "stage");
    }
    if (key === "framework") {
      const hash = new URLSearchParams(url.hash.slice(1));
      if (hash.has("framework")) {
        hash.delete("framework");
        url.hash = hash.toString();
      }
    }
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    history.replaceState(history.state, "", url);
    setView(read());
  }
  const library = resolveLibrary(view.framework, libraries);
  const selected = examples.filter(row => row.library === library);
  const source: DrawerRow[] = library ? selected : rows;
  const notStarted = rows.length > 0 && rows.every(row => !row.controls.length);
  const label = (r: DrawerRow) => notStarted ? "Not started" : statusWord(r.status);
  const statuses = ["Met", "Partial", notStarted ? "Not started" : "Gap"];
  const requested = view.status === "Covered" ? "Met" : notStarted && view.status === "Gap" ? "Not started" : view.status;
  const status = statuses.includes(requested) ? requested : "";
  const query = view.q.trim().toLowerCase();
  const stage = Object.entries({ ...stages, Unlinked: (row: CoverageRow) => !stages.Mapped(row) }).find(([name]) => name === view.stage);
  const shown = source.filter(r => (!stage || stage[1](r)) && (!status || label(r) === status) &&
    [r.requirement, r.ref, r.library, ...r.controls.map(c => c.title)].join(" ").toLowerCase().includes(query));
  if (view.sort === "az") shown.sort((a, b) => a.requirement.localeCompare(b.requirement));
  if (view.sort === "za") shown.sort((a, b) => b.requirement.localeCompare(a.requirement));
  if (view.sort === "status") shown.sort((a, b) => statuses.indexOf(label(b)) - statuses.indexOf(label(a)));
  if (view.sort === "controls") shown.sort((a, b) => b.controls.length - a.controls.length);
  function exportRows(format: "csv" | "json") {
    const records = shown.map(r => ({
      framework: library || "CISOKit baseline", reference: r.ref || "", requirement: r.requirement,
      status: label(r), mapped: stages.Mapped(r) ? "Yes" : "No", tested: stages.Tested(r) ? "Yes" : "No",
      verified: stages.Verified(r) ? "Yes" : "No", controls: r.controls.map(c => c.title + " (" + c.reason + ")").join("; "),
    }));
    if (format === "json") downloadText(JSON.stringify({ disclaimer: READINESS_DISCLAIMER, rows: records }, null, 2), "application/json", "crosswalk.json");
    else downloadCsv(csvDocument([["Framework", "Reference", "Requirement", "Status", "Mapped", "Current test", "Verified", "Controls"],
      ...records.map(r => Object.values(r)), ["DISCLAIMER", READINESS_DISCLAIMER, "", "", "", "", "", ""]]), "crosswalk.csv");
  }
  return (
    <Surface id="baseline" className="grid gap-3" data-crosswalk="">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid max-w-3xl gap-1">
          <h2 className="!m-0">{frameworkNames ? "CISOKit baseline" : "Requirement coverage"}</h2>
          <p className="!m-0 text-sm text-muted-foreground">
            Each requirement counts once per measure. Mapped means a control is linked. Tested means a linked
            control passed or failed within its cadence. Verified means the same control has a current pass and current
            evidence. Select a measure to filter the table or open a requirement to inspect its controls.
          </p>
        </div>
        <div role="group" aria-label="Coverage totals" className="flex flex-wrap gap-2 text-xs">
          {(["Covered", "Partial", "Gap"] as const).map((status) => (
            <button key={status} type="button" className="metric-count inline-flex items-center gap-1.5"
              title={"Show " + status.toLowerCase() + " requirements"}
              onClick={() => change("status", notStarted && status === "Gap" ? "Not started" : statusWord(status), true)}>
              <StatusPill inline status={status} notStarted={notStarted} />
              <span className="font-semibold tabular-nums">{source.filter((row) => row.status === status).length}</span>
            </button>
          ))}
        </div>
      </div>
      {!library && source.length >= 5 && <div className="grid gap-4 md:grid-cols-2">
        <CoverageChart title="Requirements by status">
          <Chart bare heading="h3" title="Requirements by status" hrefFor={name => "?status=" + encodeURIComponent(name) + "#coverage-table"} counts={Object.fromEntries(
            statuses.map(name => [name, source.filter(row => label(row) === name).length]))} />
        </CoverageChart>
        <CoverageChart title="Control links by requirement">
          <Chart bare heading="h3" title="Control links by requirement" hrefFor={name => "?stage=" + (name === "Linked" ? "Mapped" : "Unlinked") + "#coverage-table"} counts={{
            Linked: source.filter(stages.Mapped).length,
            Unlinked: source.filter(row => !stages.Mapped(row)).length,
          }} />
        </CoverageChart>
      </div>}
      <div role="group" aria-label="Requirement progress" className="grid gap-3 sm:grid-cols-3">
        {Object.entries(stages).map(([name, matches]) => {
          const count = source.filter(matches).length;
          const percent = source.length ? Math.round(100 * count / source.length) : null;
          return <button type="button" key={name} aria-pressed={stage?.[0] === name}
            className="grid gap-2 rounded-lg border border-border p-3 text-left aria-pressed:border-primary"
            onClick={() => change("stage", stage?.[0] === name ? "" : name, true)}>
            <span className="flex justify-between gap-2"><strong>{name}</strong>
              <span className="tabular-nums">{percent === null ? "No requirements" : count + " of " + source.length + " (" + percent + "%)"}</span>
            </span>
            <span aria-hidden="true" className="block h-2 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-primary" style={{ width: (percent ?? 0) + "%" }} />
            </span>
          </button>;
        })}
      </div>
      {notStarted && (
        <p className="!m-0 text-sm text-muted-foreground" data-crosswalk-not-started="">
          No controls are linked yet, so each requirement shows as not started rather than failing.
        </p>
      )}
      {!frameworkNames && <label className="max-w-sm">Framework
        <select aria-label="Crosswalk view" value={library} onChange={e => change("framework", e.target.value)}>
          <option value="">CISOKit baseline</option>
          {libraries.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex-1">Search crosswalk<input type="search" value={view.q} placeholder="Requirement, reference or control"
          onChange={e => change("q", e.target.value)}/></label>
        <label>Status<select value={status} onChange={e => change("status", e.target.value)}>
          <option value="">All statuses</option>{statuses.map(word => <option key={word}>{word}</option>)}
        </select></label>
        <label>Sort by<select value={view.sort} onChange={e => change("sort", e.target.value)}>
          <option value="">Library order</option><option value="az">Requirement A-Z</option><option value="za">Requirement Z-A</option>
          <option value="status">Gaps first</option><option value="controls">Most controls</option>
        </select></label>
        <button type="button" disabled={!shown.length} onClick={() => exportRows("csv")}>Export CSV</button>
        <button type="button" disabled={!shown.length} onClick={() => exportRows("json")}>Export JSON</button>
      </div>
      <p role="status" className="!m-0 text-sm text-muted-foreground">{shown.length} of {source.length} requirements shown{" "}
        {stage && <button type="button" onClick={() => change("stage", "")}>Clear {stage[0]} filter</button>}</p>
      {library && (
        <>
          <p>
            Each reference is an illustrative link. Status describes the baseline requirement only. Check the full
            scope with your reviewer.
          </p>
          <CoverageChart title={library + " supporting evidence"} library={library}>
            <Chart
              bare
              heading="h3"
              title={library + " supporting evidence"} tooltip
              hrefFor={name => "?framework=" + encodeURIComponent(library) + "&status=" + encodeURIComponent(name) + "#coverage-table"}
              counts={Object.fromEntries(
                (["Covered", "Partial", "Gap"] as const).map((status) => [
                  notStarted && status === "Gap" ? "Not started" : statusWord(status),
                  selected.filter((row) => row.status === status).length,
                ]),
              )}
            />
          </CoverageChart>
        </>
      )}
      <div
        className="relative max-h-[70vh] overflow-auto rounded-lg border border-border/60"
        role="region"
        id="coverage-table" aria-label="Crosswalk table"
        tabIndex={0}
      >
        <table className="w-full min-w-[44rem] border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th scope="col" className={HEAD + " left-0 z-20 min-w-[16rem]"}>
                Requirement
              </th>
              {library && (
                <th scope="col" className={HEAD + " min-w-[7rem]"}>
                  Reference
                </th>
              )}
              <th scope="col" className={HEAD + " min-w-[7rem]"}>
                Status
              </th>
              <th scope="col" className={HEAD + " min-w-[18rem]"}>
                Controls
              </th>
            </tr>
          </thead>
          <tbody>
            {!shown.length && <tr><td colSpan={library ? 4 : 3} className="p-4" data-empty-state="">No requirements match this view. Clear the search and status filter or choose another framework.</td></tr>}
            {shown.map((r) => (
              <tr key={(r.ref ? r.ref + " " : "") + r.requirement} className="cursor-pointer hover:bg-muted/40" onClick={() => show(r.requirement)}>
                <th scope="row" className={CELL + " sticky left-0 z-[1] bg-card text-left font-medium"}>
                  <button
                    type="button"
                    onClick={event => { event.stopPropagation(); show(r.requirement); }}
                    aria-haspopup="dialog"
                    className="!w-full !bg-transparent !text-foreground !border-0 !p-0 !rounded-none text-left font-medium hover:underline focus-visible:underline"
                  >
                    {r.requirement}
                  </button>
                </th>
                {library && <td className={CELL + " font-mono tabular-nums whitespace-nowrap"}>{r.ref}</td>}
                <td className={CELL}>
                  <button type="button" className="compliance-action" aria-haspopup="dialog" onClick={event => { event.stopPropagation(); show(r.requirement); }}>
                    <StatusPill embedded status={r.status} notStarted={notStarted} />
                  </button>
                  <div className="mt-1 text-xs text-muted-foreground">{stages.Verified(r) ? "Verified" : stages.Tested(r) ? "Tested" : stages.Mapped(r) ? "Mapped only" : "Unmapped"}</div>
                </td>
                <td className={CELL}>
                  {r.controls.length
                    ? <ul className="fw-control-stack">{r.controls.map((c) => <li key={c.id}>
                      <span>{c.title} <span className="text-muted-foreground">({c.reason.toLowerCase()})</span></span>
                      {frameworkNames && <button type="button" className="compliance-action" aria-haspopup="dialog" onClick={event => { event.stopPropagation(); show(r.requirement); }}>
                        <OverlapBadge count={frameworkNames.get(c.id)?.length ?? 0} />
                      </button>}
                    </li>)}</ul>
                    : "No control linked"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && <RequirementDrawer row={open} onClose={close} onRefresh={setUpdated} notStarted={notStarted} />}
      {children}
    </Surface>
  );
}
