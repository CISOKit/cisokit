/**
 * Executive dashboard for the Overview. One screen answers: how ready are we, does
 * the program work today, where is exposure, when is the next audit, what changed
 * and which three things to do now. Every number opens the records behind it.
 */
import { useState } from "react";
import { ArrowRight, CalendarClock, RefreshCw, User } from "lucide-react";
import type { ExecutiveOverview, Priority, RecordRef } from "../../../../selfhost/uplift/executive-overview/metrics.mjs";
import { DrillDrawer, Gauge, KpiTile, Legend, OpenPage, Panel, StackedBar, ViewToggle, plural, type Drill, type Tone } from "./parts";
import { RiskMatrix, reviewDrill, severeDrill } from "./RiskMatrix";
import { TrendPanel } from "./TrendPanel";
import { formatDate, recordHref, relativeDays, useExecutiveOverview, type LoadState } from "./data";
import "./executive.css";

export type LinkFor = (key: string, params?: Record<string, string>, hash?: string) => string;

export interface ExecutiveDashboardProps {
  sample: boolean;
  admin: boolean;
  /** Route for a page key, sample aware. */
  href: (key: string) => string;
  /** Filtered list links, the same ones the rest of the Overview uses. */
  link: LinkFor;
}

const tone = (value: number | null, good = 80, middle = 50): Tone =>
  value === null ? "neutral" : value >= good ? "success" : value >= middle ? "warning" : "danger";

export function ExecutiveDashboard(props: ExecutiveDashboardProps) {
  const state = useExecutiveOverview(true, props.sample);
  return <ExecutiveDashboardView {...props} state={state} />;
}

/** Stateless view, so tests can render every loading, error, empty and populated state. */
export function ExecutiveDashboardView({ state, sample, admin, href, link }: ExecutiveDashboardProps & { state: LoadState }) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const [readinessTable, setReadinessTable] = useState(false);
  if (state.status === "loading") {
    return (
      <section className="exo" aria-labelledby="exo-title" aria-busy="true" data-exo="loading">
        <h2 id="exo-title" className="exo-title">Executive dashboard</h2>
        <p role="status" className="sr-only">Loading the executive dashboard</p>
        <div className="exo-row exo-row-3">{[0, 1, 2].map((i) => <div key={i} className="exo-panel exo-skeleton" />)}</div>
        <div className="exo-panel exo-skeleton exo-skeleton-short" />
      </section>
    );
  }
  if (state.status === "error") {
    return (
      <section className="exo" aria-labelledby="exo-title" data-exo="error">
        <h2 id="exo-title" className="exo-title">Executive dashboard</h2>
        <div className="exo-panel exo-error" role="alert">
          <p>The dashboard could not load. Nothing was changed. The other Overview widgets below still work.</p>
          <button type="button" className="exo-retry" onClick={state.retry}><RefreshCw size={14} aria-hidden="true" />Try again</button>
        </div>
      </section>
    );
  }
  const d: ExecutiveOverview = state.data;
  const hrefFor = (r: RecordRef) => recordHref(r, href, { admin, sample });
  const ops = d.operations, ready = d.readiness, ev = d.evidence, checks = d.checks;

  const readinessDrill = (framework?: string) => setDrill({
    title: framework ? "Readiness: " + (ready.frameworks.find((f) => f.id === framework)?.title ?? framework) : "Readiness",
    description: "Requirements with a ready linked control: mapped, passing its test and backed by current evidence.",
    groups: (["Gap", "Partial", "Covered"] as const).map((s) => ({
      label: s === "Gap" ? "Gaps" : s === "Partial" ? "Partial" : "Covered",
      bucket: framework ? (() => {
        // Counts come from the framework bar, so they stay exact when the shared record list is capped.
        const recs = ready.segments[s].records.filter((r) => r.framework === framework);
        const count = ready.frameworks.find((f) => f.id === framework)?.[s] ?? recs.length;
        return { count, records: recs, truncated: recs.length < count };
      })() : ready.segments[s],
    })),
    list: { label: "Open Crosswalk", href: link("control-crosswalk", framework && framework !== "baseline" ? { framework } : {}) },
  });
  const operationsDrill = () => setDrill({
    title: "Operational health",
    description: "A control is healthy when its latest test passed and is dated inside its cadence.",
    groups: [
      { label: "Failed or in error", bucket: ops.segments.failed },
      { label: "Passed, retest due", bucket: ops.segments.retest },
      { label: "Passed with no test date", bucket: ops.segments.undated },
      { label: "Not tested", bucket: ops.segments.untested },
      { label: "Healthy", bucket: ops.segments.current },
    ],
    list: { label: "Open Controls", href: link("controls") },
  });
  const checksDrill = (name?: keyof typeof checks.segments) => setDrill({
    title: "Automated checks",
    description: checks.ranAt ? "Latest run " + new Date(checks.ranAt).toLocaleString() + "." : "No run recorded yet.",
    groups: (name ? [name] : (["Failed", "Error", "Not run", "Passed"] as const)).map((k) => ({ label: k === "Not run" ? "Not run or not configured" : k, bucket: checks.segments[k] })),
    list: admin && !sample ? { label: "Open System checks", href: "/system" } : undefined,
  });
  const evidenceDrill = (name?: keyof typeof ev.segments) => setDrill({
    title: "Evidence freshness",
    description: "Active evidence files by review cadence. Missing means no file or written attestation is attached.",
    groups: (name ? [name] : (["Stale", "Missing", "Due soon", "Fresh"] as const)).map((k) => ({ label: k, bucket: ev.segments[k] })),
    list: { label: "Open Evidence Vault", href: name ? link("evidence-vault", { freshness: name }) : href("evidence-vault") },
  });
  const coverageDrill = () => setDrill({
    title: "Controls with evidence",
    groups: [{ label: "No attached evidence", bucket: ev.coverage.missing }, { label: "Evidence attached", bucket: ev.coverage.covered }],
    list: { label: "Open Evidence Mapping", href: href("evidence-mapping") },
  });
  const toRef = (p: Priority): RecordRef => ({ kind: p.kind, id: p.recordId, title: p.title, owner: p.owner, detail: p.impact, date: p.deadline });
  const audit = d.audit;
  const auditHref = (id?: string) => (id ? link("audits", {}, id) : href("audits"));
  const exposure = d.exposure;
  const severeTone: Tone = exposure.value === null ? "neutral" : exposure.value === 0 ? "success" : exposure.value <= 20 ? "warning" : "danger";
  const openSevere = () => setDrill(severeDrill(exposure, href("risks")));
  const openReview = () => setDrill(reviewDrill(exposure, link("risks", { review: "due" })));
  const queueDrill = () => setDrill({ title: "All prioritized work", description: "Ranked by business impact, audit proximity and deadline.", groups: [{ label: "Queue", bucket: { ...d.priorities.queue, records: d.priorities.queue.records.map(toRef) } }] });
  const failed = ops.segments.failed;
  const overdue = d.actions.overdue;

  return (
    <section className="exo" aria-labelledby="exo-title" data-exo="ready">
      <div className="exo-head">
        <h2 id="exo-title" className="exo-title">Executive dashboard</h2>
        <p className="exo-meta">
          {sample ? "Synthetic sample records. " : ""}Computed {new Date(d.generatedAt).toLocaleString()}{state.refreshing ? ". Refreshing" : ""}.
        </p>
      </div>

      {/* Posture summary: health rings, risk exposure and four headline numbers, sized to sit above the fold. */}
      <div className="exo-summary" data-exo-summary="">
        <Panel id="exo-health" title="Program health">
          <div className="exo-gauges" data-count="2">
            <Gauge size="sm" label="Readiness" value={ready.value} tone={tone(ready.value)} onOpen={() => readinessDrill()}
              caption={ready.segments.Covered.count + " of " + plural(ready.total, "requirement") + " covered"}
              empty="No requirements mapped yet" />
            <Gauge size="sm" label="Operational health" value={ops.value} tone={tone(ops.value)} onOpen={operationsDrill}
              caption={ops.segments.current.count + " of " + plural(ops.total, "control") + " passing on schedule"}
              empty="No controls yet" />
          </div>
          <div className="exo-checks" data-checks-all-clear={checks.allClear ? "" : undefined}>
            <span className="exo-checks-title">Automated checks</span>
            {checks.state === "no-data" ? (
              <button type="button" className="exo-link exo-link-muted" onClick={() => checksDrill()}>No run recorded yet</button>
            ) : (
              <ul className="exo-inline">
                {(["Passed", "Failed", "Error", "Not run"] as const).map((k) => (
                  <li key={k}><button type="button" className="exo-link" data-tone={k === "Passed" ? "success" : k === "Not run" ? "neutral" : "danger"} onClick={() => checksDrill(k)}>
                    <strong className="tabular-nums">{checks.counts[k]}</strong> {k === "Error" ? "errors" : k.toLowerCase()}
                  </button></li>
                ))}
              </ul>
            )}
          </div>
        </Panel>

        <Panel id="exo-exposure" title="Risk exposure" actions={<OpenPage href={href("risks")} label="Risk register" />}>
          <div className="exo-exposure">
            <Gauge size="sm" label="Severe residual risk" value={exposure.value} inverse onOpen={openSevere} tone={severeTone}
              caption={exposure.severe.count + " of " + plural(exposure.assessed, "assessed risk") + " high or critical"}
              empty={exposure.total ? "No residual assessments yet" : "No risks recorded"} />
            {exposure.state === "no-data" ? (
              <div className="exo-exposure-empty">
                <p className="exo-empty">No risks recorded yet.</p>
                <a className="exo-cta" href={href("risks")}>Add a risk</a>
              </div>
            ) : (
              <ul className="exo-stat-list">
                <li><button type="button" className="exo-stat" data-tone={exposure.severe.count ? "danger" : "success"} onClick={openSevere}>
                  <strong className="tabular-nums">{exposure.severe.count}</strong><span>high or critical after controls</span></button></li>
                <li><button type="button" className="exo-stat" data-tone={exposure.review.due ? "warning" : "success"} onClick={openReview} data-risk-review={exposure.review.due}>
                  <strong className="tabular-nums">{exposure.review.due}</strong><span>to review</span></button></li>
                <li><button type="button" className="exo-stat" data-tone="neutral" onClick={() => setDrill({ title: "Risks not on the matrix", description: "No residual likelihood and impact recorded. They are not counted as low.", groups: [{ label: "Not assessed", bucket: exposure.residual.unplaced }], list: { label: "Open the risk register", href: href("risks") } })}>
                  <strong className="tabular-nums">{exposure.residual.unplaced.count}</strong><span>without a residual assessment</span></button></li>
              </ul>
            )}
          </div>
          <p className="exo-note">No combined score. Self-Hosted does not estimate breach likelihood.</p>
        </Panel>

        <div className="exo-kpis" role="group" aria-label="Headline numbers">
          {ops.state === "no-data" ? (
            <KpiTile id="failing" label="Failing controls" value="None yet" caption="No controls yet" href={href("controls")} action="Add controls" />
          ) : (
            <KpiTile id="failing" label="Failing controls" value={failed.count} tone={failed.count ? "danger" : "success"}
              caption={"of " + plural(ops.total, "control") + ", failed or in error"}
              onOpen={() => setDrill({ title: "Failing controls", description: "Controls whose latest test failed or ended in error.", groups: [{ label: "Failed or in error", bucket: failed }], list: { label: "Open failing controls", href: link("controls", { result: "Failed" }) } })} />
          )}
          {ev.coverage.state === "no-data" ? (
            <KpiTile id="coverage" label="Control coverage" value="None yet" caption="No controls yet" href={href("evidence-mapping")} action="Map evidence" />
          ) : (
            <KpiTile id="coverage" label="Control coverage" value={ev.coverage.value + "%"} tone={tone(ev.coverage.value)}
              caption={ev.coverage.covered.count + " of " + plural(ev.coverage.total, "control") + " with evidence"} onOpen={coverageDrill} />
          )}
          {d.actions.state === "unavailable" ? (
            <KpiTile id="priorities" label="Open priorities" value={d.priorities.total} tone={d.priorities.total ? "warning" : "success"}
              caption="ranked work items" onOpen={queueDrill} />
          ) : d.actions.open === 0 && overdue.count === 0 ? (
            <KpiTile id="overdue" label="Overdue actions" value="None open" caption="No open remediation actions" href={href("actions")} action="Open remediation" />
          ) : (
            <KpiTile id="overdue" label="Overdue actions" value={overdue.count} tone={overdue.count ? "danger" : "success"}
              caption={d.actions.open === null ? "past their due date" : "of " + plural(d.actions.open, "open action") + " past due"}
              onOpen={() => setDrill({ title: "Overdue remediation", description: "Open actions past their due date.", groups: [{ label: "Overdue", bucket: overdue }, { label: "Open with no due date", bucket: d.actions.undated }], list: { label: "Open overdue actions", href: link("actions", { due: "overdue" }) } })} />
          )}
          {exposure.state === "no-data" ? (
            <KpiTile id="review" label="Risks to review" value="None yet" caption="No risks recorded" href={href("risks")} action="Add a risk" />
          ) : (
            <KpiTile id="review" label="Risks to review" value={exposure.review.due} tone={exposure.review.due ? "warning" : "success"}
              caption="review date passed, missing or pending a decision" onOpen={openReview} />
          )}
        </div>
      </div>

      {/* Visual detail: where risk sits, how current the evidence is and the audit timeline. */}
      <div className="exo-row exo-row-3">
        <RiskMatrix exposure={exposure} onDrill={setDrill} registerHref={href("risks")} reviewHref={link("risks", { review: "due" })} />

        <Panel id="exo-evidence" title="Evidence freshness" actions={<OpenPage href={href("evidence-vault")} label="Evidence Vault" />}>
          {ev.state === "no-data" ? (
            <><p className="exo-empty">No evidence files yet. Upload a file or write an attestation for a control.</p>
              <a className="exo-cta" href={href("evidence-vault")}>Open Evidence Vault</a></>
          ) : (
            <>
              <p className="exo-big"><button type="button" className="exo-link" onClick={() => evidenceDrill()}>
                <strong className="tabular-nums">{ev.value}%</strong> fresh</button>
                <span className="exo-muted"> of {plural(ev.total, "active file")}</span></p>
              <StackedBar label="Evidence by freshness" onOpen={(n) => evidenceDrill(n as keyof typeof ev.segments)} segments={[
                { name: "Fresh", count: ev.segments.Fresh.count, tone: "success" },
                { name: "Due soon", count: ev.segments["Due soon"].count, tone: "warning" },
                { name: "Stale", count: ev.segments.Stale.count, tone: "danger" },
                { name: "Missing", count: ev.segments.Missing.count, tone: "neutral" },
              ]} />
              <Legend onOpen={(n) => evidenceDrill(n as keyof typeof ev.segments)} items={[
                { name: "Fresh", count: ev.segments.Fresh.count, tone: "success" },
                { name: "Due soon", count: ev.segments["Due soon"].count, tone: "warning" },
                { name: "Stale", count: ev.segments.Stale.count, tone: "danger" },
                { name: "Missing", count: ev.segments.Missing.count, tone: "neutral" },
              ]} />
            </>
          )}
        </Panel>

        <Panel id="exo-audit" title="Next audit" actions={<OpenPage href={href("audits")} label="Audits" />}>
          {audit.state !== "scheduled" ? (
            <>
              <p className="exo-empty">{audit.state === "undated" ? plural(audit.open, "open audit") + " without a due date or period end, so no countdown is shown." : "No open audit is scheduled."}</p>
              {audit.state === "undated" && <button type="button" className="exo-link" onClick={() => setDrill({ title: "Audits without dates", groups: [{ label: "Open audits", bucket: audit.undated }], list: { label: "Open Audits", href: href("audits") } })}>Show undated audits</button>}
              <a className="exo-cta" href={href("audits")}>{audit.state === "undated" ? "Add audit dates" : "Plan an audit"}</a>
            </>
          ) : (
            <>
              <a className="exo-countdown" href={auditHref(audit.next.id)} data-overdue={audit.next.overdue ? "" : undefined}>
                <CalendarClock size={18} aria-hidden="true" />
                <span className="exo-countdown-days tabular-nums">{audit.next.overdue ? Math.abs(audit.next.days) : audit.next.days}</span>
                <span>{audit.next.overdue ? (Math.abs(audit.next.days) === 1 ? "day overdue" : "days overdue") : audit.next.days === 1 ? "day left" : "days left"}</span>
                <span className="exo-countdown-title">{audit.next.title}, {formatDate(audit.next.date)}</span>
              </a>
              <ol className="exo-milestones" aria-label="Audit milestones">
                {audit.milestones.map((m) => (
                  <li key={m.label + m.date} data-state={m.state}>
                    <span className="exo-milestone-dot" aria-hidden="true" />
                    <span className="exo-milestone-label">{m.label}{m.count ? " (" + m.count + ")" : ""}</span>
                    <span className="exo-milestone-date">{formatDate(m.date)}, {relativeDays(m.days)}</span>
                  </li>
                ))}
              </ol>
              <ul className="exo-inline">
                <li><button type="button" className="exo-link" onClick={() => setDrill({ title: "Outstanding requests: " + audit.next.title, groups: [{ label: "Past due", bucket: audit.requests.late }, { label: "Returned", bucket: audit.requests.returned }, { label: "All outstanding", bucket: audit.requests.outstanding }], list: { label: "Open Audits", href: auditHref(audit.next.id) } })}>
                  <strong className="tabular-nums">{audit.requests.outstanding.count}</strong> outstanding</button></li>
                <li><button type="button" className="exo-link" data-tone={audit.requests.late.count ? "danger" : undefined} onClick={() => setDrill({ title: "Requests past due", groups: [{ label: "Past due", bucket: audit.requests.late }], list: { label: "Open Audits", href: auditHref(audit.next.id) } })}>
                  <strong className="tabular-nums">{audit.requests.late.count}</strong> past due</button></li>
                <li><button type="button" className="exo-link" onClick={() => setDrill({ title: "Accepted requests", groups: [{ label: "Accepted", bucket: audit.requests.accepted }], list: { label: "Open Audits", href: auditHref(audit.next.id) } })}>
                  <strong className="tabular-nums">{audit.requests.accepted.count}</strong> accepted</button></li>
              </ul>
              {audit.requests.total === 0 && <p className="exo-note">No evidence requests yet for this audit.</p>}
              {audit.later.length > 0 && <p className="exo-note">Then {audit.later.map((a) => a.title + " " + relativeDays(a.days)).join(", ")}.</p>}
            </>
          )}
        </Panel>
      </div>

      <Panel id="exo-priorities" title="Top three priorities" className="exo-priorities" actions={d.priorities.total > 3 ? (
        <button type="button" className="exo-link" onClick={queueDrill}>
          See all {d.priorities.total}
        </button>) : undefined}>
        {d.priorities.top.length === 0 ? (
          <p className="exo-empty">Nothing urgent. No failing controls, overdue work, severe risks or stale evidence right now.</p>
        ) : (
          <ol className="exo-priority-list">
            {d.priorities.top.map((p, i) => (
              <li key={p.id} className="exo-priority" data-deadline={p.deadlineState} data-priority={p.kind}>
                <span className="exo-rank" aria-hidden="true">{i + 1}</span>
                <div className="exo-priority-body">
                  <a className="exo-priority-title" href={hrefFor(toRef(p))}>{p.title}</a>
                  <p className="exo-priority-impact">{p.impact}</p>
                  <p className="exo-priority-meta">
                    <span><User size={13} aria-hidden="true" />{p.owner || "No owner assigned"}</span>
                    <span><CalendarClock size={13} aria-hidden="true" />{p.deadline ? (p.deadlineState === "overdue" ? "Overdue since " : "Due ") + formatDate(p.deadline) : "No deadline set"}</span>
                  </p>
                </div>
                <a className="exo-priority-action" href={hrefFor(toRef(p))} aria-label={p.action + ": " + p.title}>{p.action}<ArrowRight size={14} aria-hidden="true" /></a>
              </li>
            ))}
          </ol>
        )}
      </Panel>

      <div className="exo-row exo-row-2">
        <Panel id="exo-readiness" title="Framework readiness" actions={
          <div className="exo-actions">
            {ready.frameworks.length > 0 && <ViewToggle table={readinessTable} onChange={setReadinessTable} label="framework readiness" />}
            <OpenPage href={href("control-crosswalk")} label="Crosswalk" />
          </div>
        }>
          {ready.state === "no-data" ? (
            <><p className="exo-empty">No requirements mapped yet. Load a framework or link controls to requirements.</p>
              <a className="exo-cta" href={href("control-crosswalk")}>Open Crosswalk</a></>
          ) : readinessTable ? (
            <div className="exo-table-wrap">
              <table className="exo-table" data-readiness-table="">
                <caption className="sr-only">Requirements by framework</caption>
                <thead><tr><th scope="col">Framework</th><th scope="col">Ready</th><th scope="col">Covered</th><th scope="col">Partial</th><th scope="col">Gap</th></tr></thead>
                <tbody>{ready.frameworks.map((f) => (
                  <tr key={f.id}><th scope="row"><button type="button" className="exo-link" onClick={() => readinessDrill(f.id)}>{f.title}</button></th>
                    <td className="tabular-nums">{f.value === null ? "No data" : f.value + "%"}</td><td className="tabular-nums">{f.Covered}</td><td className="tabular-nums">{f.Partial}</td><td className="tabular-nums">{f.Gap}</td></tr>
                ))}</tbody>
              </table>
            </div>
          ) : (
            <ul className="exo-bars-h">
              {ready.frameworks.map((f) => (
                <li key={f.id}>
                  <button type="button" className="exo-bar-row" onClick={() => readinessDrill(f.id)}
                    aria-label={f.title + ": " + (f.value === null ? "no requirements" : f.value + " percent ready, " + f.Gap + " gaps, " + f.Partial + " partial") + ". Show requirements."}>
                    <span className="exo-bar-name">{f.title}</span>
                    <span className="exo-bar-value tabular-nums">{f.value === null ? "No data" : f.value + "%"}</span>
                    <span className="exo-progress" aria-hidden="true">
                      <span data-tone="success" style={{ width: (f.total ? (f.Covered / f.total) * 100 : 0) + "%" }} />
                      <span data-tone="warning" style={{ width: (f.total ? (f.Partial / f.total) * 100 : 0) + "%" }} />
                    </span>
                    <span className="exo-bar-detail">{f.Gap} gaps · {f.Partial} partial</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {ready.source === "baseline" && <p className="exo-note">Baseline requirement library. Load a framework for framework specific readiness.</p>}
        </Panel>

        <TrendPanel trend={d.trend} velocity={d.velocity} sample={sample} />
      </div>

      <DrillDrawer drill={drill} onClose={() => setDrill(null)} hrefFor={hrefFor} />
    </section>
  );
}

export default ExecutiveDashboard;
