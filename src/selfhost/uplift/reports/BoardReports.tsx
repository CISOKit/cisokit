/**
 * Board reports: sealed period snapshots, movement between them, decision cards with
 * recorded board outcomes, and print, presentation and Markdown exports.
 *
 * Staff can browse and preview. Only administrators see the seal and outcome
 * controls, and the server enforces both independently.
 */
import { useCallback, useEffect, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Download, FileText, Lock, Minus, Presentation, Printer, ShieldCheck, ShieldAlert } from "lucide-react";
import Surface from "@/components/primitives/Surface";
import { StatusChip } from "../../components/StatusChip";
import { DrillLink } from "../risk-register/Drill";
import { OUTCOMES } from "../../../../selfhost/uplift/reports/periods.mjs";
import {
  ReportError, exportUrl, listSnapshots, loadDraft, metricLabel, moveText, openSnapshot, recordOutcome, sealBody, sealSnapshot,
  type CustomDecision, type Decision, type Draft, type IndexItem, type Movement, type Opened, type Outcome, type SnapshotPage,
} from "./client";

const BUTTON = "!inline-flex !w-auto items-center gap-1.5 !rounded-md !border !px-3 !py-1.5 !text-sm !font-semibold disabled:opacity-60";
const PRIMARY = BUTTON + " !border-primary !bg-primary !text-primary-foreground";
const SECONDARY = BUTTON + " !border-border !bg-card !text-foreground hover:!border-border-strong";
const blankCustom = (): CustomDecision => ({ title: "", ask: "", context: "", options: "", recommendation: "", owner: "", dueDate: "" });
const SNAPSHOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hashId = () => { const id = typeof location === "undefined" ? "" : decodeURIComponent(location.hash.slice(1)); return SNAPSHOT_ID.test(id) ? id : ""; };
const message = (error: unknown) => (error instanceof ReportError ? error.message : "The request failed. Try again.");

function openExport(url: string, print: boolean) {
  const view = window.open(url, "_blank");
  // Pop-ups blocked: save the file instead so the export still works.
  if (!view) return void download(url + "&download=1");
  if (print) view.addEventListener?.("load", () => view.print());
}
function download(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function MovementTable({ movement, caption }: { movement: Movement; caption: string }) {
  const has = !!movement.previous;
  return <div className="overflow-x-auto">
    <table className="w-full text-sm" data-board-movement={movement.metrics.length}>
      <caption className="text-left text-xs text-muted-foreground">{caption}</caption>
      <thead><tr><th scope="col">Measure</th>{has && <th scope="col">{movement.previous!.label}</th>}<th scope="col">This period</th><th scope="col">Change</th></tr></thead>
      <tbody>{movement.metrics.map(row => <tr key={row.key} data-direction={row.direction}>
        <th scope="row" className="font-medium">{row.label}</th>
        {has && <td className="tabular-nums">{metricLabel(row.key, row.from)}</td>}
        <td className="tabular-nums font-semibold">{metricLabel(row.key, row.to)}</td>
        <td className={row.direction === "better" ? "text-success" : row.direction === "worse" ? "text-danger" : "text-muted-foreground"}>
          <span className="inline-flex items-center gap-1">
            {row.direction === "better" ? (row.delta ?? 0) > 0 ? <ArrowUpRight size={14} aria-hidden="true"/> : <ArrowDownRight size={14} aria-hidden="true"/>
              : row.direction === "worse" ? (row.delta ?? 0) > 0 ? <ArrowUpRight size={14} aria-hidden="true"/> : <ArrowDownRight size={14} aria-hidden="true"/>
              : <Minus size={14} aria-hidden="true"/>}
            {moveText(row, has)}
          </span>
        </td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function RiskMovement({ movement }: { movement: Movement }) {
  if (!movement.risks) return <p className="!m-0 text-sm text-muted-foreground">Risk movement appears once an earlier snapshot of the same period type exists.</p>;
  const groups: [string, typeof movement.risks.added][] = [["New", movement.risks.added], ["Escalated", movement.risks.escalated],
    ["Improved", movement.risks.improved], ["Closed or removed", movement.risks.resolved]];
  return <dl className="!m-0 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
    {groups.map(([label, rows]) => <div key={label} className="drill-card !p-2">
      <dt className="text-xs font-semibold">{rows.length ? <a href={"/risks?ids=" + encodeURIComponent(rows.map(r => r.id).join(","))}
        title={"Show these " + rows.length + " risks in the register"} aria-label={"Show " + label.toLowerCase() + " risks (" + rows.length + ") in the register"}>{label} ({rows.length})</a>
        : <>{label} ({rows.length})</>}</dt>
      <dd className="!m-0 text-sm"><ul className="!m-0 list-none !p-0">
        {rows.slice(0, 5).map(r => <li key={r.id}><a href={"/risks#" + encodeURIComponent(r.id)}>{r.title}</a>
          <span className="text-xs text-muted-foreground"> {r.from ? r.from + " to " : ""}{r.band || "Unrated"}</span></li>)}
        {rows.length > 5 && <li className="text-xs text-muted-foreground">{rows.length - 5} more in the report</li>}
        {!rows.length && <li className="text-xs text-muted-foreground">None</li>}
      </ul></dd>
    </div>)}
  </dl>;
}

function DecisionCard({ decision, outcome, record }: { decision: Decision; outcome?: Outcome; record?: (outcome: string, note: string) => Promise<void> }) {
  const [choice, setChoice] = useState(outcome?.outcome || "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <li className={"grid gap-2 rounded-lg border border-l-4 bg-card p-3 " + (decision.severity === "high" ? "border-l-danger" : "border-l-primary")} data-board-decision={decision.id}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h4 className="!m-0 !text-sm !font-semibold">{decision.href ? <a href={decision.href}>{decision.title}</a> : decision.title}</h4>
      <StatusChip label={decision.severity === "high" ? "High urgency" : "Decision requested"} tone={decision.severity === "high" ? "danger" : "info"}/>
    </div>
    <p className="!m-0 text-sm"><strong>Ask.</strong> {decision.ask}</p>
    {decision.context && <p className="!m-0 text-xs text-muted-foreground">{decision.context}</p>}
    {decision.options.length > 0 && <ul className="!m-0 flex list-none flex-wrap gap-1.5 !p-0" aria-label="Options">
      {decision.options.map(o => <li key={o} className={"rounded-full border px-2 py-0.5 text-xs " + (o === decision.recommendation ? "border-primary font-semibold" : "border-border")}>
        {o}{o === decision.recommendation ? " (recommended)" : ""}</li>)}
    </ul>}
    <p className="!m-0 text-xs text-muted-foreground">Owner: {decision.owner || "Not assigned"}{decision.dueDate ? " | Decide by " + decision.dueDate : ""}</p>
    {outcome && <p className="!m-0 text-sm" data-board-outcome={outcome.outcome}>Board outcome: <strong>{outcome.outcome}</strong>{outcome.note ? ". " + outcome.note : ""}
      <span className="text-xs text-muted-foreground"> Recorded {outcome.at.slice(0, 10)} by {outcome.actor}{outcome.revisions ? ", " + outcome.revisions + " earlier entr" + (outcome.revisions === 1 ? "y" : "ies") : ""}</span></p>}
    {record && <form className="flex flex-wrap items-end gap-2" onSubmit={e => {
      e.preventDefault();
      setBusy(true);
      setError("");
      record(choice, note).then(() => setNote(""), err => setError(message(err))).finally(() => setBusy(false));
    }}>
      <label className="grid gap-0.5 text-xs">Outcome
        <select value={choice} onChange={e => setChoice(e.target.value)} required className="!w-auto !py-1 text-sm">
          <option value="">Choose</option>{OUTCOMES.map(o => <option key={o}>{o}</option>)}
        </select>
      </label>
      <label className="grid min-w-[12rem] flex-1 gap-0.5 text-xs">Note (optional)
        <input value={note} maxLength={1000} onChange={e => setNote(e.target.value)} className="!py-1 text-sm"/>
      </label>
      <button type="submit" className={SECONDARY} disabled={busy || !choice}>{outcome ? "Update outcome" : "Record outcome"}</button>
      {error && <p role="alert" className="!m-0 w-full text-xs text-danger">{error}</p>}
    </form>}
  </li>;
}

/** Where each headline figure leads. Sealed values are history, so the link opens today's records. */
export const HEADLINE_LINKS: Record<string, { label: string; href: string; hint: string }> = {
  readiness: { label: "Requirement readiness", href: "/control-crosswalk", hint: "Open the crosswalk" },
  operations: { label: "Controls operating", href: "/controls", hint: "Open controls" },
  severeRisks: { label: "High and critical risks", href: "/risks?kpi=high-or-critical", hint: "Open these risks" },
  overdueActions: { label: "Overdue actions", href: "/actions?f.Work=Open&due=overdue", hint: "Open overdue actions" },
};

function Headline({ metrics, sealed }: { metrics: Record<string, number | null>; sealed?: boolean }) {
  return <dl className="!m-0 grid grid-cols-2 gap-2 md:grid-cols-4" data-board-headline="">
    {Object.entries(HEADLINE_LINKS).map(([key, link]) => <div key={key} className="grid">
      <dt className="sr-only">{link.label}</dt>
      <dd className="!m-0 grid">
        <DrillLink href={link.href} label={link.label} value={metricLabel(key, metrics[key])} testid={"board-" + key}
          hint={link.hint + (sealed ? " (current records)" : "")}
          title={sealed ? "Sealed value. The link opens the current records." : "Open the records behind this figure."}
          empty={metrics[key] === null}/>
      </dd>
    </div>)}
  </dl>;
}

function DraftPanel({ period, label, canSeal, onSealed }: { period: string; label: string; canSeal: boolean; onSealed: (id: string) => void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [include, setInclude] = useState<Set<string>>(new Set());
  const [recommendations, setRecommendations] = useState<Record<string, string>>({});
  const [custom, setCustom] = useState<CustomDecision[]>([]);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setDraft(null);
    setError("");
    loadDraft(period).then(d => {
      if (!active) return;
      setDraft(d);
      setInclude(new Set(d.candidates.slice(0, 8).map(c => c.id)));
      setRecommendations(Object.fromEntries(d.candidates.map(c => [c.id, c.recommendation])));
    }, err => active && setError(message(err)));
    return () => { active = false; };
  }, [period]);
  if (error) return <p role="alert" className="!m-0 text-sm text-danger">{error}</p>;
  if (!draft) return <p role="status" className="!m-0 text-sm text-muted-foreground">Preparing the {label} draft from current records...</p>;
  const total = include.size + custom.filter(c => c.title.trim() || c.ask.trim()).length;
  const seal = () => {
    setBusy(true);
    setError("");
    sealSnapshot(sealBody(period, summary, draft.candidates, include, recommendations, custom))
      .then(r => onSealed(r.id), err => setError(message(err))).finally(() => setBusy(false));
  };
  return <div className="grid gap-4" data-board-draft={period}>
    <p className="!m-0 text-sm text-muted-foreground">Live preview as of {draft.content.asOf}. Nothing is saved until an administrator seals it.
      {draft.movement.previous ? " Compared with " + draft.movement.previous.label + "." : " No earlier snapshot of this period type yet."}</p>
    <Headline metrics={draft.content.metrics}/>
    <MovementTable movement={draft.movement} caption={"Draft movement for " + label}/>
    <section aria-labelledby="draft-decisions" className="grid gap-2">
      <h3 id="draft-decisions" className="!m-0 !text-base">Decisions to put to the board ({total} of 8)</h3>
      {!draft.candidates.length && <p className="!m-0 text-sm text-muted-foreground">No expiring acceptances, untreated severe risks, long overdue actions, open gaps or audit deadlines need a decision right now.</p>}
      <ul className="!m-0 grid list-none gap-2 !p-0">
        {draft.candidates.map(c => <li key={c.id} className="grid gap-1 rounded-md border border-border p-2">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="!w-auto" disabled={!canSeal} checked={include.has(c.id)}
              onChange={e => setInclude(prev => { const next = new Set(prev); if (e.target.checked) next.add(c.id); else next.delete(c.id); return next; })}/>
            <span><strong>{c.title}</strong><span className="block text-xs text-muted-foreground">{c.context}</span></span>
          </label>
          {canSeal && c.options.length > 0 && include.has(c.id) && <label className="ml-6 grid w-fit gap-0.5 text-xs">Recommendation
            <select value={recommendations[c.id] || ""} onChange={e => setRecommendations(prev => ({ ...prev, [c.id]: e.target.value }))} className="!w-auto !py-1 text-sm">
              <option value="">No recommendation</option>{c.options.map(o => <option key={o}>{o}</option>)}
            </select>
          </label>}
        </li>)}
      </ul>
      {canSeal && <>
        {custom.map((row, i) => <fieldset key={i} className="grid gap-2 rounded-md border border-border p-2 md:grid-cols-2">
          <legend className="text-xs font-semibold">Custom decision {i + 1}</legend>
          {(["title", "ask", "context", "options", "recommendation", "owner"] as const).map(field => <label key={field} className="grid gap-0.5 text-xs">
            {({ title: "Title", ask: "What the board is asked to decide", context: "Context", options: "Options, comma separated", recommendation: "Recommended option", owner: "Owner" })[field]}
            <input value={row[field]} onChange={e => setCustom(prev => prev.map((r, j) => j === i ? { ...r, [field]: e.target.value } : r))} className="!py-1 text-sm"/>
          </label>)}
          <label className="grid gap-0.5 text-xs">Decide by
            <input type="date" value={row.dueDate} onChange={e => setCustom(prev => prev.map((r, j) => j === i ? { ...r, dueDate: e.target.value } : r))} className="!py-1 text-sm"/>
          </label>
          <button type="button" className={SECONDARY + " self-end"} onClick={() => setCustom(prev => prev.filter((_, j) => j !== i))}>Remove</button>
        </fieldset>)}
        {custom.length < 4 && <button type="button" className={SECONDARY + " w-fit"} onClick={() => setCustom(prev => [...prev, blankCustom()])}>Add a custom decision</button>}
      </>}
    </section>
    {canSeal ? <>
      <label className="grid gap-1 text-sm font-semibold">Summary for the board
        <textarea rows={4} maxLength={2000} value={summary} onChange={e => setSummary(e.target.value)} className="font-normal"
          placeholder="What changed this period, what is on track and what needs attention."/>
      </label>
      {draft.sealed ? <p className="!m-0 text-sm">This period is already sealed. Open it from the history below.</p> :
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={PRIMARY} disabled={busy || total > 8} onClick={seal} data-board-seal={period}>
            <Lock size={15} aria-hidden="true"/>Seal {label}
          </button>
          <span className="text-xs text-muted-foreground">Sealing records today's values permanently. A sealed snapshot cannot be edited or replaced.</span>
        </div>}
      {total > 8 && <p role="alert" className="!m-0 text-xs text-danger">Choose at most 8 decisions.</p>}
      {error && <p role="alert" className="!m-0 text-sm text-danger">{error}</p>}
    </> : <p className="!m-0 text-xs text-muted-foreground">An administrator seals the snapshot and chooses the decisions.</p>}
  </div>;
}

function SnapshotView({ id, onLoaded }: { id: string; onLoaded?: (label: string) => void }) {
  const [state, setState] = useState<Opened | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => openSnapshot(id).then(s => { setState(s); onLoaded?.(s.summary.period.label); }, err => setError(message(err))), [id, onLoaded]);
  useEffect(() => { setState(null); setError(""); void load(); }, [load]);
  if (error) return <p role="alert" className="!m-0 text-sm text-danger">{error}</p>;
  if (!state) return <p role="status" className="!m-0 text-sm text-muted-foreground">Opening the sealed snapshot...</p>;
  const { content, movement } = state;
  const verified = state.integrity === "verified";
  return <div className="grid gap-4" data-board-snapshot={state.summary.period.key} data-integrity={state.integrity}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="grid gap-1">
        <h3 className="!m-0 !text-lg">{content.period.label} board snapshot</h3>
        <p className="!m-0 text-xs text-muted-foreground">{content.period.start} to {content.period.end}. Sealed {state.summary.capturedAt.slice(0, 10)} by {state.summary.capturedBy || "an administrator"}.</p>
        <p className="!m-0 inline-flex items-center gap-1 text-xs">
          {verified ? <ShieldCheck size={14} aria-hidden="true" className="text-success"/> : <ShieldAlert size={14} aria-hidden="true" className="text-danger"/>}
          {verified ? "Integrity verified" : "Integrity check failed. Do not rely on this snapshot."}
          <code className="ml-1 break-all text-[11px] text-muted-foreground" title="SHA-256 content digest">{state.summary.digest.slice(0, 16)}</code>
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={PRIMARY} data-board-export="print" onClick={() => openExport(exportUrl(id, "report"), true)}><Printer size={15} aria-hidden="true"/>Print report</button>
        <button type="button" className={SECONDARY} data-board-export="slides" onClick={() => openExport(exportUrl(id, "slides"), false)}><Presentation size={15} aria-hidden="true"/>Presentation</button>
        <button type="button" className={SECONDARY} data-board-export="html" onClick={() => download(exportUrl(id, "report", true))}><FileText size={15} aria-hidden="true"/>Report file</button>
        <button type="button" className={SECONDARY} data-board-export="markdown" onClick={() => download(exportUrl(id, "markdown"))}><Download size={15} aria-hidden="true"/>Markdown</button>
        <button type="button" className={SECONDARY} data-board-export="json" onClick={() => download(exportUrl(id, "json"))}><Download size={15} aria-hidden="true"/>JSON</button>
      </div>
    </div>
    {content.summary && <p className="!m-0 whitespace-pre-wrap text-sm">{content.summary}</p>}
    <Headline metrics={content.metrics} sealed/>
    <section aria-labelledby="snapshot-decisions" className="grid gap-2">
      <h3 id="snapshot-decisions" className="!m-0 !text-base">Decisions ({content.decisions.length})</h3>
      {!content.decisions.length && <p className="!m-0 text-sm text-muted-foreground">No decisions were requested this period.</p>}
      <ul className="!m-0 grid list-none gap-2 !p-0 lg:grid-cols-2">
        {content.decisions.map(d => <DecisionCard key={d.id} decision={d} outcome={state.outcomes[d.id]}
          record={state.canRecord && verified ? async (outcome, note) => { await recordOutcome(id, d.id, outcome, note); await load(); } : undefined}/>)}
      </ul>
      {movement.decisions && movement.decisions.cleared.length > 0 && <p className="!m-0 text-xs text-muted-foreground">
        No longer raised since {movement.previous?.label}: {movement.decisions.cleared.map(d => d.title).join("; ")}.</p>}
    </section>
    <section aria-labelledby="snapshot-movement" className="grid gap-2">
      <h3 id="snapshot-movement" className="!m-0 !text-base">Movement since {movement.previous?.label || "the first snapshot"}</h3>
      <MovementTable movement={movement} caption={"Sealed values for " + content.period.label}/>
      <RiskMovement movement={movement}/>
    </section>
    {content.frameworks.length > 0 && <section aria-labelledby="snapshot-frameworks" className="grid gap-2">
      <h3 id="snapshot-frameworks" className="!m-0 !text-base">Framework coverage at sealing</h3>
      <ul className="!m-0 grid list-none gap-1 !p-0 text-sm">{content.frameworks.map(f => <li key={f.id} className="flex justify-between gap-2">
        <a href={"/control-crosswalk?framework=" + encodeURIComponent(f.title) + "#baseline"} title={"Open current coverage for " + f.title}>{f.title}</a><span className="tabular-nums text-muted-foreground">{f.Covered} covered, {f.Partial} partial, {f.Gap} gaps</span></li>)}</ul>
    </section>}
  </div>;
}

function History({ page, more, loading, type, setType, open, selected }: {
  page: IndexItem[]; more: (() => void) | null; loading: boolean; type: string; setType: (t: string) => void; open: (id: string) => void; selected: string;
}) {
  return <div className="grid gap-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="!m-0 !text-base">Sealed snapshots</h3>
      <select aria-label="Period type" value={type} onChange={e => setType(e.target.value)} className="!w-auto !py-1 text-xs">
        <option value="">All periods</option><option value="quarter">Quarters</option><option value="month">Months</option>
      </select>
    </div>
    {!page.length && !loading && <p className="!m-0 text-sm text-muted-foreground">No snapshot has been sealed yet. Seal the current period to start the board history.</p>}
    {page.length > 0 && <div className="overflow-x-auto"><table className="w-full text-sm" data-board-history={page.length}>
      <thead><tr><th scope="col">Period</th><th scope="col">Sealed</th><th scope="col">Readiness</th><th scope="col">High and critical risks</th><th scope="col">Overdue actions</th><th scope="col">Decisions</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead>
      <tbody>{page.map(row => <tr key={row.id} aria-current={row.id === selected ? "true" : undefined} className={row.id === selected ? "bg-surface" : undefined}>
        <th scope="row">{row.period.label}</th><td>{row.capturedAt.slice(0, 10)}</td>
        <td className="tabular-nums">{metricLabel("readiness", row.headline.readiness)}</td>
        <td className="tabular-nums">{metricLabel("severeRisks", row.headline.severeRisks)}</td>
        <td className="tabular-nums">{metricLabel("overdueActions", row.headline.overdueActions)}</td>
        <td className="tabular-nums">{row.decisions}</td>
        <td><button type="button" className={SECONDARY} onClick={() => open(row.id)}>Open</button></td>
      </tr>)}</tbody>
    </table></div>}
    {more && <button type="button" className={SECONDARY + " w-fit"} disabled={loading} onClick={more}>Show older snapshots</button>}
    {loading && <p role="status" className="!m-0 text-xs text-muted-foreground">Loading snapshots...</p>}
  </div>;
}

/** Board reports page. */
export function BoardReports() {
  const [index, setIndex] = useState<SnapshotPage | null>(null);
  const [items, setItems] = useState<IndexItem[]>([]);
  const [type, setType] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [period, setPeriod] = useState("");
  const [preview, setPreview] = useState(false);
  const [selected, setSelected] = useState(hashId);
  const fetchPage = useCallback((cursor: string | null, kind: string) => {
    setLoading(true);
    return listSnapshots(cursor, kind).then(p => {
      setIndex(p);
      setItems(prev => cursor ? [...prev, ...p.items] : p.items);
      setPeriod(prev => prev || p.periods.find(x => !x.sealed)?.key || p.periods[0]?.key || "");
    }, err => setError(message(err))).finally(() => setLoading(false));
  }, []);
  useEffect(() => { void fetchPage(null, type); }, [fetchPage, type]);
  useEffect(() => {
    const onHash = () => setSelected(hashId());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const open = (id: string) => { history.replaceState(history.state, "", "#" + encodeURIComponent(id)); setSelected(id); };
  const periods = index?.periods ?? [];
  const chosen = periods.find(p => p.key === period);
  return <div className="grid min-w-0 gap-4" data-board-reports>
    <Surface as="section" aria-labelledby="board-prepare" className="grid min-w-0 gap-3">
      <div className="grid gap-1">
        <h2 id="board-prepare" className="!m-0">Prepare a board snapshot</h2>
        <p className="!m-0 text-sm text-muted-foreground">A snapshot seals this period's readiness, risk, remediation and audit position with the decisions you need from leadership.
          Sealed snapshots never change, so each report shows exactly what the board saw and how the program moved since the last one.</p>
      </div>
      {error && <p role="alert" className="!m-0 text-sm text-danger">{error}</p>}
      {periods.length > 0 && <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-0.5 text-xs">Period
          <select value={period} onChange={e => { setPeriod(e.target.value); setPreview(false); }} className="!w-auto !py-1 text-sm">
            {periods.map(p => <option key={p.key} value={p.key}>{p.label}{p.sealed ? " (sealed)" : ""}</option>)}
          </select>
        </label>
        {chosen?.sealed
          ? <button type="button" className={SECONDARY} onClick={() => open(chosen.id)}>Open sealed snapshot</button>
          : <button type="button" className={PRIMARY} onClick={() => setPreview(true)} disabled={!period || preview}>Preview draft</button>}
      </div>}
      {preview && period && chosen && !chosen.sealed && <DraftPanel key={period} period={period} label={chosen.label} canSeal={!!index?.canSeal}
        onSealed={id => { setPreview(false); open(id); void fetchPage(null, type); }}/>}
    </Surface>
    {selected && <Surface as="section" aria-label="Sealed snapshot" className="grid min-w-0 gap-3"><SnapshotView key={selected} id={selected}/></Surface>}
    <Surface as="section" aria-label="Snapshot history" className="grid min-w-0 gap-3">
      <History page={items} loading={loading} type={type} setType={t => { setItems([]); setType(t); }} open={open} selected={selected}
        more={index?.nextCursor ? () => void fetchPage(index.nextCursor, type) : null}/>
      <p className="!m-0 text-xs text-muted-foreground">Readiness and coverage are workflow measures, not an audit opinion. The risk rating scale is illustrative.</p>
    </Surface>
  </div>;
}

export default BoardReports;
