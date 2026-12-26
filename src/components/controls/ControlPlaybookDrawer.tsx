import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangle, CalendarClock, Check, CheckCircle2, ClipboardCheck, Clock3, FileText, FileUp, History, Lightbulb,
  ListChecks, ShieldAlert, ShieldCheck, UserRound, Wrench, XCircle,
} from "lucide-react";
import { Drawer } from "@/components/ui/drawer";
import { StatusChip } from "@/selfhost/components/StatusChip";
import type { StatusTone } from "@/design/tailwind-tokens";
import { controlGaps, type ControlGap, type ControlHealth, type Row } from "@/lib/control-gaps";
import { effortLabels } from "@/lib/control-playbooks/catalog";
import { resolvePlaybook } from "@/lib/control-playbooks/resolver";
import { formatDateTime, formatDay } from "@/lib/format";
import { ManualTestForm, ui, type ManualTestBody, type RecordedTest } from "./ManualTestForm";

export interface TimelineTest {
  id: string; at: string; result: string; source?: string; note?: string; recordedBy?: string; detail?: string; check?: string; evidenceId?: string;
}
export interface TimelineEvidence { evidence: string; title: string; version?: number | string; form?: string; uploaded: string }
export interface TimelineData { tests: TimelineTest[]; evidence: TimelineEvidence[] }

export interface GapTaskBody { title: string; Owner: string; "Due date": string; control: string }
export interface EvidenceBody { title: string; Owner: string; Description: string; Control: string; file?: string; form?: "attestation" }

/** Server calls the drawer makes. Injected so the component stays testable and route agnostic. */
export interface PlaybookClient {
  recordTest: (controlId: string, body: ManualTestBody) => Promise<{ id: string; at: string }>;
  createTask: (body: GapTaskBody) => Promise<{ id: string; duplicate: boolean }>;
  uploadEvidence: (body: EvidenceBody) => Promise<{ id: string }>;
  updateControl: (controlId: string, set: Record<string, string>) => Promise<unknown>;
  timeline: (controlId: string) => Promise<TimelineData>;
  /** Server saved checklist ticks for the team. Optional, so older hosts fall back to this browser. */
  progress?: (controlId: string) => Promise<PlaybookProgress>;
  /** Saves one tick on the server and returns the merged list. */
  tickStep?: (controlId: string, step: string, done: boolean) => Promise<PlaybookProgress>;
}

export interface PlaybookProgress { done: string[]; updatedAt?: string; updatedBy?: string }

export interface PlaybookData {
  tests?: Row[]; evidence?: Row[]; mappings?: Row[]; policies?: Row[]; actions?: Row[];
  /** Requirement titles linked through the crosswalk. */
  requirements?: string[];
  /** Framework library names those requirements map to. */
  frameworks?: string[];
}

type Panel = "test" | "evidence" | "task" | null;
const DAY = 86400000;
const str = (value: unknown) => typeof value === "string" ? value : value == null ? "" : String(value);

/* -------------------------------------------------------------------------- */
/* Checklist progress: saved on the server per control, cached in this browser. */
/* -------------------------------------------------------------------------- */

export const progressKey = (controlId: string) => "cisokit.playbook." + controlId;

/** Reads saved step IDs, keeping only steps the playbook still has. */
export function readProgress(storage: Pick<Storage, "getItem"> | undefined, controlId: string, stepIds: string[]): string[] {
  try {
    const raw = storage?.getItem(progressKey(controlId));
    const parsed = raw ? JSON.parse(raw) as { v?: number; done?: unknown } : null;
    if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.done)) return [];
    const known = new Set(stepIds);
    return [...new Set(parsed.done.filter((id): id is string => typeof id === "string" && known.has(id)))];
  } catch {
    return [];
  }
}

export function writeProgress(storage: Pick<Storage, "setItem"> | undefined, controlId: string, done: string[]) {
  try {
    storage?.setItem(progressKey(controlId), JSON.stringify({ v: 1, done, at: new Date().toISOString() }));
  } catch {
    // Private browsing or a full quota: progress stays for this visit only.
  }
}

const browserStorage = () => typeof window === "undefined" ? undefined : window.localStorage;

/* -------------------------------------------------------------------------- */
/* Presentation helpers                                                       */
/* -------------------------------------------------------------------------- */

export const healthTone: Record<ControlHealth, StatusTone> = {
  Failing: "danger", Overdue: "danger", "Needs evidence": "warning", "Not tested": "warning", "Needs owner": "warning",
  Attention: "info", Healthy: "success",
};

const severityStyle: Record<ControlGap["severity"], { dot: string; label: string }> = {
  high: { dot: "bg-danger", label: "High priority" },
  medium: { dot: "bg-warning", label: "Medium priority" },
  low: { dot: "bg-muted-foreground", label: "Low priority" },
};

const plusDays = (days: number, now = Date.now()) => new Date(now + days * DAY).toISOString().slice(0, 10);

function Section({ icon: Icon, title, aside, children, label }: {
  icon: typeof ListChecks; title: string; aside?: ReactNode; children: ReactNode; label: string;
}) {
  return <section aria-label={label} data-playbook-section={label} className="grid gap-3">
    <div className="flex items-center justify-between gap-3">
      <h3 className={ui.heading}><Icon size={14} aria-hidden="true"/>{title}</h3>
      {aside}
    </div>
    {children}
  </section>;
}

function Fact({ label, value, muted }: { label: string; value: ReactNode; muted?: boolean }) {
  return <div className="grid min-w-0 gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className={"!m-0 truncate text-sm font-medium " + (muted ? "text-muted-foreground" : "text-foreground")}>{value}</dd>
  </div>;
}

function readFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/* -------------------------------------------------------------------------- */
/* Drawer                                                                     */
/* -------------------------------------------------------------------------- */

export function ControlPlaybookDrawer({
  open, onClose, control, data, client, canWrite, readOnlyReason, reviewer, onChanged, initialPanel = null, syncProgress, now,
}: {
  open: boolean;
  onClose: () => void;
  control: Row | null;
  data: PlaybookData;
  client: PlaybookClient;
  /** Editors and admins. The server checks again on every call. */
  canWrite: boolean;
  /** Shown instead of the write actions, for example in the sample workspace. */
  readOnlyReason?: string;
  reviewer?: string;
  /** Called after a change so the page can reload its records. */
  onChanged?: () => void;
  initialPanel?: Panel;
  /** Optional server sync for checklist progress. Local storage is always kept. */
  syncProgress?: (controlId: string, done: string[]) => void;
  now?: number;
}) {
  const id = str(control?.id);
  const title = str(control?.title) || "Control";
  const resolved = useMemo(() => resolvePlaybook({
    id, key: str(control?.key), check: str(control?.check), title, procedure: str(control?.["Test procedure"]),
    requirements: data.requirements,
  }), [id, control, title, data.requirements]);
  const playbook = resolved.playbook;
  const report = useMemo(() => control ? controlGaps({
    control, tests: data.tests, evidence: data.evidence, mappings: data.mappings, policies: data.policies, actions: data.actions,
    policyKeywords: playbook.policyKeywords, suggestedCadenceDays: playbook.cadenceDays, now,
  }) : null, [control, data, playbook, now]);

  const [panel, setPanel] = useState<Panel>(initialPanel);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: ReactNode } | null>(null);
  const [busy, setBusy] = useState("");
  const [ownerDraft, setOwnerDraft] = useState<string | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const [timeline, setTimeline] = useState<TimelineData | "loading" | "error">("loading");
  const [refresh, setRefresh] = useState(0);
  const [lastTest, setLastTest] = useState<RecordedTest | null>(null);
  const [progressSource, setProgressSource] = useState<"server" | "browser">("browser");
  const [progressMeta, setProgressMeta] = useState<PlaybookProgress | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const stepIds = playbook.steps.map(s => s.id).join(",");

  // Reset per control so one control's draft never leaks into another.
  useEffect(() => {
    setPanel(initialPanel);
    setNotice(null);
    setOwnerDraft(null);
    setLastTest(null);
    setDone(id ? readProgress(browserStorage(), id, stepIds.split(",")) : []);
    setProgressSource("browser");
    setProgressMeta(null);
  }, [id, stepIds, initialPanel]);

  // The server copy wins when it answers, so ticks follow the team across reloads and browsers.
  useEffect(() => {
    if (!open || !id || !client.progress) return;
    let live = true;
    const known = new Set(stepIds.split(","));
    client.progress(id).then(saved => {
      if (!live || !saved || !Array.isArray(saved.done)) return;
      const next = saved.done.filter(s => known.has(s));
      setDone(next);
      setProgressSource("server");
      setProgressMeta(saved);
      writeProgress(browserStorage(), id, next);
    }).catch(() => { /* Older host or sample workspace: keep the browser copy. */ });
    return () => { live = false; };
  }, [open, id, client, stepIds]);

  useEffect(() => {
    if (!open || !id) return;
    let live = true;
    setTimeline("loading");
    client.timeline(id).then(t => { if (live) setTimeline(t); }).catch(() => { if (live) setTimeline("error"); });
    return () => { live = false; };
  }, [open, id, client, refresh]);

  useEffect(() => {
    if (panel) panelRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [panel]);

  if (!control || !report) return null;

  const changed = (text: ReactNode) => {
    setNotice({ tone: "success", text });
    setRefresh(n => n + 1);
    onChanged?.();
  };
  const failed = (text: string) => setNotice({ tone: "danger", text });

  const toggleStep = (stepId: string) => {
    const next = done.includes(stepId) ? done.filter(s => s !== stepId) : [...done, stepId];
    setDone(next);
    writeProgress(browserStorage(), id, next);
    syncProgress?.(id, next);
    if (client.tickStep && canWrite) {
      client.tickStep(id, stepId, next.includes(stepId)).then(saved => {
        setProgressSource("server");
        setProgressMeta(saved);
      }).catch(() => setProgressSource("browser"));
    }
  };

  async function createTask(body?: Partial<GapTaskBody>) {
    setBusy("task");
    try {
      const outcome = await client.createTask({
        title: body?.title?.trim() || "Remediate " + title,
        Owner: body?.Owner ?? (str(control?.Owner) || reviewer || ""),
        "Due date": body?.["Due date"] || plusDays(14, now),
        control: id,
      });
      setPanel(null);
      changed(<>{outcome.duplicate ? "An open remediation task already exists for this control. " : "Remediation task created. "}
        <a href={"/actions#" + outcome.id} className="font-semibold underline">Open task</a></>);
    } catch {
      failed("The task was not created. Check your access and try again.");
    } finally {
      setBusy("");
    }
  }

  async function update(set: Record<string, string>, message: string) {
    setBusy("control");
    try {
      await client.updateControl(id, set);
      setOwnerDraft(null);
      changed(message);
    } catch {
      failed("The change was not saved. Reload the page and try again.");
    } finally {
      setBusy("");
    }
  }

  const fix = (gap: ControlGap) => {
    switch (gap.fix) {
      case "owner": return setOwnerDraft(str(control?.Owner) || reviewer || "");
      case "cadence": return void update({ "Cadence days": String(playbook.cadenceDays) }, "Cadence set to every " + playbook.cadenceDays + " days.");
      case "evidence": return setPanel("evidence");
      case "test": return setPanel("test");
      case "task": return void createTask();
      default: return undefined;
    }
  };

  const tone = healthTone[report.health];
  const pct = report.score.total ? Math.round((report.score.met / report.score.total) * 100) : 100;
  const stepsDone = playbook.steps.filter(s => done.includes(s.id)).length;
  const cadence = report.cadenceDays ? "Every " + report.cadenceDays + " days" : "Not set";
  const overdue = !!report.nextDue && Date.parse(report.nextDue) < (now ?? Date.now());
  const evidenceOptions = report.linkedEvidence.map(f => ({ id: str(f.id), title: str(f.title) || "Untitled evidence" }));
  // Once the timeline reloads, show the reviewer the server recorded for the new test.
  const serverReviewer = lastTest && typeof timeline === "object"
    ? timeline.tests.find(t => t.id === lastTest.id)?.recordedBy : undefined;
  const confirmed = lastTest && serverReviewer ? { ...lastTest, reviewer: serverReviewer } : lastTest;
  const writeNote = readOnlyReason || "You can read this playbook. Editors and admins can record tests, upload evidence and raise tasks.";

  const quick = (key: Exclude<Panel, null>, label: string, Icon: typeof FileUp) =>
    <button type="button" aria-expanded={panel === key} aria-controls={"playbook-panel-" + key} disabled={!canWrite}
      onClick={() => setPanel(p => p === key ? null : key)}
      className={(panel === key ? ui.primary : ui.secondary) + " !justify-center"}>
      <Icon size={15} aria-hidden="true"/>{label}
    </button>;

  return <Drawer open={open} onClose={onClose} title={title} size="lg" className="control-playbook"
    description={<span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span>{playbook.label}</span><span aria-hidden="true">·</span>
      <span className="inline-flex items-center gap-1"><Clock3 size={13} aria-hidden="true"/>{effortLabels[playbook.effort.level]}</span>
    </span>}>
    <div className="grid gap-7" data-control-playbook={id} data-playbook-match={resolved.match}>

      {/* 1. Status at a glance */}
      <section aria-label="Status" data-playbook-section="Status" className="grid gap-4 rounded-xl border border-border bg-surface/60 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip label={report.health} tone={tone}/>
          {report.lastTested && <StatusChip label={"Last result " + report.latestResult}/>}
          {overdue && <StatusChip label="Test overdue" tone="danger"/>}
        </div>
        <dl className="!m-0 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          <Fact label="Owner" value={str(control.Owner) || "Unassigned"} muted={!str(control.Owner)}/>
          <Fact label="Cadence" value={cadence} muted={!report.cadenceDays}/>
          <Fact label="Last tested" value={report.lastTested ? formatDay(report.lastTested) : "Never"} muted={!report.lastTested}/>
          <Fact label="Next test" value={report.nextDue ? formatDay(report.nextDue) : "Not scheduled"} muted={!report.nextDue}/>
        </dl>
        <div className="grid gap-1.5">
          <span className="text-xs text-muted-foreground">Mapped frameworks</span>
          {data.frameworks?.length
            ? <ul className="!m-0 flex list-none flex-wrap gap-1.5 !p-0">{data.frameworks.map(f =>
                <li key={f} className="rounded-full border border-border bg-card px-2 py-0.5 text-xs font-medium">{f}</li>)}</ul>
            : <span className="text-sm text-muted-foreground">Not mapped yet. Link a requirement in <a href="/control-crosswalk" className="underline">Crosswalk</a>.</span>}
        </div>
      </section>

      {notice && <p role={notice.tone === "danger" ? "alert" : "status"}
        className={"!m-0 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm " + (notice.tone === "danger"
          ? "border-danger/30 bg-danger-soft text-danger" : "border-success/30 bg-success-soft text-success")}>
        {notice.tone === "danger" ? <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0"/> : <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0"/>}
        <span>{notice.text}</span>
      </p>}

      {/* Quick actions with one inline panel at a time */}
      <section aria-label="Quick actions" data-playbook-section="Quick actions" className="grid gap-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {quick("evidence", "Upload evidence", FileUp)}
          {quick("test", "Record test", ClipboardCheck)}
          {quick("task", "Create task", Wrench)}
        </div>
        {!canWrite && <p className="!m-0 text-xs text-muted-foreground">{writeNote}</p>}
        {canWrite && panel && <div ref={panelRef} id={"playbook-panel-" + panel} className="rounded-xl border border-border bg-card p-4 shadow-sm">
          {panel === "test" && <>
            <p className="!m-0 mb-3 text-sm text-muted-foreground">{str(control["Test procedure"]) || playbook.steps.at(-1)?.detail}</p>
            <ManualTestForm controlTitle={title} evidence={evidenceOptions} canWrite={canWrite} reviewer={reviewer} last={confirmed}
              submit={body => client.recordTest(id, body)}
              onRecorded={test => { setLastTest(test); changed(test.result + " test recorded."); }}
              onCancel={() => setPanel(null)}/>
          </>}
          {panel === "evidence" && <EvidenceForm control={control} reviewer={reviewer} hint={playbook.evidence[0]}
            submit={client.uploadEvidence} onCancel={() => setPanel(null)}
            onSaved={name => { setPanel(null); changed(<>Evidence saved: {name}.</>); }} onError={failed}/>}
          {panel === "task" && <TaskForm title={title} owner={str(control.Owner) || reviewer || ""} due={plusDays(14, now)}
            busy={busy === "task"} onSubmit={createTask} onCancel={() => setPanel(null)}/>}
        </div>}
      </section>

      {/* 2. What is missing */}
      <Section icon={ShieldCheck} title="Evidence and audit preparation" label="Audit preparation">
        {str(control["Test procedure"]) && <p className="!m-0 text-sm">{str(control["Test procedure"])}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          {([["Evidence that works", playbook.evidence], ["Auditor questions", playbook.auditorQuestions]] as const).map(([heading, items]) => (
            <div key={heading} className="grid content-start gap-2 rounded-lg bg-surface/70 p-3">
              <h4 className="!m-0 text-sm font-semibold">{heading}</h4>
              <ul className="!m-0 grid list-disc gap-2 !pl-4 text-sm text-muted-foreground">{items.map(item => <li key={item}>{item}</li>)}</ul>
            </div>
          ))}
        </div>
      </Section>

      <Section icon={ShieldAlert} title="What is missing" label="What is missing"
        aside={<span className="text-xs tabular-nums text-muted-foreground">{report.score.met} of {report.score.total} in place</span>}>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Control readiness"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className={"h-full rounded-full transition-all " + (pct === 100 ? "bg-success" : pct >= 60 ? "bg-primary" : "bg-warning")} style={{ width: pct + "%" }}/>
        </div>
        {report.gaps.length === 0
          ? <p className="!m-0 flex items-start gap-2 rounded-lg border border-success/30 bg-success-soft px-3 py-2.5 text-sm text-success" data-gap-list="empty">
              <ShieldCheck size={16} aria-hidden="true" className="mt-0.5 shrink-0"/>
              <span>Nothing is missing. {report.nextDue ? "Next test due " + formatDay(report.nextDue) + "." : "Keep testing on schedule."}</span>
            </p>
          : <ul className="!m-0 grid list-none gap-2 !p-0" data-gap-list="">
              {report.gaps.map(gap => <li key={gap.id + (gap.href ?? "")} data-gap={gap.id}
                className="grid gap-2 rounded-lg border border-border bg-card px-3 py-2.5">
                <div className="flex items-start gap-3">
                  <span aria-hidden="true" className={"mt-1.5 size-2 shrink-0 rounded-full " + severityStyle[gap.severity].dot}/>
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="text-sm font-semibold"><span className="sr-only">{severityStyle[gap.severity].label}: </span>{gap.title}</span>
                    <span className="text-sm text-muted-foreground">{gap.detail}</span>
                  </div>
                  {gap.href
                    ? <a href={gap.href} className={ui.secondary + " !no-underline"}>{gap.action}</a>
                    : canWrite && <button type="button" disabled={!!busy} onClick={() => fix(gap)}
                        className={gap.severity === "high" ? ui.primary : ui.secondary}>{gap.action}</button>}
                </div>
                {gap.fix === "owner" && ownerDraft !== null && <form className="!flex flex-wrap items-end gap-2 pl-5"
                  onSubmit={(event: FormEvent) => { event.preventDefault(); if (ownerDraft.trim()) void update({ Owner: ownerDraft.trim() }, "Owner set to " + ownerDraft.trim() + "."); }}>
                  <label className={ui.label + " min-w-48 flex-1"}>Owner
                    <input autoFocus required maxLength={200} value={ownerDraft} onChange={e => setOwnerDraft(e.target.value)} className={ui.field}
                      placeholder="Name or team"/>
                  </label>
                  <button type="submit" disabled={busy === "control"} className={ui.primary}>Save owner</button>
                  <button type="button" onClick={() => setOwnerDraft(null)} className={ui.secondary}>Cancel</button>
                </form>}
              </li>)}
            </ul>}
      </Section>

      {/* 3. How to comply */}
      <Section icon={ListChecks} title="How to comply" label="How to comply"
        aside={<span className="text-xs tabular-nums text-muted-foreground">{stepsDone} of {playbook.steps.length} steps done</span>}>
        <div className="grid gap-2 text-sm">
          <p className="!m-0 leading-relaxed"><b className="font-semibold">What it is.</b> {playbook.summary}</p>
          <p className="!m-0 leading-relaxed text-muted-foreground"><b className="font-semibold text-foreground">Why it matters.</b> {playbook.why}</p>
          <p className="!m-0 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock3 size={13} aria-hidden="true"/>{effortLabels[playbook.effort.level]}: {playbook.effort.estimate}.
          </p>
        </div>
        <ol className="!m-0 grid list-none gap-1.5 !p-0" data-playbook-steps="">
          {playbook.steps.map((s, index) => {
            const checked = done.includes(s.id);
            return <li key={s.id} data-step={s.id}>
              <button type="button" role="checkbox" aria-checked={checked} onClick={() => toggleStep(s.id)}
                className={"!flex !w-full items-start gap-3 !rounded-lg !border !px-3 !py-2.5 text-left !font-normal transition-colors " +
                  (checked ? "!border-success/30 !bg-success-soft/60 !text-foreground" : "!border-border !bg-card !text-foreground hover:!border-border-strong")}>
                <span aria-hidden="true" className={"mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border text-xs font-semibold tabular-nums " +
                  (checked ? "border-success bg-success text-success-foreground" : "border-border-strong text-muted-foreground")}>
                  {checked ? <Check size={12}/> : index + 1}
                </span>
                <span className="grid min-w-0 gap-0.5">
                  <span className={"text-sm font-semibold " + (checked ? "text-muted-foreground line-through decoration-muted-foreground/50" : "")}>{s.title}</span>
                  <span className="text-sm text-muted-foreground">{s.detail}</span>
                  {s.evidence && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <FileText size={12} aria-hidden="true"/>Keep: {s.evidence}
                  </span>}
                </span>
              </button>
            </li>;
          })}
        </ol>
        <p className="!m-0 text-xs text-muted-foreground" data-progress-source={progressSource}>
          {progressSource === "server"
            ? "Checklist saved for your team" + (progressMeta?.updatedBy ? ", last ticked by " + progressMeta.updatedBy : "") +
              (progressMeta?.updatedAt ? " on " + formatDay(progressMeta.updatedAt) : "") + "."
            : canWrite ? "Checklist saved in this browser until the server confirms." : "Ticks you make here stay in this browser."}
        </p>
        <div>
          <div className="grid content-start gap-1.5 rounded-lg bg-surface/70 p-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground"><Lightbulb size={13} aria-hidden="true"/>Common pitfalls</span>
            <ul className="!m-0 grid gap-1 !pl-4 text-sm text-muted-foreground">{playbook.pitfalls.map(p => <li key={p}>{p}</li>)}</ul>
          </div>
        </div>
        {resolved.match === "fallback" && <p className="!m-0 text-xs text-muted-foreground">
          This is general guidance. Link the control to a requirement in Crosswalk for a more specific playbook.
        </p>}
      </Section>

      {/* 7. Timeline */}
      <Section icon={History} title="Recent tests and evidence" label="Timeline">
        {timeline === "error" && <p role="status">Full history unavailable. Showing loaded tests and evidence. Reopen to retry.</p>}
        <Timeline state={timeline} fallbackTests={(data.tests ?? []).filter(t => str(t.control) === id)} files={report.linkedEvidence}/>
      </Section>
    </div>
  </Drawer>;
}

/* -------------------------------------------------------------------------- */
/* Inline forms                                                               */
/* -------------------------------------------------------------------------- */

function EvidenceForm({ control, reviewer, hint, submit, onSaved, onCancel, onError }: {
  control: Row; reviewer?: string; hint?: string;
  submit: PlaybookClient["uploadEvidence"]; onSaved: (title: string) => void; onCancel: () => void; onError: (text: string) => void;
}) {
  const [mode, setMode] = useState<"file" | "attestation">("file");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = str(form.get("title")).trim();
    const description = str(form.get("Description")).trim();
    if (!name) return setProblem("Add a title.");
    if (mode === "file" && !file) return setProblem("Choose a file to seal.");
    if (mode === "file" && file && (!file.size || file.size > 4000000)) return setProblem("Choose a nonempty file up to 4 MB.");
    if (mode === "attestation" && !description) return setProblem("Write the attestation so an auditor can read it.");
    setProblem("");
    setBusy(true);
    try {
      await submit({
        title: name, Owner: str(control.Owner) || reviewer || "", Description: description, Control: str(control.id),
        ...(mode === "file" && file ? { file: await readFile(file) } : { form: "attestation" as const }),
      });
      onSaved(name);
    } catch {
      onError("The evidence was not saved. Check the file and your access, then try again.");
    } finally {
      setBusy(false);
    }
  }
  const tab = (value: "file" | "attestation", label: string) =>
    <button type="button" aria-pressed={mode === value} onClick={() => setMode(value)}
      className={"!w-auto !rounded-md !border-0 !px-3 !py-1 !text-xs !font-semibold " +
        (mode === value ? "!bg-card !text-foreground shadow-sm" : "!bg-transparent !text-muted-foreground hover:!text-foreground")}>{label}</button>;
  return <form onSubmit={send} className="!grid gap-3" data-playbook-evidence="" aria-label={"Upload evidence for " + str(control.title)}>
    <div role="group" aria-label="Evidence type" className="inline-flex w-fit gap-1 rounded-lg bg-muted p-1">
      {tab("file", "Sealed file")}{tab("attestation", "Written attestation")}
    </div>
    {hint && <p className="!m-0 text-xs text-muted-foreground">Good evidence here: {hint.toLowerCase()}.</p>}
    <label className={ui.label}>Title
      <input name="title" required maxLength={500} defaultValue={str(control.title) + " evidence " + new Date().toISOString().slice(0, 10)} className={ui.field}/>
    </label>
    {mode === "file"
      ? <label className={ui.label}>File (up to 4 MB)
          <input type="file" onChange={e => setFile(e.target.files?.[0] ?? null)} className={ui.field + " !py-1.5"}/>
        </label>
      : null}
    <label className={ui.label}>{mode === "file" ? "Description (optional)" : "Attestation"}
      <textarea name="Description" rows={3} maxLength={16000} required={mode === "attestation"} className={ui.field}
        placeholder={mode === "file" ? "What this file shows and when it was captured." : "Describe what was done, when, by whom and what you found."}/>
    </label>
    {mode === "attestation" && <p className="!m-0 text-xs text-muted-foreground">Auditors may see the title, owner, description and editor if this is sampled.</p>}
    {problem && <p role="alert" className="!m-0 text-sm text-danger">{problem}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="submit" disabled={busy} className={ui.primary}>{busy ? "Sealing" : mode === "file" ? "Seal and link file" : "Seal attestation"}</button>
      <button type="button" onClick={onCancel} className={ui.secondary}>Cancel</button>
    </div>
  </form>;
}

function TaskForm({ title, owner, due, busy, onSubmit, onCancel }: {
  title: string; owner: string; due: string; busy: boolean;
  onSubmit: (body: Partial<GapTaskBody>) => Promise<void>; onCancel: () => void;
}) {
  return <form className="!grid gap-3" data-playbook-task="" aria-label={"Create a remediation task for " + title}
    onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      void onSubmit({ title: str(form.get("title")), Owner: str(form.get("Owner")).trim(), "Due date": str(form.get("due")) });
    }}>
    <label className={ui.label}>Task
      <input name="title" required maxLength={500} defaultValue={"Remediate " + title} className={ui.field}/>
    </label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className={ui.label}>Owner
        <input name="Owner" maxLength={200} defaultValue={owner} className={ui.field} placeholder="Name or team"/>
      </label>
      <label className={ui.label}>Due date
        <input name="due" type="date" required defaultValue={due} min={new Date().toISOString().slice(0, 10)} className={ui.field}/>
      </label>
    </div>
    <p className="!m-0 text-xs text-muted-foreground">If this control already has an open task, CISOKit links you to it instead of adding a duplicate.</p>
    <div className="flex flex-wrap gap-2">
      <button type="submit" disabled={busy} className={ui.primary}>{busy ? "Creating" : "Create remediation task"}</button>
      <button type="button" onClick={onCancel} className={ui.secondary}>Cancel</button>
    </div>
  </form>;
}

/* -------------------------------------------------------------------------- */
/* Timeline                                                                   */
/* -------------------------------------------------------------------------- */

interface Entry { key: string; at: string; kind: "pass" | "fail" | "evidence" | "other"; title: string; detail?: string; by?: string }

/** Merges tests and evidence uploads into one list, newest first. */
export function timelineEntries(data: TimelineData, limit = 12): Entry[] {
  const tests: Entry[] = data.tests.map(t => ({
    key: "t" + t.id, at: t.at,
    kind: /^passed$/i.test(t.result) ? "pass" : /^(failed|error)$/i.test(t.result) ? "fail" : "other",
    title: t.result + (t.source === "manual" ? " manual test" : " automated check"),
    detail: t.note || t.detail, by: t.recordedBy,
  }));
  const files: Entry[] = data.evidence.map(e => ({
    key: "e" + e.evidence + ":" + e.version, at: e.uploaded, kind: "evidence",
    title: "Evidence " + (e.version && Number(e.version) > 1 ? "version " + e.version : "added") + ": " + e.title,
    detail: e.form === "attestation" ? "Written attestation" : e.form === "file" ? "Sealed file" : undefined,
  }));
  return [...tests, ...files].filter(e => Number.isFinite(Date.parse(e.at)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
}

const entryIcon = {
  pass: { Icon: CheckCircle2, tone: "text-success bg-success-soft" },
  fail: { Icon: XCircle, tone: "text-danger bg-danger-soft" },
  evidence: { Icon: FileUp, tone: "text-info bg-info-soft" },
  other: { Icon: CalendarClock, tone: "text-muted-foreground bg-muted" },
} as const;

function Timeline({ state, fallbackTests, files }: { state: TimelineData | "loading" | "error"; fallbackTests: Row[]; files: Row[] }) {
  if (state === "loading") return <p className="!m-0 text-sm text-muted-foreground" aria-live="polite">Loading history.</p>;
  // Without the timeline endpoint (for example the sample workspace), show what the page already loaded.
  const data: TimelineData = state === "error" ? {
    tests: fallbackTests.map(t => ({ id: str(t.id), at: str(t.recordedAt) || str(t.at), result: str(t.result), source: str(t.source) || undefined,
      note: str(t.note) || undefined, detail: str(t.detail) || undefined, recordedBy: str(t.recordedBy) || undefined })),
    evidence: files.map(f => ({ evidence: str(f.id), title: str(f.title), form: str(f.form), uploaded: str(f.uploadedAt) || str(f.updated) })),
  } : state;
  const entries = timelineEntries(data);
  if (!entries.length) return <p className="!m-0 rounded-lg border border-dashed border-border-strong/60 px-3 py-4 text-center text-sm text-muted-foreground">
    No tests or evidence in the last year. Record a test or upload evidence to start the history.
  </p>;
  return <ol className="!m-0 grid list-none gap-0 !p-0" data-playbook-timeline="">
    {entries.map((entry, index) => {
      const { Icon, tone } = entryIcon[entry.kind];
      return <li key={entry.key} className="relative grid grid-cols-[1.75rem_1fr] gap-3 pb-4 last:pb-0">
        {index < entries.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[0.8125rem] top-7 w-px bg-border"/>}
        <span aria-hidden="true" className={"grid size-7 place-items-center rounded-full " + tone}><Icon size={14}/></span>
        <div className="grid min-w-0 gap-0.5 pt-0.5">
          <span className="text-sm font-semibold">{entry.title}</span>
          <span className="text-xs text-muted-foreground">
            <time dateTime={entry.at}>{formatDateTime(entry.at, entry.at)}</time>
            {entry.by && <> · <UserRound size={11} aria-hidden="true" className="inline align-[-1px]"/> {entry.by}</>}
          </span>
          {entry.detail && <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{entry.detail}</span>}
        </div>
      </li>;
    })}
  </ol>;
}
