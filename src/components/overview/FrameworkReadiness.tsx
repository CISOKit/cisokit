import type { MouseEvent, ReactNode } from "react";
import { ArrowRight, Link2, Minus, TrendingDown, TrendingUp } from "lucide-react";
import { formatDayShort } from "@/lib/format";
import Surface from "@/components/primitives/Surface";
import { frameworkExamples, frameworkRows, type CoverageRow } from "../../../selfhost/coverage.mjs";
import {
  CORE_FRAMEWORKS,
  StatusPill,
  crosswalkHref,
  matchesFramework,
  type CoreFramework,
  type CoreFrameworkId,
} from "@/selfhost/pages/Crosswalk";

export type { CoreFramework, CoreFrameworkId };

/** Live readiness for one core framework, aggregated from crosswalk rows. */
export interface FrameworkReadinessSummary {
  id: CoreFrameworkId;
  title: string;
  /** Library names in the crosswalk that matched this framework, for example "NIST CSF 2.0". */
  libraries: string[];
  met: number;
  partial: number;
  gaps: number;
  total: number;
  /** Share of mapped requirements that are met, 0 to 100. 0 when nothing is mapped. */
  percent: number;
  /** Change in percentage points against the snapshot from 30 days ago, or null for a baseline. */
  delta: number | null;
}

export type ReadinessTone = "success" | "warning" | "danger";

/** Green at 80 percent and above, amber from 50 to 79, red below 50. */
export function readinessTone(percent: number): ReadinessTone {
  return percent >= 80 ? "success" : percent >= 50 ? "warning" : "danger";
}

/**
 * Per framework readiness from the coverage rows the API returns at
 * `/api/coverage`. Library names are matched flexibly (SOC 2 or SOC2, NIST CSF
 * or NIST, ISO 27001 or ISO27001, PCI or PCI DSS). A framework with no mapped
 * rows returns zero counts and a 0 percent readiness.
 */
export function frameworkReadiness(
  rows: CoverageRow[],
  previous: Partial<Record<CoreFrameworkId, number>> = {},
  frameworks: CoreFramework[] = CORE_FRAMEWORKS,
): FrameworkReadinessSummary[] {
  const mapped = frameworkRows(rows);
  return frameworks.map((framework) => {
    const own = mapped.filter((row) => matchesFramework(row.library, framework));
    const met = own.filter((row) => row.status === "Covered").length;
    const partial = own.filter((row) => row.status === "Partial").length;
    const gaps = own.filter((row) => row.status === "Gap").length;
    const total = own.length;
    const percent = total ? Math.round((100 * met) / total) : 0;
    const prior = previous[framework.id];
    return {
      id: framework.id,
      title: framework.title,
      libraries: [...new Set(own.map((row) => row.library))],
      met,
      partial,
      gaps,
      total,
      percent,
      delta: typeof prior === "number" && Number.isFinite(prior) ? percent - Math.round(prior) : null,
    };
  });
}

/** One row of the map once, satisfy many preview. */
export interface CrosswalkMatrixRow {
  requirement: string;
  status: CoverageRow["status"];
  controls: string[];
  /** Reference per framework, or null when the framework does not map this requirement. */
  refs: Record<CoreFrameworkId, string | null>;
  mappedCount: number;
}

/**
 * Requirements mapped to the most core frameworks first, then gaps before
 * partial before met so the preview leads with what needs work.
 */
export function crosswalkMatrix(
  rows: CoverageRow[],
  limit = 6,
  frameworks: CoreFramework[] = CORE_FRAMEWORKS,
): CrosswalkMatrixRow[] {
  const order = { Gap: 0, Partial: 1, Covered: 2 } as const;
  return rows
    .map((row) => {
      const refs = Object.fromEntries(
        frameworks.map((f) => {
          const refsFor = frameworkExamples.filter(
            (e) => e.requirement === row.requirement && matchesFramework(e.library, f),
          );
          return [f.id, refsFor.length ? refsFor.map((e) => e.ref).join(", ") : null];
        }),
      ) as Record<CoreFrameworkId, string | null>;
      return {
        requirement: row.requirement,
        status: row.status,
        controls: row.controls.map((c) => c.title),
        refs,
        mappedCount: Object.values(refs).filter(Boolean).length,
      };
    })
    .filter((row) => row.mappedCount > 0)
    .sort((a, b) => b.mappedCount - a.mappedCount || order[a.status] - order[b.status])
    .slice(0, limit);
}


/** Fewer mapped requirements than this read as a sample, not a readiness score. */
export const LOW_DATA_MIN = 5;

/**
 * True when a framework has not really started: too few mapped requirements, or
 * nothing met or in progress yet. Red means failing, so these cards draw a
 * neutral track and a prompt instead of a full bar of gaps.
 */
export function isLowData(summary: Pick<FrameworkReadinessSummary, "total" | "met" | "partial">): boolean {
  return summary.total < LOW_DATA_MIN || summary.met + summary.partial === 0;
}

export function DeltaChip({ delta, since }: { delta: number | null; since?: string }) {
  const base = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums whitespace-nowrap ";
  if (delta === null)
    return (
      <span data-delta="baseline" className={base + "border-border bg-muted text-muted-foreground"}
        title="First reading in this browser. The change appears on your next visit.">
        <Minus size={12} aria-hidden="true" />
        Baseline today
      </span>
    );
  const tone =
    delta > 0
      ? "border-success/30 bg-success-soft text-success"
      : delta < 0
        ? "border-danger/30 bg-danger-soft text-danger"
        : "border-border bg-muted text-muted-foreground";
  const Icon = delta > 0 ? TrendingUp : delta < 0 ? TrendingDown : Minus;
  const period = since ? "since " + formatDayShort(since) : "in 30 days";
  const label = delta === 0 ? "No change " + period : (delta > 0 ? "+" : "") + delta + " pts " + period;
  return (
    <span data-delta={delta > 0 ? "up" : delta < 0 ? "down" : "flat"} className={base + tone}>
      <Icon size={12} aria-hidden="true" />
      {label}
    </span>
  );
}

/** Coverage status a card segment or count filters the Crosswalk to. */
export type ReadinessStatus = CoverageRow["status"];

const SEGMENTS = [
  ["met", "bg-success", "Covered", "met"],
  ["partial", "bg-warning", "Partial", "partial"],
  ["gaps", "bg-destructive", "Gap", "gaps"],
] as const;

/** Adds or replaces one query parameter and keeps any hash, for relative links. */
export function withQuery(href: string, key: string, value: string): string {
  const [base, hash = ""] = href.split("#");
  const [path, query = ""] = base.split("?");
  const params = new URLSearchParams(query);
  params.set(key, value);
  return path + "?" + params.toString() + (hash ? "#" + hash : "");
}

export interface FrameworkCardProps {
  summary: FrameworkReadinessSummary;
  href: string;
  /** Date of the reading the delta compares against. */
  since?: string;
  onSelect?: (summary: FrameworkReadinessSummary) => void;
  /** Link for one status inside this framework. Defaults to the card link with `status=`. */
  statusHref?: (summary: FrameworkReadinessSummary, status: ReadinessStatus) => string;
}

export function FrameworkCard({ summary, href, onSelect, since, statusHref }: FrameworkCardProps) {
  const low = isLowData(summary);
  const started = summary.met + summary.partial > 0;
  const linkFor = (status: ReadinessStatus) => statusHref ? statusHref(summary, status) : withQuery(href, "status", status);
  const click = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onSelect) return;
    event.preventDefault();
    onSelect(summary);
  };
  return (
    <div
      data-framework={summary.id}
      data-low-data={low ? "" : undefined}
      className="framework-card group relative flex flex-col gap-3 rounded-xl border border-border/60 bg-card p-5 text-card-foreground transition hover:-translate-y-0.5 hover:border-border-strong hover:shadow-panel focus-within:border-border-strong motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* The title link stretches over the whole card. Status links sit above it. */}
        <a
          href={href} title="Open the requirements behind this readiness score"
          onClick={click}
          data-framework-link=""
          aria-label={`${summary.title}: ${low ? (started ? summary.total + " requirements mapped, not enough for a score" : "no controls mapped yet") : summary.percent + " percent ready"}. Open in Crosswalk.`}
          className="framework-card-link text-sm font-semibold tracking-tight !text-card-foreground !no-underline after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:!outline-none"
        >
          {summary.title}
        </a>
        <DeltaChip delta={summary.delta} since={since} />
      </div>
      <div className="flex items-baseline gap-2">
        <span className={"font-serif text-5xl leading-none tabular-nums " + (low ? "text-muted-foreground" : "text-foreground")}>
          {summary.percent}
          <span className="text-2xl align-top">%</span>
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {summary.met} of {summary.total} met
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={summary.title + " readiness"}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={summary.percent}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        {/* Stacked bar: met, partial and gap share of the mapped requirements. Low data keeps the neutral track. */}
        {!low && (
          <div className="relative z-10 flex h-full w-full gap-px">
            {SEGMENTS.map(([key, fill, status, word]) =>
              summary[key] > 0 &&
                // Pointer shortcut only. The Met, Partial and Gaps counts below are the same links for the keyboard.
                <a key={key} href={linkFor(status)} className={"h-full " + fill} tabIndex={-1} aria-hidden="true"
                  title={summary[key] + " " + word + ". Open in Crosswalk."}
                  style={{ width: (100 * summary[key]) / summary.total + "%" }} />)}
          </div>
        )}
      </div>
      {low ? (
        <div className="grid gap-2" data-framework-prompt="">
          <p className="!m-0 text-sm text-muted-foreground">
            {started
              ? "Only " + summary.total + " requirements mapped so far. Map " + LOW_DATA_MIN + " to see a readiness bar."
              : "No controls mapped yet. Link your first control."}
          </p>
          <span className="inline-flex w-fit items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition group-hover:bg-primary/90">
            <Link2 size={12} aria-hidden="true" />
            {started ? "Map requirements" : "Link a control"}
          </span>
        </div>
      ) : (
        <>
          <dl className="relative z-10 grid grid-cols-3 gap-2 text-xs m-0">
            {([["Met", "met", "Covered", "text-success"], ["Partial", "partial", "Partial", "text-warning"],
              ["Gaps", "gaps", "Gap", "text-destructive"]] as const).map(([label, key, status, tone]) => (
              <div key={key} className="grid gap-0.5">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="m-0">
                  {summary[key] > 0 ? (
                    <a href={linkFor(status)} data-framework-status={status}
                      aria-label={summary.title + ": " + summary[key] + " " + label.toLowerCase() + ". Open in Crosswalk."}
                      className={"framework-count text-sm font-semibold tabular-nums !no-underline " + tone}>
                      {summary[key]}
                    </a>
                  ) : (
                    <span className={"text-sm font-semibold tabular-nums " + tone}>{summary[key]}</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <span className="mt-auto inline-flex items-center gap-1 text-xs font-semibold text-link">
            View in Crosswalk<ArrowRight size={12} aria-hidden="true" className="transition-transform group-hover:translate-x-0.5" />
          </span>
        </>
      )}
    </div>
  );
}

export interface CrosswalkMatrixProps {
  rows: CrosswalkMatrixRow[];
  frameworks?: CoreFramework[];
  /** Link for "View full crosswalk". */
  crosswalkLink?: string;
  /** Link for one mapped reference, for example the Crosswalk filtered to that framework. */
  cellHref?: (framework: CoreFramework, row: CrosswalkMatrixRow) => string | undefined;
}

export function CrosswalkMatrix({ rows, frameworks = CORE_FRAMEWORKS, crosswalkLink = "/control-crosswalk", cellHref }: CrosswalkMatrixProps) {
  const columns = `minmax(12rem, 1.6fr) repeat(${frameworks.length}, minmax(7rem, 1fr))`;
  // Before any control is linked, every requirement is a gap by definition. Show it as not started, not as red.
  const notStarted = rows.every((row) => row.controls.length === 0);
  return (
    <section aria-labelledby="crosswalk-matrix-title" className="grid gap-3 border-t border-border/60 pt-5" data-crosswalk-matrix="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="crosswalk-matrix-title" className="!m-0">Map once, satisfy many</h3>
        <a href={crosswalkLink} className="inline-flex items-center gap-1 text-sm">
          View full crosswalk<ArrowRight size={14} aria-hidden="true" />
        </a>
      </div>
      <p className="!m-0 text-sm text-muted-foreground">
        One baseline requirement and its controls count toward every framework that maps it. References are
        illustrative links.
      </p>
      {notStarted && rows.length > 0 && (
        <p className="!m-0 text-sm text-muted-foreground" data-matrix-not-started="">
          No controls are linked yet, so each mapped requirement shows as not started rather than failing.
        </p>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No requirements map to these frameworks yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border/60">
          <div role="table" aria-label="Crosswalk preview" className="min-w-[40rem] text-sm">
            <div
              role="row"
              className="grid border-b border-border bg-muted/40"
              style={{ gridTemplateColumns: columns }}
            >
              <span role="columnheader" className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap">
                Baseline requirement
              </span>
              {frameworks.map((f) => (
                <span key={f.id} role="columnheader" className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap">
                  {f.title}
                </span>
              ))}
            </div>
            {rows.map((row) => (
              <div
                key={row.requirement}
                role="row"
                className="grid border-b border-border/60 last:border-b-0"
                style={{ gridTemplateColumns: columns }}
              >
                <span role="rowheader" className="grid gap-0.5 px-3 py-2">
                  <span className="font-medium">{row.requirement}</span>
                  {(() => {
                    const linked = row.controls.filter((c) => c.trim().toLowerCase() !== row.requirement.trim().toLowerCase());
                    if (row.controls.length && !linked.length) return null;
                    return (
                      <span className="text-xs text-muted-foreground">
                        {linked.length ? linked.join(", ") : "No control linked"}
                      </span>
                    );
                  })()}
                </span>
                {frameworks.map((f) => {
                  const ref = row.refs[f.id];
                  const link = ref ? cellHref?.(f, row) : undefined;
                  const content = (
                    <>
                      {notStarted ? (
                        <span className="inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-muted-foreground">
                          Not started
                        </span>
                      ) : (
                        <StatusPill inline status={row.status} />
                      )}
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">{ref}</span>
                    </>
                  );
                  return (
                    <span key={f.id} role="cell" className="flex flex-wrap items-center gap-2 px-3 py-2">
                      {ref ? (
                        link ? (
                          <a href={link} className="matrix-cell-link inline-flex flex-wrap items-center gap-2 !no-underline"
                            aria-label={row.requirement + ", " + f.title + " " + ref + ". Open in Crosswalk."}>
                            {content}
                          </a>
                        ) : content
                      ) : (
                        <span className="text-xs text-muted-foreground">Not mapped</span>
                      )}
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export interface FrameworkReadinessProps {
  /** Coverage rows from `/api/coverage` (the Overview `summary.rows`). */
  rows: CoverageRow[];
  /** Readiness percent per framework from a snapshot 30 days ago. Omit for a baseline. */
  previous?: Partial<Record<CoreFrameworkId, number>>;
  /** Called when a card is selected. The card still carries an href for new tabs. */
  onSelectFramework?: (summary: FrameworkReadinessSummary) => void;
  /** Card link. Defaults to the Control Crosswalk filtered to the framework. */
  hrefFor?: (summary: FrameworkReadinessSummary) => string;
  /** Link for "View full crosswalk". */
  crosswalkLink?: string;
  /** Number of matrix rows. Defaults to 6. */
  matrixLimit?: number;
  /** Date of the `previous` reading, for the delta label. */
  since?: string;
  frameworks?: CoreFramework[];
  /** Link for one status inside a framework. Defaults to the card link with `status=`. */
  statusHref?: (summary: FrameworkReadinessSummary, status: ReadinessStatus) => string;
  /** Optional controls on the panel header, for example a widget menu. */
  actions?: ReactNode;
}

export function FrameworkReadiness({
  rows,
  previous,
  onSelectFramework,
  hrefFor = (s) => crosswalkHref(s.libraries[0] ?? s.title),
  crosswalkLink = "/control-crosswalk",
  matrixLimit = 6,
  frameworks = CORE_FRAMEWORKS,
  since,
  statusHref,
  actions,
}: FrameworkReadinessProps) {
  const summaries = frameworkReadiness(rows, previous, frameworks);
  const matrix = crosswalkMatrix(rows, matrixLimit, frameworks);
  const byId = new Map(summaries.map((s) => [s.id, s]));
  const cellHref = (f: CoreFramework, row: CrosswalkMatrixRow) => {
    const summary = byId.get(f.id);
    return summary ? withQuery(hrefFor(summary), "requirement", row.requirement) : undefined;
  };
  return (
    <Surface as="section" aria-labelledby="framework-readiness-title" className="grid gap-5" data-framework-readiness="">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="framework-readiness-title" className="!m-0">Framework readiness</h2>
          <p className="!m-0 text-sm text-muted-foreground">
            Share of mapped requirements met, from live control tests and evidence freshness. Readiness is not a formal
            certification.
          </p>
        </div>
        {actions}
      </div>
      <div className="framework-grid grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {summaries.map((summary) => (
          <FrameworkCard key={summary.id} summary={summary} href={hrefFor(summary)} onSelect={onSelectFramework}
            since={since} statusHref={statusHref} />
        ))}
      </div>
      <CrosswalkMatrix rows={matrix} frameworks={frameworks} crosswalkLink={crosswalkLink} cellHref={cellHref} />
    </Surface>
  );
}

export default FrameworkReadiness;
