import { useEffect, useState } from "react";
import { RowButton } from "@/components/ui/empty-state";
import { api, RequestError } from "../../api";
import { StatusChip } from "../../components/StatusChip";

type Finding = {
  severity: "blocker" | "major" | "minor";
  source: "rubric" | "ai";
  title: string;
  why: string;
  fix: string;
};
type Verdict = {
  revision: string; atVersion: string; stored: boolean; assessedAt: string;
  verdict: "missing" | "stale" | "insufficient" | "partial" | "sufficient";
  score: number; findings: Finding[]; satisfies: string[]; advisory: string;
  basis: "metadata" | "content"; basisReason: string;
  ai: { used: true; provider: string; model: string } | { used: false; reason: string };
};

function problem(error: unknown) {
  const status = error instanceof RequestError && error.status;
  if (status === 423) return "Evidence is locked. Ask an administrator to check key access.";
  if (status === 409 || status === 404) return "This evidence changed. Refresh the vault before assessing it.";
  if (status === 429) return "Too many assessments. Try again in a minute.";
  return "Could not load the verdict. Reopen this item to retry.";
}

type PanelProps = { row: Record<string, string>; onReview?: () => void };

export function VerdictPanel({ row, onReview }: PanelProps) {
  const [result, setResult] = useState<Verdict>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const path = "evidence/" + encodeURIComponent(row.id) + "/verdict";
  useEffect(() => {
    let active = true;
    api<Verdict>(path).then(value => { if (active) setResult(value); })
      .catch(cause => { if (active) setError(problem(cause)); });
    return () => { active = false; };
  }, [path]);

  async function run(useAI: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { setResult(await api<Verdict>(path, { useAI })); }
    catch (cause) {
      setError(problem(cause));
      if (cause instanceof RequestError && [403, 404, 409, 423].includes(cause.status)) setResult(undefined);
    } finally { setBusy(false); }
  }

  if (!result) return <p role="status" className="text-sm">{error || "Checking evidence..."}</p>;
  return <VerdictResult row={row} onReview={onReview} result={result} busy={busy} error={error} run={run}/>;
}

export function VerdictResult({ row, onReview, result, busy, error, run }: PanelProps & {
  result: Verdict; busy: boolean; error: string; run: (useAI: boolean) => void;
}) {
  if (Date.parse(result.atVersion) !== Date.parse(row.updated) || result.revision !== (row.revision || ""))
    return <p role="alert">This evidence changed. Refresh the vault to see its current verdict.</p>;
  const label = result.verdict[0].toUpperCase() + result.verdict.slice(1);
  return <section aria-label="Evidence sufficiency" aria-busy={busy}
    className="grid min-w-0 gap-3 rounded-lg border border-border bg-card p-4 text-sm [overflow-wrap:anywhere]">
    <div aria-live="polite" className="grid gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="!m-0 !text-sm font-semibold">Evidence sufficiency</h4>
        <StatusChip label={label} tone={result.verdict === "sufficient" ? "success" : result.verdict === "partial" ? "warning" : "danger"}/>
        <strong className="tabular-nums">{result.score}/100</strong>
      </div>
      <p className="!m-0">{result.advisory}</p>
      <p className="!m-0 text-xs text-muted-foreground">{result.stored
        ? "Saved " + new Date(result.assessedAt).toLocaleString() : "Automatic check, unsaved"}</p>
    </div>
    {(["blocker", "major", "minor"] as const).map(level => {
      const items = result.findings.filter(f => f.severity === level);
      return items.length > 0 && <div key={level} className="grid gap-2 border-t border-border pt-2">
        <strong className="text-xs uppercase tracking-wide">{level} ({items.length})</strong>
        {items.map((item, index) => <div className="grid gap-1" key={index}>
          <strong>{item.source === "ai" && "AI suggestion · "}{item.title}</strong>
          <span>{item.why}</span>
          <span><strong>How to fix it</strong> {item.fix}</span>
        </div>)}
      </div>;
    })}
    {!!result.satisfies.length && <div>
      <strong>What this supports</strong>
      <ul className="!m-0 list-disc pl-5">{result.satisfies.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </div>}
    <div className="grid gap-1 text-xs text-muted-foreground">
      <span>{result.basis === "content" ? "Metadata and file content" : "Metadata only"}. {result.basisReason}</span>
      <span>AI: {result.ai.used ? result.ai.provider + " (" + result.ai.model + ")" : "Not used: " + result.ai.reason}</span>
    </div>
    {onReview && <div className="grid gap-2">
      <p className="!m-0 text-xs">Running a check replaces the saved advisory. AI sends metadata and, if enabled, redacted text to your configured provider.</p>
      <div className="flex flex-wrap gap-2">
        <RowButton disabled={busy} onClick={() => void run(false)}>Save rubric check</RowButton>
        {result.verdict !== "missing" && <RowButton disabled={busy} onClick={() => void run(true)}>Check with AI</RowButton>}
      </div>
      {busy && <span role="status">Assessing evidence...</span>}
      {error && <span role="alert">{error}</span>}
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
      <span><strong>Human review</strong> {row.decision || row.reviewState || "Unreviewed"}</span>
      {onReview && String(row.reviewLocked) !== "true" &&
        <RowButton primary disabled={busy} onClick={onReview}>{row.decision ? "Edit human review" : "Start human review"}</RowButton>}
    </div>
  </section>;
}
