import { useId, useState, type FormEvent } from "react";
import { CheckCircle2, ShieldCheck, XCircle } from "lucide-react";
import { formatDateTime } from "@/lib/format";

// Shared class names for the control playbook surfaces. Important modifiers keep
// them stable inside the workspace shell, which styles plain buttons and inputs.
export const ui = {
  field: "!w-full !rounded-lg !border !border-input !bg-card !px-3 !py-2 !text-sm !text-card-foreground placeholder:text-muted-foreground focus-visible:!outline-none focus-visible:!ring-2 focus-visible:!ring-ring",
  label: "grid gap-1.5 text-sm font-medium text-foreground",
  primary: "!inline-flex !w-auto items-center gap-1.5 whitespace-nowrap !rounded-lg !border !border-primary !bg-primary !px-3 !py-1.5 !text-sm !font-semibold !text-primary-foreground hover:!bg-primary/90 disabled:!opacity-60",
  secondary: "!inline-flex !w-auto items-center gap-1.5 whitespace-nowrap !rounded-lg !border !border-border-strong !bg-card !px-3 !py-1.5 !text-sm !font-semibold !text-foreground hover:!bg-surface disabled:!opacity-60",
  quiet: "!inline-flex !w-auto items-center gap-1 whitespace-nowrap !rounded-md !border-0 !bg-transparent !px-2 !py-1 !text-xs !font-semibold !text-primary hover:!bg-primary/10",
  heading: "!m-0 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground",
} as const;

export type TestResult = "Passed" | "Failed";

export interface ManualTestBody {
  result: TestResult;
  note: string;
  evidenceId?: string;
}

export interface RecordedTest {
  id: string;
  at: string;
  result: TestResult;
  note: string;
  reviewer: string;
}

export const NOTE_LIMIT = 2000;

/** Checks the form before it is sent. Returns a message, or null when the body is valid. */
export function validateManualTest(body: Partial<ManualTestBody>): string | null {
  if (body.result !== "Passed" && body.result !== "Failed") return "Choose Passed or Failed.";
  const note = (body.note ?? "").trim();
  if (!note) return "Add a short note on what you checked.";
  if (note.length > NOTE_LIMIT) return "Keep the note under " + NOTE_LIMIT + " characters.";
  return null;
}

/**
 * Records a manual control test. Editors and admins only: the server checks
 * the role again, this form only hides what a viewer cannot use.
 */
export function ManualTestForm({ controlTitle, evidence = [], canWrite, reviewer, submit, onRecorded, onCancel, last }: {
  controlTitle: string;
  /** Evidence files linked to this control, offered as an optional attachment. */
  evidence?: { id: string; title: string }[];
  canWrite: boolean;
  /** Name shown as the reviewer once saved. The server records the signed in account. */
  reviewer?: string;
  submit: (body: ManualTestBody) => Promise<{ id: string; at: string }>;
  onRecorded?: (test: RecordedTest) => void;
  onCancel?: () => void;
  /** Most recent recorded test, shown as confirmation. */
  last?: RecordedTest | null;
}) {
  const [result, setResult] = useState<TestResult | "">("");
  const [note, setNote] = useState("");
  const [evidenceId, setEvidenceId] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedHere, setSaved] = useState<RecordedTest | null>(null);
  // The parent may pass the same test back with the reviewer the server recorded.
  const saved = last && savedHere && last.id === savedHere.id ? last : savedHere ?? last ?? null;
  const noteId = useId();
  const hintId = useId();

  if (!canWrite) {
    return <p data-manual-test="read-only" className="!m-0 rounded-lg border border-border bg-surface/70 px-3 py-2 text-sm text-muted-foreground">
      Only editors and admins can record a manual test.
    </p>;
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    const body: ManualTestBody = { result: result as TestResult, note: note.trim(), ...(evidenceId ? { evidenceId } : {}) };
    const message = validateManualTest(body);
    if (message) { setProblem(message); return; }
    setBusy(true);
    setProblem("");
    try {
      const outcome = await submit(body);
      const test: RecordedTest = { id: outcome.id, at: outcome.at, result: body.result, note: body.note, reviewer: reviewer || "You" };
      setSaved(test);
      setResult("");
      setNote("");
      setEvidenceId("");
      onRecorded?.(test);
    } catch {
      setProblem("The test was not saved. Check your access and try again.");
    } finally {
      setBusy(false);
    }
  }

  const choice = (value: TestResult) => {
    const active = result === value;
    const Icon = value === "Passed" ? CheckCircle2 : XCircle;
    const tone = value === "Passed"
      ? (active ? "!border-success !bg-success-soft !text-success" : "")
      : (active ? "!border-danger !bg-danger-soft !text-danger" : "");
    return <label className={"!flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors " +
      (active ? tone : "border-border bg-card text-foreground hover:border-border-strong")}>
      <input type="radio" name="result" value={value} checked={active} onChange={() => setResult(value)} className="sr-only" required/>
      <Icon size={16} aria-hidden="true"/>{value}
    </label>;
  };

  return <form onSubmit={send} data-manual-test="" aria-label={"Record a manual test for " + controlTitle} className="!grid gap-3">
    {saved && <p role="status" className="!m-0 flex items-start gap-2 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-sm text-success">
      <ShieldCheck size={16} aria-hidden="true" className="mt-0.5 shrink-0"/>
      <span>{saved.result} recorded by <b>{saved.reviewer}</b> on {formatDateTime(saved.at, saved.at)}.</span>
    </p>}
    <fieldset className="grid gap-1.5 border-0 p-0">
      <legend className="mb-1.5 text-sm font-medium">Result</legend>
      <div className="flex gap-2">{choice("Passed")}{choice("Failed")}</div>
    </fieldset>
    <label className={ui.label} htmlFor={noteId}>What did you check?
      <textarea id={noteId} name="note" required maxLength={NOTE_LIMIT} rows={3} value={note} aria-describedby={hintId}
        onChange={e => setNote(e.target.value)} className={ui.field}
        placeholder="For example: sampled five accounts, all had an approval on record."/>
    </label>
    <span id={hintId} className="-mt-1 text-xs text-muted-foreground">Required. Auditors read this note, so say what you looked at and what you found.</span>
    {evidence.length > 0 && <label className={ui.label}>Attach evidence (optional)
      <select name="evidenceId" value={evidenceId} onChange={e => setEvidenceId(e.target.value)} className={ui.field}>
        <option value="">No attachment</option>
        {evidence.map(file => <option key={file.id} value={file.id}>{file.title}</option>)}
      </select>
    </label>}
    {problem && <p role="alert" className="!m-0 text-sm text-danger">{problem}</p>}
    <div className="flex flex-wrap items-center gap-2">
      <button type="submit" disabled={busy} className={ui.primary}>{busy ? "Saving" : "Record test"}</button>
      {onCancel && <button type="button" onClick={onCancel} className={ui.secondary}>Cancel</button>}
    </div>
  </form>;
}
