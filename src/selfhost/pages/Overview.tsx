import { EmailBatch, EmailEnabled } from "../components/Email";
import { LoadedFrameworkReadiness } from "../components/FrameworkViews";
import type { LoadedFramework } from "../components/framework-state";
import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, CheckCircle2, LayoutGrid, Sparkles, XCircle } from "lucide-react";
import Surface from "@/components/primitives/Surface";
import { Chart, type ChartSegment } from "../components/Chart";
import { StatusChip } from "../components/StatusChip";
import { FrameworkReadiness, frameworkReadiness, isLowData } from "@/components/overview/FrameworkReadiness";
import { NeedsAttention, attentionItems, type NeedsAttentionInput } from "@/components/overview/NeedsAttention";
import { WorkspaceProgress, type WorkspaceStep } from "@/components/overview/WorkspaceProgress";
import { KpiStrip, controlResults, openActions, overviewKpis } from "@/components/overview/KpiStrip";
import { FixFirstList, fixFirstItems } from "@/components/overview/FixFirstList";
import { SinceLastVisit, type VisitCounts, type VisitSnapshot } from "@/components/overview/SinceLastVisit";
import { ExecutiveSummary } from "@/components/overview/ExecutiveSummary";
import { WidgetCustomizer, useOverviewLayout } from "@/components/overview/WidgetCustomizer";
import { WIDGETS, deepLink, type WidgetId } from "@/components/overview/widgets";
import { visibleWidgets } from "@/lib/dashboard-layout";
import { lastTestOf, latestResultOf } from "@/lib/control-gaps";
import { api } from "../api";
import { ExecutiveDashboard } from "../uplift/executive-overview/ExecutiveDashboard";
import type { ExecutiveSummaryInput, ExecutiveSummarySection } from "@/lib/exec-summary";
import type { CoverageRow } from "../../../selfhost/coverage.mjs";

type Row = Record<string, string>;

export interface OverviewCheck {
  id: string;
  label: string;
  collector: string;
  result: string;
  detail: string;
}

export interface OverviewSnapshot {
  title?: string;
  updated?: string;
  controls?: number;
  untested?: number;
  failed?: number;
  missingFiles?: number;
  staleFiles?: number;
}

export interface OverviewSummary {
  rows: CoverageRow[];
  totals: Record<string, number>;
  freshness: Record<string, number>;
}

/** Record lists the Overview reads. A list the role cannot read is left out, and its widgets adapt. */
export type OverviewLists = Partial<Record<"controls" | "control-tests" | "risks" | "actions" | "evidence-vault" | "auditor" | "trust-requests", Row[]>>;

export function indexTests(rows:Row[] = []) {
  const byControl = new Map<string,Row[]>();
  for (const test of rows) {
    const history = byControl.get(test.control) ?? [];
    history.push(test);
    byControl.set(test.control, history);
  }
  return byControl;
}

export function controlStatus(row:Row, tests:Row[] = []) {
  const result = lastTestOf(row, tests) ? latestResultOf(row, tests) : "Not tested";
  return result === "Not run" ? "Not tested" : result;
}

export interface OverviewProps {
  canDraft?: boolean;
  loadedFrameworks?: LoadedFramework[];
  sample: boolean;
  admin: boolean;
  staff: boolean;
  company?: string | null;
  setupDone: boolean;
  summary?: OverviewSummary;
  lists: OverviewLists;
  checks: OverviewCheck[];
  /** Automated checks this instance can run, for the checks widget. */
  available: Pick<OverviewCheck, "id" | "collector">[];
  snapshot?: OverviewSnapshot;
  /** Earlier readiness reading for the trend chips. */
  trend?: { at: string; values: Record<string, number> };
  steps: WorkspaceStep[];
  /** Route for a page key. Handles sample workspace paths. */
  href: (key: string) => string;
  /** Today as YYYY-MM-DD. */
  today: string;
  /** Restores onboarding the person hid. Shown in the toolbar only while setup is hidden. */
  onboarding?: { label: string; show: () => void };
}

const DAY = 86400000;
/** Hash fragments the command palette uses to run Overview actions. */
export const OVERVIEW_ACTIONS = { customize: "customize", summary: "executive-summary" } as const;
/** Synthetic change since a week-old visit, shown only in the read-only sample workspace. */
const SAMPLE_VISIT_SHIFT: Record<string, number> = { passing: -2, failed: 1, covered: -3, stale: 2, openActions: 1, attention: 1 };
const sum = (counts: Record<string, number>) => Object.values(counts).reduce((total, n) => total + n, 0);

/** Below five records a stacked bar reads as one block of color, so show the counts as a compact summary. */
export function LowData({ title, counts, href, action, hrefFor }: { hrefFor?: (name:string) => string; title: string; counts: Record<string, number>; href: string; action: string }) {
  const entries = Object.entries(counts).filter(([, n]) => n > 0);
  const total = entries.reduce((s, [, n]) => s + n, 0);
  return (
    <Surface as="section" aria-label={title} className="flex h-full flex-wrap items-center gap-x-6 gap-y-3" data-low-data="">
      <div className="grid min-w-0 flex-1 gap-1">
        <h2 className="!m-0">{title}</h2>
        <p className="!m-0 text-sm text-muted-foreground">
          {total ? total + (total === 1 ? " record so far" : " records so far") + ". The chart appears once there are five." : "Nothing recorded yet."}
        </p>
      </div>
      <ul className="flex flex-wrap gap-2">
        {entries.map(([name, n]) => <li key={name}><a className="inline-flex items-center gap-2" href={hrefFor?.(name) ?? href} title={"Show " + name.toLowerCase() + " records"}><StatusChip inline label={name}/><span className="font-semibold tabular-nums">{n}</span></a></li>)}
      </ul>
      <a href={href} className="text-sm font-semibold">{action}</a>
    </Surface>
  );
}

/** One readiness chart, or the low data summary below five records. */
function ReadinessChart({ title, counts, href, action, hrefFor, noun }: {
  title: string; counts: Record<string, number>; href: string; action: string;
  hrefFor: (name: string) => string; noun: [string, string];
}) {
  if (sum(counts) < 5) return <LowData hrefFor={hrefFor} title={title} counts={counts} href={href} action={action} />;
  const tip = (s: ChartSegment) => s.name + ": " + s.count + " " + (s.count === 1 ? noun[0] : noun[1]) + " (" + s.percent + "%). Select to open the list.";
  return (
    <Surface className="h-full">
      <Chart bare title={title} counts={counts} hrefFor={hrefFor} tooltip={tip} />
    </Surface>
  );
}

const collectorName = (collector: string) =>
  ({ directory: "Directory", instance: "Instance", aws: "AWS account", idp: "Identity provider", github: "Code hosting" } as Record<string, string>)[collector] ?? "Program";

export function Overview(props: OverviewProps) {
  const { sample, admin, staff, company, setupDone, summary, checks, available, snapshot, trend, steps, href, today } = props;
  const lists = useMemo(() => {
    if (!props.lists["control-tests"]) return props.lists;
    const byControl = indexTests(props.lists["control-tests"]);
    return {...props.lists, controls:props.lists.controls?.map(row => ({
      ...row, "Test result":controlStatus(row, byControl.get(row.id)),
    }))};
  }, [props.lists]);
  // Coverage treats missing attachments as stale. Use the vault labels for drilldowns.
  const freshness = lists["evidence-vault"]?.reduce<Record<string, number>>((counts, file) => {
    const label = file.freshness || "Missing";
    counts[label] = (counts[label] ?? 0) + 1;
    return counts;
  }, {Fresh:0, "Due soon":0, Stale:0}) ?? summary?.freshness;
  type Program = {digestEnabled:boolean; sections: ExecutiveSummarySection[]; items: {id:string; kind:string; title:string; owner:string; state:string; dueDate:string; href:string}[]};
  const [program, setProgram] = useState<Program | null>();
  const emailEnabled = useContext(EmailEnabled);
  const [sending, setSending] = useState(false);
  const [delivery, setDelivery] = useState("");
  async function sendDigest() {
    if (sample || !admin || !program?.digestEnabled || sending) return;
    setSending(true);
    setDelivery("");
    try {
      const {sent} = await api<{sent:boolean}>("reminders/send", {});
      setDelivery(sent ? "Reminder digest sent." : "Delivery is disabled. Check REMINDER_WEBHOOK_URL.");
    } catch {
      setDelivery("Delivery could not be confirmed. Check the webhook before retrying.");
    } finally {
      setSending(false);
    }
  }
  useEffect(() => {
    if (sample || !staff) return;
    let active = true;
    const refresh = () => void api<Program>("executive-summary?format=json")
      .then(result => { if (active) setProgram(result); })
      .catch(() => { if (active) setProgram(null); });
    refresh();
    window.addEventListener("cisokit:records-changed", refresh);
    return () => {
      active = false;
      window.removeEventListener("cisokit:records-changed", refresh);
    };
  }, [sample, staff]);
  const [customizing, setCustomizing] = useState(false);
  const { layout, update, reset, status } = useOverviewLayout(!sample && staff);
  // Command palette actions land here as /overview#customize and /overview#executive-summary.
  useEffect(() => {
    const run = () => {
      const hash = location.hash.slice(1);
      if (hash === OVERVIEW_ACTIONS.summary && !sample && !program) return;
      if (hash !== OVERVIEW_ACTIONS.customize && hash !== OVERVIEW_ACTIONS.summary) return;
      history.replaceState(history.state, "", location.pathname + location.search);
      if (hash === OVERVIEW_ACTIONS.customize) setCustomizing(true);
      else requestAnimationFrame(() => document.querySelector<HTMLButtonElement>("[data-exec-download]")?.click());
    };
    run();
    window.addEventListener("hashchange", run);
    return () => window.removeEventListener("hashchange", run);
  }, [sample, program]);
  const link = (key: string, params: Record<string, string> = {}, hash?: string) => {
    if (key === "actions" && (params.due === "overdue" || params.status === "Open"))
      return deepLink(href(key), {"f.Work":"Open", due:params.due}, hash);
    if (key === "control-crosswalk" && props.loadedFrameworks && params.status)
      return deepLink(href(key), {coverage:params.status}, hash);
    if (key === "control-crosswalk" && params.status)
      return deepLink(href(key), params, "baseline");
    if (key === "controls" && params.result === "Failed" && lists.controls?.some(row => row["Test result"] === "Error"))
      return deepLink(href(key), {"f.Outcome":"Failed or in error"}, hash);
    return deepLink(href(key), params, hash);
  };
  const crosswalk = href("control-crosswalk");

  const totals = props.loadedFrameworks?.reduce((sum, f) => ({
    Covered: sum.Covered + f.totals.Covered,
    Partial: sum.Partial + f.totals.Partial,
    Gap: sum.Gap + f.totals.Gap,
  }), { Covered: 0, Partial: 0, Gap: 0 }) ?? summary?.totals;
  const kpis = overviewKpis({
    controls: lists.controls, freshness, totals,
    actions: lists.actions, risks: lists.risks, today,
  }, link);
  const fixes = fixFirstItems({
    controls: lists.controls, evidence: lists["evidence-vault"], actions: lists.actions, risks: lists.risks, today,
  }, link);
  const attentionInput: NeedsAttentionInput = {
    freshness, checks, controls: lists.controls, risks: lists.risks,
    auditorRequests: lists.auditor, trustRequests: lists["trust-requests"],
    hrefs: {
      evidence: href("evidence-vault"), controls: href("controls"), risks: href("risks"),
      checks: admin && !sample ? "/system" : link("controls", { result: "Failed" }),
      "stale-evidence": link("evidence-vault", { freshness: "Stale" }),
      "due-evidence": link("evidence-vault", { freshness: "Due soon" }),
      "failed-tests": link("controls", { result: "Failed" }),
      "expired-acceptances": link("risks", { acceptance: "Expired" }),
      "expiring-acceptances": link("risks", { review: "expiring" }),
      "pending-acceptances": link("risks", { acceptance: "Pending" }),
      ...(sample ? {} : {
        "auditor-requests": deepLink("/auditor", { status: "Open" }),
        "trust-requests": deepLink("/trust-requests", { "f.Queue": "waiting" }),
      }),
    },
  };
  const attention = attentionItems(attentionInput);
  const frameworks = props.loadedFrameworks?.map(f => ({
    title: f.shortName, percent: f.readiness, met: f.totals.Covered, partial: f.totals.Partial,
    gaps: f.totals.Gap, total: f.requirementCount,
  })) ?? (summary ? frameworkReadiness(summary.rows) : []);

  // Counts for "Since your last visit". Each one is left out when its list is not readable.
  const results = lists.controls ? controlResults(lists.controls) : null;
  const visitCounts: VisitCounts = {
    ...(results ? { passing: results.passed, failed: results.failed } : {}),
    ...(summary ? { stale: freshness?.Stale ?? 0, covered: totals?.Covered ?? 0 } : {}),
    ...(lists.actions ? { openActions: openActions(lists.actions, today).open } : {}),
    attention: attention.length,
  };
  // The sample workspace has no history, so it compares against a fixed synthetic week-old visit.
  const [samplePrevious] = useState<VisitSnapshot | undefined>(() => sample ? {
    at: new Date(Date.now() - 7 * DAY).toISOString(),
    counts: Object.fromEntries(Object.entries(visitCounts).map(([key, value]) => [key,
      Math.max(0, (value ?? 0) + (SAMPLE_VISIT_SHIFT[key] ?? 0))])) as VisitCounts,
  } : undefined);

  const buildSummary = (): ExecutiveSummaryInput => ({
    company: sample ? "Sample workspace" : company,
    program: program?.sections,
    generatedAt: new Date().toISOString(),
    note: sample ? "Synthetic records and replayed checks" : undefined,
    frameworks: frameworks.map((f) => ({ title: f.title, percent: f.percent, met: f.met, partial: f.partial, gaps: f.gaps,
      total: f.total, lowData: isLowData(f) })),
    metrics: kpis.map((k) => ({ label: k.label, value: k.value + (k.unit ? " " + k.unit : ""), detail: k.detail })),
    fixFirst: fixes.slice(0, 5).map((f) => ({ title: f.title + " (" + f.reason.toLowerCase() + ")", detail: f.detail })),
    attention: attention.map((a) => ({ title: a.title + " (" + a.count + ")", detail: a.detail })),
  });

  const failingChecks = checks.filter((c) => /fail|error/i.test(c.result));
  const widgets: Record<WidgetId, () => ReactNode> = {
    executive: () => (sample || staff) && <ExecutiveDashboard sample={sample} admin={admin} href={href} link={link} />,
    kpis: () => kpis.length > 0 && <KpiStrip kpis={kpis} />,
    readiness: () => props.loadedFrameworks
      ? <LoadedFrameworkReadiness canLoad={admin && !sample} enabled={staff || sample} crosswalk={crosswalk} />
      : summary && (
      <FrameworkReadiness rows={summary.rows} crosswalkLink={crosswalk} previous={trend?.values} since={trend?.at}
        hrefFor={(s) => deepLink(crosswalk, { framework: s.libraries[0] ?? s.title }, "baseline")}
        statusHref={(s, value) => deepLink(crosswalk, { framework: s.libraries[0] ?? s.title, status: value }, "baseline")} />
    ),
    "fix-first": () => (sample || staff) && lists.controls && (
      <FixFirstList items={fixes} moreHref={link("controls")} />
    ),
    attention: () => (sample || staff) && <NeedsAttention items={attention} />,
    "since-last": () => (sample || staff) && (
      <SinceLastVisit counts={visitCounts} previous={samplePrevious} hrefs={{
        passing: link("controls", { result: "Passed" }), failed: link("controls", { result: "Failed" }),
        covered: link("control-crosswalk", { status: "Covered" }), stale: link("evidence-vault", { freshness: "Stale" }),
        openActions: link("actions", { status: "Open" }), attention: visibleWidgets(layout).includes("attention") ? "#attention" : attention[0]?.href || href("controls"),
      }} />
    ),
    setup: () => steps.length > 0 && (
      <div className="grid h-full content-start gap-2">
        <WorkspaceProgress steps={steps} />
        <p className="muted !m-0">Confirm your backup schedule separately in the <a href="/help/backup">recovery guide</a>.</p>
      </div>
    ),
    freshness: () => freshness && (
      <ReadinessChart title="Evidence freshness" counts={freshness} href={href("evidence-vault")} action="Open Evidence Vault"
        hrefFor={(name) => link("evidence-vault", { freshness: name })} noun={["record", "records"]} />
    ),
    coverage: () => totals && (
      <ReadinessChart title="Requirement coverage" counts={totals} href={crosswalk} action="Open Crosswalk"
        hrefFor={(name) => link("control-crosswalk", { status: name })} noun={["requirement", "requirements"]} />
    ),
    checks: () => (
      <Surface as="section" aria-labelledby="checks-title" className="grid h-full content-start gap-3" data-checks-widget="">
        <h2 id="checks-title" className="!m-0">Automated checks</h2>
        {!sample && <p className="!m-0 text-sm text-muted-foreground">{available.length} checks in {new Set(available.map(c => c.collector)).size} groups.{" "}
          <a href={admin ? "/system" : "/help/integrations-and-ingest"}>See which ones run here.</a></p>}
        {snapshot ? (
          <>
            <p className="!m-0 text-sm">
              {snapshot.title} at {new Date(snapshot.updated ?? "").toLocaleString()}
            </p>
            <ul className="check-stats">
              {([
                ["Controls", snapshot.controls, link("controls"), "neutral"],
                ["Untested", snapshot.untested, link("controls", { result: "Not tested" }), snapshot.untested ? "warning" : "neutral"],
                ["Failed or in error", snapshot.failed, link("controls", { result: "Failed" }), snapshot.failed ? "danger" : "neutral"],
                ["Evidence without files", snapshot.missingFiles, link("evidence-vault", { freshness: "Missing" }), snapshot.missingFiles ? "warning" : "neutral"],
                ["Expired files", snapshot.staleFiles ?? 0, link("evidence-vault", { freshness: "Stale" }), snapshot.staleFiles ? "danger" : "neutral"],
              ] as const).map(([label, value, to, tone]) => (
                <li key={label}>
                  <a href={to} className="check-stat" title={"Show " + label.toLowerCase()} data-tone={tone}>
                    <strong className="tabular-nums">{value ?? 0}</strong>
                    <span>{label}</span>
                  </a>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="!m-0 text-sm">Waiting for the first automated check.</p>
        )}
        {failingChecks.length > 0 && (
          <ul className="check-failures">
            {failingChecks.slice(0, 3).map((c) => (
              <li key={c.id}>
                <a href={admin && !sample ? "/system" : link("controls", { result: "Failed" })} className="check-failure">
                  <XCircle size={15} aria-hidden="true" />
                  <span><b>{collectorName(c.collector)}: {c.label}</b> {c.detail}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
        {sample && <a href="/sample/controls" className="widget-more">Inspect recorded control tests<ArrowRight size={14} aria-hidden="true" /></a>}
      </Surface>
    ),
    "next-steps": () => {
      const items: [string, string, string][] = sample ? [
        ["Follow a failed test to remediation", "Open a control, read its playbook, then the linked action.", link("controls", {result:"Failed"})],
        ["Check evidence freshness", "See which files are fresh, due soon or stale.", href("evidence-vault")],
        ["Review the risk register", "Likelihood, impact and treatment on one matrix.", href("risks")],
        ["Preview the Trust Center", "What visitors see about your published controls.", href("public")],
      ] : [
        ...(!setupDone && admin && !steps.length ? [["Finish setup", "Sign-in, storage and the starter program.", "/setup"] as [string, string, string]] : []),
        ["Review controls", "Check owners and test procedures.", "/controls"],
        ["Check supporting evidence", "Find files and written attestations for each control.", "/evidence-vault"],
        ...(props.canDraft ? [["Draft customer replies", "Choose a standard question set or import a CSV. Review each reply before export.", "/vendors#security-questionnaires"] as [string, string, string]] : []),
        ["Review policies", "Check approval and acknowledgement status.", "/policies"],
        ...(admin ? [["Start an access review", "Review one account per active person.", "/access"] as [string, string, string]] : []),
      ];
      return (
        <Surface as="section" aria-labelledby="next-steps-title" className="grid h-full content-start gap-3" data-next-steps="">
          <h2 id="next-steps-title" className="!m-0">Next steps</h2>
          <ul className="step-cards">
            {items.map(([title, detail, to]) => (
              <li key={title}>
                <a href={to} className="step-card">
                  <span className="grid gap-0.5">
                    <span className="font-semibold">{title}</span>
                    <span className="text-sm text-muted-foreground">{detail}</span>
                  </span>
                  <ArrowRight size={16} aria-hidden="true" className="step-card-arrow" />
                </a>
              </li>
            ))}
          </ul>
        </Surface>
      );
    },
  };

  const shown = visibleWidgets(layout)
    .map((id) => [id, widgets[id]()] as const)
    .filter(([, node]) => node !== null && node !== undefined && node !== false);
  const hiddenCount = layout.widgets.length - visibleWidgets(layout).length;
  // When the executive dashboard leads the layout it sits above the reminder list, so the summary comes first.
  const lead = shown[0]?.[0] === "executive" ? shown[0] : null;
  const rest = lead ? shown.slice(1) : shown;
  const cell = ([id, node]: (typeof shown)[number]) => (
    <div key={id} id={id} className="ov-widget" data-widget={id} data-span={WIDGETS[id].span}>{node}</div>
  );

  return (
    <div className="overview" data-overview="">
      <div className="overview-toolbar">
        <p className="overview-meta">
          {frameworks.length > 0 && <a className="inline-flex items-center gap-1" href={crosswalk}><CheckCircle2 size={14} aria-hidden="true" />
            {props.loadedFrameworks
              ? props.loadedFrameworks.filter(f => f.mappedRequirements > 0).length + " of " + frameworks.length + " loaded frameworks mapped"
              : "Baseline preview for " + frameworks.length + " frameworks"}</a>}
          {hiddenCount > 0 && <button type="button" className="overview-hidden" title="Open Customize to restore hidden widgets"
            onClick={() => setCustomizing(true)}>{hiddenCount} hidden {hiddenCount === 1 ? "widget" : "widgets"}</button>}
        </p>
        <div className="overview-actions">
          {props.onboarding && <button type="button" className="ov-button" onClick={props.onboarding.show} data-show-onboarding="">
            <Sparkles size={15} aria-hidden="true" />{props.onboarding.label}
          </button>}
          {!sample && <a className="ov-button" href="/api/executive-summary" target="_blank" rel="noreferrer">Printable report</a>}
          {(sample || program) && <ExecutiveSummary build={buildSummary} />}
          <button type="button" className="ov-button" onClick={() => setCustomizing(true)} data-customize-overview="">
            <LayoutGrid size={15} aria-hidden="true" />Customize
          </button>
        </div>
      </div>
      {lead && <div className="overview-grid" data-overview-lead="">{cell(lead)}</div>}
      {!sample && staff && (!program || program.items.length > 0 || (admin && (emailEnabled || program.digestEnabled))) && <Surface className="grid gap-3">
        <h2>Due and overdue reminders</h2>
        {admin && program && <EmailBatch/>}
        {admin && program?.digestEnabled && <div className="flex flex-wrap items-center gap-2 text-sm">
          <button type="button" className="ov-button" disabled={!program.digestEnabled || sending} onClick={sendDigest}>
            {sending ? "Sending..." : "Send reminder digest"}
          </button>
          <span role="status">{delivery || "Sends counts, titles, dates and due status to the configured webhook."}</span>
        </div>}
        {!program ? <p role="status">{program === null ? "Could not load reminders. Reload to retry." : "Loading reminders..."}</p> :
          !program.items.length ? <p>No outstanding dates through the next 14 days.</p> :
          <ul className="max-h-72 divide-y overflow-auto">
            {program.items.map(i => <li key={i.kind+":"+i.id} className="flex flex-wrap items-baseline gap-3 py-2 text-sm">
              <span className={i.state === "overdue" ? "font-semibold text-destructive" : "text-muted-foreground"}>{i.dueDate} - {i.dueDate === today ? "Due today" : i.state === "overdue" ? "Overdue" : "Upcoming"}</span>
              <a className="min-w-0 basis-full break-words font-medium underline sm:flex-1" href={i.href}>{i.title}</a>
              <span>{i.kind === "control-tests" ? "Assigned test" : i.kind} - {i.owner || "Unassigned"}</span>
            </li>)}
          </ul>}
      </Surface>}
      {shown.length ? (
        rest.length > 0 && <div className="overview-grid">{rest.map(cell)}</div>
      ) : (
        <Surface variant="dropzone" className="grid justify-items-start gap-3" data-overview-empty="">
          <h2 className="!m-0">Every widget is hidden</h2>
          <p className="!m-0 text-sm text-muted-foreground">Show the widgets you need, or reset the layout to the default.</p>
          <button type="button" onClick={() => setCustomizing(true)}>Customize Overview</button>
        </Surface>
      )}
      <WidgetCustomizer open={customizing} onClose={() => setCustomizing(false)} layout={layout} onChange={update}
        onReset={reset} status={status}
        unavailable={{
          ...(steps.length ? {} : { setup: admin ? "Hidden while every setup step is done." : "Shown to administrators only." }),
          ...(lists.controls ? {} : { "fix-first": "Needs read access to controls." }),
        }} />
    </div>
  );
}

export default Overview;
