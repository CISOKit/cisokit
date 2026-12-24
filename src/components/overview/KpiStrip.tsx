import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { MetricExplainer, type MetricExplanation } from "./MetricExplainer";

type Row = Record<string, string>;

export type KpiTone = "success" | "warning" | "danger" | "neutral";

export interface Kpi {
  id: "controls" | "evidence" | "coverage" | "actions" | "risks";
  label: string;
  value: number;
  /** Text after the value, for example "of 18". */
  unit?: string;
  detail: string;
  tone: KpiTone;
  href: string;
  /** Where the tile opens, for its accessible name. */
  destination: string;
  explanation: MetricExplanation;
}

export interface KpiInput {
  controls?: Row[];
  freshness?: Partial<Record<string, number>>;
  totals?: Partial<Record<string, number>>;
  actions?: Row[];
  risks?: Row[];
  /** Today as YYYY-MM-DD. */
  today: string;
}

/** Builds a link to a page key with optional filters. */
export type LinkFor = (key: string, params?: Record<string, string>) => string;

const closed = (status?: string) => /^(done|closed|complete|completed|resolved)$/i.test(status || "");
const n = (value: number | undefined) => (Number.isFinite(value) ? Number(value) : 0);
const plural = (count: number, one: string, many = one + "s") => count + " " + (count === 1 ? one : many);

/** Control results as the Controls page shows them. Anything not passed or failed counts as not tested. */
export function controlResults(controls: Row[]) {
  const passed = controls.filter((c) => c["Test result"] === "Passed").length;
  const failed = controls.filter((c) => c["Test result"] === "Failed" || c["Test result"] === "Error").length;
  return { passed, failed, untested: controls.length - passed - failed, total: controls.length };
}

export function openActions(actions: Row[], today: string) {
  const open = actions.filter((a) => !closed(a.Status));
  const overdue = open.filter((a) => !!a["Due date"] && a["Due date"] < today);
  return { open: open.length, overdue: overdue.length };
}

/** Risks whose review date has passed, or whose acceptance expired or waits for approval. */
export function risksToReview(risks: Row[], today: string) {
  return risks.filter((r) =>
    r.acceptance === "Expired" || r.acceptance === "Pending" || (!!r["Review date"] && r["Review date"] < today));
}

/**
 * Headline measures for the Overview. Each one counts records the workspace
 * already shows and links to the list behind the number. A measure whose list
 * the current role cannot read is left out.
 */
export function overviewKpis(input: KpiInput, link: LinkFor): Kpi[] {
  const kpis: Kpi[] = [];
  if (input.controls) {
    const { passed, failed, untested, total } = controlResults(input.controls);
    kpis.push({
      id: "controls", label: "Controls passing", value: passed, unit: "of " + total,
      detail: total ? failed + " failed, " + untested + " not tested" : "No controls yet",
      tone: !total ? "neutral" : failed ? "danger" : untested ? "warning" : "success",
      href: link("controls", failed ? { result: "Failed" } : {}),
      destination: failed ? "failed controls" : "Controls",
      explanation: {
        counts: "Controls whose most recent test passed, out of every control in the workspace. A control that has never been tested counts as not tested, not as passing.",
        matters: "Auditors sample tested controls. A failed or untested control is the first thing they ask about.",
        next: [
          { label: "Review failed controls", href: link("controls", { result: "Failed" }) },
          { label: "Test untested controls", href: link("controls", { result: "Not tested" }) },
        ],
      },
    });
  }
  if (input.freshness) {
    const fresh = n(input.freshness.Fresh), due = n(input.freshness["Due soon"]), stale = n(input.freshness.Stale);
    const total = fresh + due + stale;
    kpis.push({
      id: "evidence", label: "Evidence fresh", value: fresh, unit: "of " + total,
      detail: total ? stale + " stale, " + due + " due soon" : "No evidence files yet",
      tone: !total ? "neutral" : stale ? "danger" : due ? "warning" : "success",
      href: link("evidence-vault", stale ? { freshness: "Stale" } : due ? { freshness: "Due soon" } : {}),
      destination: stale ? "stale evidence" : due ? "evidence due soon" : "Evidence Vault",
      explanation: {
        counts: "Evidence files uploaded within the review cadence of the controls they support. Files near the end of the cadence are due soon. Files past it are stale.",
        matters: "Stale evidence no longer shows that a control works today, so it stops counting toward readiness.",
        next: [
          { label: "Refresh stale evidence", href: link("evidence-vault", { freshness: "Stale" }) },
          { label: "Plan uploads that are due soon", href: link("evidence-vault", { freshness: "Due soon" }) },
        ],
      },
    });
  }
  if (input.totals) {
    const covered = n(input.totals.Covered), partial = n(input.totals.Partial), gaps = n(input.totals.Gap);
    const total = covered + partial + gaps;
    kpis.push({
      id: "coverage", label: "Requirements covered", value: covered, unit: "of " + total,
      detail: total ? gaps + " gaps, " + partial + " partial" : "No requirements mapped yet",
      tone: !total ? "neutral" : gaps ? "danger" : partial ? "warning" : "success",
      href: link("control-crosswalk", gaps ? { status: "Gap" } : {}),
      destination: gaps ? "requirement gaps in Crosswalk" : "Crosswalk",
      explanation: {
        counts: "Baseline requirements with at least one linked control that passed its test and has current evidence. Partial means a control is linked but not yet ready. A gap has no ready control.",
        matters: "One covered requirement counts toward every framework that maps it, so closing a gap here helps several frameworks at once.",
        next: [
          { label: "Open requirement gaps", href: link("control-crosswalk", { status: "Gap" }) },
          { label: "Link a control to a requirement", href: link("control-crosswalk") },
        ],
      },
    });
  }
  if (input.actions) {
    const { open, overdue } = openActions(input.actions, input.today);
    kpis.push({
      id: "actions", label: "Open actions", value: open,
      detail: open ? (overdue ? plural(overdue, "action") + " overdue" : "None overdue") : "No open remediation work",
      tone: overdue ? "danger" : open ? "warning" : "success",
      href: link("actions", overdue ? { due: "overdue" } : open ? { status: "Open" } : {}),
      destination: overdue ? "overdue actions" : "Remediation actions",
      explanation: {
        counts: "Remediation actions that are not done or closed. An action is overdue once its due date has passed.",
        matters: "Open actions are the work that turns a failed test or an accepted risk back into a passing control.",
        next: [
          { label: "Review overdue actions", href: link("actions", { due: "overdue" }) },
          { label: "See all open actions", href: link("actions", { status: "Open" }) },
        ],
      },
    });
  }
  if (input.risks) {
    const review = risksToReview(input.risks, input.today).length;
    kpis.push({
      id: "risks", label: "Risks to review", value: review, unit: "of " + input.risks.length,
      detail: review ? "Past review date or awaiting a decision" : input.risks.length ? "All reviews current" : "No risks recorded",
      tone: review ? "warning" : input.risks.length ? "success" : "neutral",
      href: link("risks", review ? { review: "due" } : {}),
      destination: review ? "risks to review" : "Risk register",
      explanation: {
        counts: "Risks whose review date has passed, plus risk acceptances that expired or are waiting for an administrator to approve them.",
        matters: "An acceptance is only valid until its review date. After that the risk needs a fresh decision.",
        next: [
          { label: "Review risks", href: link("risks", { review: "due" }) },
          { label: "Open the risk register", href: link("risks") },
        ],
      },
    });
  }
  return kpis;
}

export interface KpiStripProps {
  kpis: Kpi[];
  /** Optional controls on the strip header, for example a widget menu. */
  actions?: ReactNode;
}

export function KpiStrip({ kpis, actions }: KpiStripProps) {
  if (!kpis.length) return null;
  return (
    <section aria-labelledby="kpi-strip-title" className="kpi-section" data-kpi-strip={kpis.length}>
      <div className="widget-head">
        <h2 id="kpi-strip-title" className="sr-only">Key measures</h2>
        {actions}
      </div>
      <ul className="kpi-strip">
        {kpis.map((kpi) => (
          <li key={kpi.id} className="kpi-tile" data-kpi={kpi.id} data-tone={kpi.tone}>
            <div className="kpi-top">
              <a href={kpi.href} className="kpi-link"
                aria-label={kpi.label + ": " + kpi.value + (kpi.unit ? " " + kpi.unit : "") + ". " + kpi.detail + ". Open " + kpi.destination + "."}>
                {kpi.label}
              </a>
              <MetricExplainer label={kpi.label} explanation={kpi.explanation} />
            </div>
            <p className="kpi-value">
              <span className="tabular-nums">{kpi.value}</span>
              {kpi.unit && <span className="kpi-unit">{kpi.unit}</span>}
            </p>
            <p className="kpi-detail">
              <span className="kpi-dot" aria-hidden="true" />
              {kpi.detail}
            </p>
            <ArrowUpRight size={16} aria-hidden="true" className="kpi-arrow" />
          </li>
        ))}
      </ul>
    </section>
  );
}

export default KpiStrip;
