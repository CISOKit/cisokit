import { useState } from "react";
import { CalendarDays, ShieldCheck, Shuffle } from "lucide-react";
import { formatDay } from "@/lib/format";
import { AuditorRequestList, requestStatus, type AuditorRequestListProps } from "./AuditorRequestList";

const statuses = ["Open", "Submitted", "Accepted", "Returned"] as const;

export interface AuditorShellProps extends Omit<AuditorRequestListProps, "onCreate" | "statusFilter" | "auditTitles"> {
  audit: {
    id: string; title: string; "Period start"?: string; "Period end"?: string;
    draw?: { seed: string; population: number; mode?: string };
  };
  onSignOut?: () => void;
}

function downloadHref(row: AuditorShellProps["rows"][number]) {
  if (!row.file && !row.objectId) return undefined;
  return typeof row.id === "string" ? "/api/auditor/" + encodeURIComponent(row.id) + "/file" : undefined;
}

/** "Jan 1, 2026 to Dec 31, 2026", one side when only one date is set, or "Period not set". */
export function reviewPeriod(start?: string, end?: string) {
  const from = formatDay(start, "");
  const to = formatDay(end, "");
  if (from && to) return from + " to " + to;
  if (from) return "From " + from;
  if (to) return "Through " + to;
  return "Period not set";
}

export function AuditorShell({ audit, rows, onSignOut, ...thread }: AuditorShellProps) {
  const scoped = rows.filter(row => row.Audit === audit.id);
  const [chosen, select] = useState<typeof statuses[number] | null>(null);
  // Open first, but never land on an empty tab when another status has requests.
  const selected = chosen ?? statuses.find(status => scoped.some(row => requestStatus(row) === status)) ?? "Open";
  const draw = audit.draw;
  const count = (status: typeof statuses[number]) => scoped.filter(row => requestStatus(row) === status).length;
  const done = count("Submitted") + count("Accepted");
  const progress = scoped.length ? Math.round((100 * done) / scoped.length) : 0;
  return <main data-auditor-portal="" className="mx-auto w-full max-w-6xl flex-1 space-y-6 p-5 text-foreground sm:px-10 sm:py-8">
    <header className="flex items-center justify-between gap-4 border-b border-border pb-4">
      <span className="inline-flex items-center gap-2 font-semibold text-ink-primary">
        <ShieldCheck size={20} className="text-primary" aria-hidden="true"/>CISOKit
      </span>
      {onSignOut && <button type="button" onClick={onSignOut}
        className="rounded-lg border border-border-strong bg-card px-3 py-1.5 text-sm font-semibold hover:bg-surface">Sign out</button>}
    </header>
    <section className="grid gap-4 rounded-2xl border border-border bg-card p-6 shadow-sm lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
      <div className="grid gap-2">
        <h1 data-page-header="" className="grid gap-1">
          <span className="text-sm font-semibold uppercase tracking-wide text-primary">Auditor Portal</span>
          <span className="text-3xl font-semibold leading-tight text-ink-primary">{audit.title}</span>
        </h1>
        <p className="inline-flex items-center gap-2 text-muted-foreground" data-review-period="">
          <CalendarDays size={16} aria-hidden="true"/>Review period: {reviewPeriod(audit["Period start"], audit["Period end"])}
        </p>
        <div className="mt-2 grid max-w-md gap-1">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{done} of {scoped.length} requests answered</span><span className="tabular-nums">{progress}%</span>
          </div>
          <div role="progressbar" aria-label="Requests answered" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}
            className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-success" style={{ width: progress + "%" }}/>
          </div>
        </div>
      </div>
      <section aria-labelledby="sample-draw-title" className="min-w-0 rounded-xl border border-border bg-surface p-4 text-sm lg:min-w-72">
        <h2 id="sample-draw-title" className="inline-flex items-center gap-2 font-semibold"><Shuffle size={16} aria-hidden="true"/>Sample draw</h2>
        {draw ? <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Population</dt>
          <dd className="font-semibold tabular-nums">{draw.population} {draw.mode === "tickets" ? "tickets" : draw.mode === "requests" ? "mapping receipts" : "evidence items"}</dd>
          <dt className="text-muted-foreground">Seed</dt>
          <dd><code className="break-all text-xs">{draw.seed}</code></dd>
        </dl> : <p className="mt-2 text-muted-foreground">No sample recorded.</p>}
      </section>
    </section>
    <div role="group" aria-label="Request status" className="flex flex-wrap gap-1 border-b border-border">
      {statuses.map(status => <button type="button" key={status} aria-pressed={status === selected}
        className="-mb-px inline-flex items-center gap-2 border-b-2 border-transparent px-4 py-3 text-sm text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:font-semibold aria-pressed:text-foreground"
        onClick={() => select(status)}>{status}{" "}
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums">{count(status)}</span>
      </button>)}
    </div>
    <AuditorRequestList fileHref={downloadHref} receiptHref={downloadHref} {...thread} auditTitles={{[audit.id]: audit.title}} statusFilter={false}
      rows={scoped.filter(row => requestStatus(row) === selected)}/>
  </main>;
}

export default AuditorShell;
