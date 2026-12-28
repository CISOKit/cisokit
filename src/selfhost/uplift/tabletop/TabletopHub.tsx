/**
 * Tabletop exercises: scenario library, run history, the timed runner with
 * facilitator controls, and the after-action report with assigned follow up.
 *
 * The open run lives in the URL hash so a closed tab or a second device resumes
 * the same exercise. The server owns the clock and every permission; this view
 * hides controls a person cannot use and shows the server's message when refused.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Clock, Download, Pause, Play, Plus, ShieldAlert, ShieldCheck, Users } from "lucide-react";
import Surface from "@/components/primitives/Surface";
import { StatusChip } from "../../components/StatusChip";
import { FilterChip, FilterNotice, reveal } from "../risk-register/Drill";
import {
  TabletopError, answer, assign, clock, control, listRuns, listScenarios, openRun, parseParticipants, qualityLabel, reportUrl, startRun,
  type Detail, type Finding, type RunRow, type Scenario, type Step,
} from "./client";

const BUTTON = "!inline-flex !w-auto items-center gap-1.5 !rounded-md !border !px-3 !py-1.5 !text-sm !font-semibold disabled:opacity-60";
const PRIMARY = BUTTON + " !border-primary !bg-primary !text-primary-foreground";
const SECONDARY = BUTTON + " !border-border !bg-card !text-foreground hover:!border-border-strong";
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hashId = () => { const id = typeof location === "undefined" ? "" : decodeURIComponent(location.hash.slice(1)); return RUN_ID.test(id) ? id : ""; };
const message = (error: unknown) => (error instanceof TabletopError ? error.message : "The request failed. Try again.");
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString() : "";
const modeLabel = (mode: string) => mode === "facilitated" ? "Facilitated" : "Self guided";
const inTwoWeeks = () => new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

/** Follow up filters. They match the server counts in the tracking summary. */
export type TrackFilter = "" | "open" | "overdue" | "closed" | "verified";
export const TRACK_FILTERS: Record<Exclude<TrackFilter, "">, (row: { verification: string; overdue: boolean }) => boolean> = {
  open: r => r.verification === "Open",
  overdue: r => r.overdue,
  closed: r => r.verification !== "Open",
  verified: r => r.verification === "Verified",
};

function StartForm({ scenario, onStarted, onCancel }: { scenario: Scenario; onStarted: (d: Detail) => void; onCancel: () => void }) {
  const [mode, setMode] = useState<"self" | "facilitated">("facilitated");
  const [title, setTitle] = useState("");
  const [people, setPeople] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try { onStarted(await startRun({ scenario: scenario.key, mode, title, participants: mode === "facilitated" ? parseParticipants(people) : [] })); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  };
  return <form onSubmit={submit} className="mt-3 grid gap-2 rounded-md border border-border p-3" aria-label={"Start " + scenario.title}>
    <fieldset className="flex flex-wrap gap-3 text-sm">
      <legend className="text-xs font-semibold">Mode</legend>
      <label className="inline-flex items-center gap-1"><input type="radio" name="mode" checked={mode === "facilitated"} onChange={() => setMode("facilitated")} className="!w-auto"/> Facilitated, one person runs the room</label>
      <label className="inline-flex items-center gap-1"><input type="radio" name="mode" checked={mode === "self"} onChange={() => setMode("self")} className="!w-auto"/> Self guided</label>
    </fieldset>
    <label className="grid gap-0.5 text-xs">Exercise title (optional)
      <input value={title} maxLength={120} onChange={e => setTitle(e.target.value)} placeholder={scenario.title + " practice"} className="text-sm"/>
    </label>
    {mode === "facilitated" && <label className="grid gap-0.5 text-xs">Participants, one per line as name, role (up to 20)
      <textarea value={people} rows={3} onChange={e => setPeople(e.target.value)} placeholder={"Sam Rivera, Incident lead\nJo Park, Communications"} className="text-sm"/>
    </label>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <div className="flex gap-2">
      <button type="submit" className={PRIMARY} disabled={busy}><Play size={14} aria-hidden="true"/>{busy ? "Starting..." : "Start exercise"}</button>
      <button type="button" className={SECONDARY} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

function Library({ scenarios, canStart, onStarted }: { scenarios: Scenario[]; canStart: boolean; onStarted: (d: Detail) => void }) {
  const [picked, setPicked] = useState("");
  return <Surface>
    <h2>Scenario library</h2>
    <p className="text-sm text-muted-foreground">Each scenario is versioned. A run keeps the exact version it started with, so a later edit never changes a past result.</p>
    <ul className="!m-0 mt-3 grid list-none gap-3 !p-0 md:grid-cols-2" data-tabletop-scenarios={scenarios.length}>
      {scenarios.map(s => <li key={s.key} className="drill-card" data-scenario={s.key}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="!m-0 text-base font-semibold">{s.title}</h3>
          <StatusChip label={s.difficulty} tone="info"/>
        </div>
        <p className="text-sm">{s.summary}</p>
        <p className="text-xs text-muted-foreground">Version {s.version} · {s.steps} decisions · about {s.minutes} minutes · {Math.round(s.decisionSeconds / 60)} minutes of timed decisions</p>
        <p className="text-xs text-muted-foreground">{s.categories.join(", ")}</p>
        {canStart && picked !== s.key && <button type="button" className={SECONDARY} onClick={() => setPicked(s.key)}><Plus size={14} aria-hidden="true"/>Set up a run</button>}
        {canStart && picked === s.key && <StartForm scenario={s} onStarted={onStarted} onCancel={() => setPicked("")}/>}
      </li>)}
    </ul>
    {!canStart && <p className="mt-2 text-sm text-muted-foreground">Your role can review past exercises. An editor or administrator starts new ones.</p>}
  </Surface>;
}

function RunList({ runs, onOpen }: { runs: RunRow[]; onOpen: (id: string) => void }) {
  return <Surface>
    <h2>Exercises</h2>
    {!runs.length ? <p className="text-sm text-muted-foreground">No exercises yet. Start one from the library below.</p> :
      <div className="overflow-x-auto"><table className="w-full text-sm" data-tabletop-runs={runs.length}>
        <thead><tr><th scope="col">Exercise</th><th scope="col">Scenario</th><th scope="col">Mode</th><th scope="col">Status</th><th scope="col">Progress</th><th scope="col">Result</th><th scope="col">Follow up</th></tr></thead>
        <tbody>{runs.map(r => <tr key={r.id} data-run-status={r.status}>
          <th scope="row" className="font-medium"><a href={"#" + r.id} onClick={e => { e.preventDefault(); onOpen(r.id); }}>{r.title}</a>
            <div className="text-xs font-normal text-muted-foreground">{when(r.startedAt)} by {r.startedBy}</div></th>
          <td>{r.scenario} <span className="text-xs text-muted-foreground">v{r.version}</span></td>
          <td>{modeLabel(r.mode)}</td>
          <td><StatusChip label={r.status}/>{r.signedOff && <span className="block text-xs text-muted-foreground">Signed off</span>}</td>
          <td className="tabular-nums">{r.progress}</td>
          <td>{r.pct === null ? "" : r.pct + "%, " + r.grade}</td>
          <td className="tabular-nums">{r.openActions} open{r.overdueActions ? ", " + r.overdueActions + " overdue" : ""}</td>
        </tr>)}</tbody>
      </table></div>}
  </Surface>;
}

function Countdown({ step, running, onExpire }: { step: Step; running: boolean; onExpire: () => void }) {
  const deadline = useRef(Date.now() + (step.remainingMs ?? 0));
  const fired = useRef(false);
  const [left, setLeft] = useState(step.remainingMs ?? 0);
  useEffect(() => { deadline.current = Date.now() + (step.remainingMs ?? 0); fired.current = false; setLeft(step.remainingMs ?? 0); }, [step.remainingMs, step.index]);
  useEffect(() => {
    if (!running) return;
    const tick = () => {
      const remaining = deadline.current - Date.now();
      setLeft(remaining);
      if (remaining <= 0 && !fired.current) { fired.current = true; onExpire(); }
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [running, onExpire]);
  const urgent = left < 30000;
  return <div role="timer" aria-live="off" aria-label="Time left for this decision" data-remaining-ms={Math.round(left)}
    className={"inline-flex items-center gap-1 rounded-md border px-2 py-1 text-lg font-semibold tabular-nums " + (urgent ? "border-danger text-danger" : "border-border")}>
    <Clock size={16} aria-hidden="true"/>{clock(left)}{!running && <span className="text-sm font-normal"> paused</span>}
  </div>;
}

function OpenStep({ detail, step, onChange }: { detail: Detail; step: Step; onChange: (d: Detail) => void }) {
  const { run, canAct } = detail;
  const [choice, setChoice] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = run.status === "In progress";
  useEffect(() => { setChoice(""); setNotes(""); setError(""); }, [step.index]);
  const act = async (work: () => Promise<Detail>) => {
    setBusy(true); setError("");
    try { onChange(await work()); } catch (err) {
      setError(message(err));
      if (err instanceof TabletopError && err.code === "stale-step") onChange(await openRun(run.id));
    } finally { setBusy(false); }
  };
  const notesRef = useRef(notes); notesRef.current = notes;
  const expire = useCallback(() => {
    if (canAct) void act(() => answer(run.id, step.index, null, notesRef.current, true));
  }, [canAct, run.id, step.index]);
  return <Surface>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="!m-0">Decision {step.index + 1} of {run.steps.length}: {step.title}</h2>
      <Countdown step={step} running={running} onExpire={expire}/>
    </div>
    <p className="text-xs text-muted-foreground">{step.category} · {Math.round((step.limitSeconds ?? step.seconds) / 60 * 10) / 10} minute target</p>
    <p className="whitespace-pre-line">{step.narrative}</p>
    <p className="font-semibold">{step.question}</p>
    {!!step.facilitator?.length && <aside className="rounded-md border border-info/40 bg-info-soft p-3 text-sm" aria-label="Facilitator prompts" data-facilitator-prompts={step.facilitator.length}>
      <h3 className="!m-0 inline-flex items-center gap-1 text-sm font-semibold"><Users size={14} aria-hidden="true"/>Facilitator prompts</h3>
      <ul className="!mb-0 mt-1">{step.facilitator.map(p => <li key={p}>{p}</li>)}</ul>
    </aside>}
    {!running && <p role="status" className="text-sm">This exercise is paused. {canAct ? "Resume it when the room is ready." : "The facilitator will resume it."}</p>}
    <form onSubmit={e => { e.preventDefault(); if (choice) void act(() => answer(run.id, step.index, choice, notes)); }} className="mt-2 grid gap-2">
      <fieldset className="grid gap-1.5" disabled={!canAct || !running || busy}>
        <legend className="text-xs font-semibold">Options</legend>
        {step.choices?.map(c => <label key={c.key} className="flex items-start gap-2 rounded-md border border-border p-2 text-sm">
          <input type="radio" name="choice" value={c.key} checked={choice === c.key} onChange={() => setChoice(c.key)} className="!mt-0.5 !w-auto"/>{c.label}
        </label>)}
      </fieldset>
      {canAct && <label className="grid gap-0.5 text-xs">Discussion notes (optional)
        <textarea value={notes} maxLength={2000} rows={3} onChange={e => setNotes(e.target.value)} disabled={busy} className="text-sm"/>
      </label>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {canAct ? <div className="flex flex-wrap gap-2">
        <button type="submit" className={PRIMARY} disabled={!choice || !running || busy}>Record decision</button>
        {running ? <button type="button" className={SECONDARY} disabled={busy} onClick={() => void act(() => control(run.id, "pause", { step: step.index }))}><Pause size={14} aria-hidden="true"/>Pause</button>
          : <button type="button" className={SECONDARY} disabled={busy} onClick={() => void act(() => control(run.id, "resume", { step: step.index }))}><Play size={14} aria-hidden="true"/>Resume</button>}
        {run.mode === "facilitated" && <button type="button" className={SECONDARY} disabled={busy} onClick={() => void act(() => control(run.id, "extend", { step: step.index, seconds: 60 }))}>Add one minute</button>}
      </div> : <p className="text-sm text-muted-foreground">You are following this exercise. The person who started it records each decision.</p>}
    </form>
  </Surface>;
}

function StepReview({ step }: { step: Step }) {
  const picked = step.choices?.find(c => c.key === step.response?.choice);
  return <li className="rounded-md border border-border p-3" data-step-state={step.state}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="!m-0 text-sm font-semibold">{step.index + 1}. {step.title} <span className="font-normal text-muted-foreground">({step.category})</span></h3>
      {step.response ? <StatusChip label={qualityLabel(step.response.quality)} tone={step.response.quality === "best" ? "success" : step.response.quality === "acceptable" ? "warning" : "danger"}/> : <StatusChip label="Not reached" tone="neutral"/>}
    </div>
    {step.response && <p className="text-sm">{picked ? picked.label : "No decision was made in time."} <span className="text-xs text-muted-foreground">{step.response.elapsedSeconds}s of {step.response.limitSeconds}s{step.response.overtime ? ", over time" : ""}</span></p>}
    {picked?.feedback && <p className="text-sm text-muted-foreground">{picked.feedback}</p>}
    {step.response?.discussion && <p className="text-sm">Notes: {step.response.discussion}</p>}
    <details className="text-sm"><summary>All options</summary>
      <ul>{step.choices?.map(c => <li key={c.key}><strong>{qualityLabel(c.quality)}:</strong> {c.label}. {c.feedback}</li>)}</ul>
      {!!step.facilitator?.length && <p className="text-xs text-muted-foreground">Facilitator prompts: {step.facilitator.join(" ")}</p>}
    </details>
  </li>;
}

function AssignForm({ runId, finding, onChange }: { runId: string; finding: Finding | null; onChange: (d: Detail) => void }) {
  const [title, setTitle] = useState(finding?.proposed ?? "");
  const [owner, setOwner] = useState("");
  const [due, setDue] = useState(inTwoWeeks());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError("");
    try { onChange(await assign(runId, { finding: finding?.key ?? "custom", title, owner, due })); }
    catch (err) { setError(message(err)); } finally { setBusy(false); }
  };
  return <form onSubmit={submit} className="mt-2 flex flex-wrap items-end gap-2" aria-label={finding ? "Assign " + finding.step : "Add a follow up action"}>
    <label className="grid min-w-[16rem] flex-1 gap-0.5 text-xs">Action
      <input value={title} maxLength={200} required onChange={e => setTitle(e.target.value)} className="!py-1 text-sm"/></label>
    <label className="grid gap-0.5 text-xs">Owner
      <input value={owner} maxLength={254} required onChange={e => setOwner(e.target.value)} placeholder="Owner name or address" className="!py-1 text-sm"/></label>
    <label className="grid gap-0.5 text-xs">Due
      <input type="date" value={due} required onChange={e => setDue(e.target.value)} className="!py-1 text-sm"/></label>
    <button type="submit" className={PRIMARY} disabled={busy}>{busy ? "Assigning..." : "Assign"}</button>
    {error && <p role="alert" className="w-full text-sm text-danger">{error}</p>}
  </form>;
}

function Report({ detail, onChange }: { detail: Detail; onChange: (d: Detail) => void }) {
  const { run, findings, tracking, canAct, canAssign } = detail;
  const [summary, setSummary] = useState("");
  const [error, setError] = useState("");
  const [custom, setCustom] = useState(false);
  const [track, setTrack] = useState<TrackFilter>("");
  const assigned = new Set(tracking.rows.map(r => r.finding));
  const trackRows = track ? tracking.rows.filter(TRACK_FILTERS[track]) : tracking.rows;
  const complete = run.status === "Completed";
  const signOff = async (e: React.FormEvent) => {
    e.preventDefault(); setError("");
    try { onChange(await control(run.id, "signoff", { summary })); } catch (err) { setError(message(err)); }
  };
  return <>
    <Surface>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="!m-0">After-action report</h2>
        <a className={SECONDARY} href={reportUrl(run.id)} download><Download size={14} aria-hidden="true"/>Download Markdown</a>
      </div>
      {complete ? <p className="flex flex-wrap items-baseline gap-3 text-2xl font-semibold" data-tabletop-score={run.score.pct}><span>{run.score.pct}% <span className="text-base font-normal">{run.score.grade}</span></span>
        {findings.length > 0 && <button type="button" className="drill-quiet !text-sm" onClick={() => reveal("[data-tabletop-findings]")}>Review {findings.length} {findings.length === 1 ? "finding" : "findings"}</button>}</p>
        : <p className="text-sm">This exercise was abandoned: {run.abandonReason}</p>}
      <p className="text-sm text-muted-foreground">{run.score.earned} of {run.score.max} points · {Math.round(run.score.seconds / 60)} minutes of decisions · {run.score.overtime} over time · {run.score.missed} missed</p>
      {run.signedOffAt ? <div className="rounded-md border border-border p-3 text-sm"><h3 className="!m-0 text-sm font-semibold">Facilitator summary</h3>
        <p className="whitespace-pre-line">{run.summary}</p><p className="text-xs text-muted-foreground">Signed off by {run.signedOffBy} on {when(run.signedOffAt)}</p></div>
        : complete && canAct && <form onSubmit={signOff} className="grid gap-1">
          <label className="grid gap-0.5 text-xs">Facilitator summary
            <textarea value={summary} maxLength={4000} rows={3} required onChange={e => setSummary(e.target.value)} className="text-sm"/></label>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <button type="submit" className={PRIMARY + " justify-self-start"}>Sign off report</button>
        </form>}
    </Surface>
    {complete && <Surface>
      <h2>Findings</h2>
      {!findings.length ? <p className="text-sm">No findings. Every decision met the expected practice in time.</p> :
        <ul className="!m-0 grid list-none gap-2 !p-0 scroll-mt-24" data-tabletop-findings={findings.length}>{findings.map(f => <li key={f.key} className="drill-card">
          <div className="flex flex-wrap items-center gap-2"><StatusChip label={f.severity}/><strong className="text-sm">{f.step}</strong><span className="text-xs text-muted-foreground">{f.category}</span></div>
          <p className="text-sm">{f.detail}</p>
          <p className="text-sm"><strong>Proposed:</strong> {f.proposed}</p>
          {assigned.has(f.key) ? <p className="text-xs text-success">Assigned as a remediation action.</p> : canAssign && <AssignForm runId={run.id} finding={f} onChange={onChange}/>}
        </li>)}</ul>}
      {canAssign && (custom ? <AssignForm runId={run.id} finding={null} onChange={d => { setCustom(false); onChange(d); }}/>
        : <button type="button" className={SECONDARY + " mt-2"} onClick={() => setCustom(true)}><Plus size={14} aria-hidden="true"/>Add another follow up</button>)}
    </Surface>}
    <Surface>
      <h2>Follow up tracking</h2>
      <p className="text-sm text-muted-foreground">{tracking.open} open · {tracking.overdue} overdue · {tracking.closed} closed · {tracking.verified} verified. Actions live in <a href="/actions">Remediation</a>, where owners close them and someone else verifies.</p>
      {!!tracking.rows.length && <div className="flex flex-wrap gap-2" role="group" aria-label="Filter follow up actions">
        {([["open", tracking.open, "warning"], ["overdue", tracking.overdue, "danger"], ["closed", tracking.closed, "info"], ["verified", tracking.verified, "success"]] as const).map(([key, count, tone]) =>
          <FilterChip key={key} label={count + " " + key} pressed={track === key} disabled={!count && track !== key} tone={count ? tone : "neutral"} controls={"tabletop-actions-" + run.id}
            name={track === key ? "Show every follow up action. Showing " + key + " actions" : "Show " + count + " " + key + " follow up actions"}
            onToggle={() => setTrack(track === key ? "" : key)}/>)}
      </div>}
      {track && <FilterNotice shown={trackRows.length} total={tracking.rows.length} label={track + " follow up actions"} onClear={() => setTrack("")}/>}
      {!!tracking.rows.length && <div className="overflow-x-auto" id={"tabletop-actions-" + run.id}><table className="w-full text-sm" data-tabletop-actions={tracking.rows.length}>
        <thead><tr><th scope="col">Action</th><th scope="col">Owner</th><th scope="col">Due</th><th scope="col">Status</th></tr></thead>
        <tbody>{trackRows.map(a => <tr key={a.id}><th scope="row" className="font-medium"><a href={"/actions#" + a.id}>{a.title}</a></th><td>{a.owner}</td><td>{a.due}</td>
          <td><StatusChip label={a.overdue ? "Overdue" : a.verification === "Open" ? "Open" : a.verification}/></td></tr>)}</tbody>
      </table></div>}
    </Surface>
    <Surface><h2>Decisions</h2><ol className="!m-0 grid list-none gap-2 !p-0">{run.steps.map(s => <StepReview key={s.index} step={s}/>)}</ol></Surface>
  </>;
}

function RunView({ detail, onChange, onBack }: { detail: Detail; onChange: (d: Detail) => void; onBack: () => void }) {
  const { run, canAct } = detail;
  const open = run.steps.find(s => s.state === "open");
  const closed = ["Completed", "Abandoned"].includes(run.status);
  const [reason, setReason] = useState("");
  const [abandoning, setAbandoning] = useState(false);
  const [error, setError] = useState("");
  // Followers see the facilitator's progress without reloading.
  useEffect(() => {
    if (closed || canAct) return;
    const timer = setInterval(() => { void openRun(run.id).then(onChange, () => undefined); }, 5000);
    return () => clearInterval(timer);
  }, [closed, canAct, run.id, onChange]);
  return <>
    <Surface>
      <button type="button" className={SECONDARY} onClick={onBack}>All exercises</button>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="!m-0">{run.title}</h2>
        <span className="inline-flex items-center gap-1 text-sm">{run.integrity === "verified" ? <ShieldCheck size={16} aria-hidden="true" className="text-success"/> : <ShieldAlert size={16} aria-hidden="true" className="text-danger"/>}
          Scenario {run.scenario.title} v{run.scenario.version} {run.integrity === "verified" ? "verified" : "does not match its digest"}</span>
      </div>
      <p className="text-sm text-muted-foreground">{modeLabel(run.mode)} · {run.status} · started {when(run.startedAt)} by {run.startedBy}{run.mode === "facilitated" ? " · facilitator " + run.facilitator : ""}</p>
      {!!run.participants.length && <p className="text-sm">Participants: {run.participants.map(p => p.name + (p.role ? " (" + p.role + ")" : "")).join(", ")}</p>}
      <ol className="!m-0 mt-2 flex list-none flex-wrap gap-1 !p-0" aria-label="Progress">{run.steps.map(s => <li key={s.index} data-step-state={s.state}
        className={"rounded border px-2 py-0.5 text-xs " + (s.state === "open" ? "border-primary font-semibold" : s.state === "answered" ? "border-success" : "border-border text-muted-foreground")}>
        {s.index + 1}. {s.title}</li>)}</ol>
      {!closed && canAct && (abandoning ? <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={async e => {
        e.preventDefault(); setError("");
        try { onChange(await control(run.id, "abandon", { reason })); setAbandoning(false); } catch (err) { setError(message(err)); }
      }}>
        <label className="grid min-w-[16rem] flex-1 gap-0.5 text-xs">Why is this exercise ending early?
          <input value={reason} maxLength={500} required onChange={e => setReason(e.target.value)} className="!py-1 text-sm"/></label>
        <button type="submit" className={SECONDARY}>End exercise</button>
        <button type="button" className={SECONDARY} onClick={() => setAbandoning(false)}>Keep going</button>
      </form> : <button type="button" className={SECONDARY + " mt-2"} onClick={() => setAbandoning(true)}>End early</button>)}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </Surface>
    {open && !closed && <OpenStep detail={detail} step={open} onChange={onChange}/>}
    {closed && <Report detail={detail} onChange={onChange}/>}
    {!closed && run.steps.some(s => s.state === "answered") && <Surface><h2>Decisions so far</h2>
      <ol className="!m-0 grid list-none gap-2 !p-0">{run.steps.filter(s => s.state === "answered").map(s => <StepReview key={s.index} step={s}/>)}</ol></Surface>}
  </>;
}

export function TabletopHub() {
  const [scenarios, setScenarios] = useState<Scenario[] | null>(null);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [canStart, setCanStart] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      const [library, list] = await Promise.all([listScenarios(), listRuns()]);
      setScenarios(library.scenarios); setCanStart(library.canStart); setRuns(list.runs);
    } catch (err) { setError(message(err)); }
  }, []);
  const open = useCallback(async (id: string) => {
    setError("");
    try { setDetail(await openRun(id)); if (location.hash.slice(1) !== id) history.pushState(history.state, "", "#" + id); }
    catch (err) { setError(message(err)); setDetail(null); }
  }, []);
  const show = useCallback((d: Detail) => {
    setDetail(d);
    if (location.hash.slice(1) !== d.run.id) history.pushState(history.state, "", "#" + d.run.id);
  }, []);
  const back = useCallback(() => {
    setDetail(null);
    history.pushState(history.state, "", location.pathname + location.search);
    void refresh();
  }, [refresh]);
  useEffect(() => {
    void refresh();
    const id = hashId();
    if (id) void open(id);
    const onHash = () => { const next = hashId(); if (next) void open(next); else { setDetail(null); void refresh(); } };
    window.addEventListener("popstate", onHash);
    return () => window.removeEventListener("popstate", onHash);
  }, [refresh, open]);
  return <section aria-label="Tabletop exercises" data-tabletop-hub="">
    {error && <Surface><p role="alert" className="text-sm text-danger">{error}</p></Surface>}
    {detail ? <RunView detail={detail} onChange={show} onBack={back}/> : <>
      {scenarios === null && !error && <p role="status">Loading exercises...</p>}
      {scenarios && <RunList runs={runs} onOpen={id => void open(id)}/>}
      {scenarios && <Library scenarios={scenarios} canStart={canStart} onStarted={show}/>}
      <p className="text-xs text-muted-foreground">Synthetic practice scenarios. Scores are illustrative and describe one session only.</p>
    </>}
  </section>;
}
