/**
 * External auditor workspace for the selected engagement.
 * The summary covers the full assignment even when the review queue is filtered.
 */
import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { downloadCsv } from "@/lib/csv-cell";
import { formatDay } from "@/lib/format";
import type { DiscussionProps } from "@/components/auditor/Discussion";
import type { AuditorRow } from "@/lib/auditor-portal/requests";
import { filterRequests, headings, reviewCounts, pbcCsv, pbcSummary, statuses, type Filter } from "@/lib/auditor-portal/review";
import { AuditorRequestList } from "./AuditorRequestList";

export interface AuditorShellProps extends DiscussionProps {
  audit: {
    id: string; title: string; "Period start"?: string; "Period end"?: string;
    scope?: string; control?: string; requirements?: string[]; closed?: boolean;
    samples?: { id:string; seed:string; population:number; mode:string; size:number; populationSha256:string }[];
  };
  rows: AuditorRow[];
  initialId?: string;
  onSignOut?: () => void;
}

export function reviewPeriod(start?: string, end?: string) {
  const from = formatDay(start, "");
  const to = formatDay(end, "");
  if (from && to) return from + " to " + to;
  if (from) return "From " + from;
  if (to) return "Through " + to;
  return "Period not set";
}

const colors = {Submitted:"bg-status-info", Open:"bg-border-strong", Returned:"bg-status-warning", Accepted:"bg-status-success"};

export function AuditorShell({ audit, rows, onSignOut, onReview, initialId }: AuditorShellProps) {
  const [order] = useState(() => new Map(rows.map((row,i) => [row.id,i])));
  const scoped = rows.filter(row => audit.id && row.Audit === audit.id)
    .sort((a,b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
    .map(row => audit.closed ? {...row, auditClosed:true} : row);
  const {counts, files, receipts} = reviewCounts(scoped);
  const pending = counts["Needs my review"];
  const [filter, select] = useState<Filter>(() => pending && !scoped.some(r => r.id === initialId) ? "Needs my review" : "All");
  const [query, search] = useState("");
  const [busy, setBusy] = useState(false);
  const filtered = filterRequests(scoped, filter, query);
  const buckets = statuses.map(status => ({status, count:counts[status]}));
  const done = counts.Submitted + counts.Accepted;
  const filters: Filter[] = ["All", "Needs my review", ...statuses];
  return <main data-auditor-portal="" className="mx-auto w-full min-w-0 max-w-7xl flex-1 p-3 text-foreground [overflow-wrap:anywhere] sm:p-6">
    <div className="grid min-w-0 gap-4 print:hidden">
      <header className="flex items-center justify-between gap-2 border-b pb-3 text-sm">
        <span className="inline-flex items-center gap-2 font-semibold"><ShieldCheck size={20} aria-hidden="true"/>CISOKit Auditor Portal</span>
        {onSignOut && <button onClick={onSignOut}>Sign out</button>}
      </header>
      <section className="grid min-w-0 gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-semibold">{audit.title}{audit.closed && " (closed)"}</h1>
          {!!scoped.length && <div className="flex flex-wrap gap-2 text-sm">
            <button disabled={busy} onClick={() => downloadCsv(pbcCsv(audit, scoped), "pbc-summary.csv")}>Download PBC CSV</button>
            <button disabled={busy} onClick={() => window.print()}>Print PBC summary</button>
          </div>}
        </div>
        <p className="text-sm">Review period: {reviewPeriod(audit["Period start"],audit["Period end"])}</p>
        <p className="whitespace-pre-wrap text-sm">Scope: {audit.scope || "Not recorded"}</p>
        {!!audit.samples?.length && <div className="grid gap-1 text-sm">
          {audit.samples.map(s => <details key={s.id} className="rounded-lg bg-card p-2">
            <summary className="cursor-pointer">Recorded sample of {s.size} from <span>{s.population} {s.mode === "tickets" ? "tickets" : s.mode === "requests" ? "mapping receipts" : "evidence items"}</span></summary>
            <p>Seed <code>{s.seed}</code></p><p>Population SHA-256 <code tabIndex={0} title="Fingerprint of the records available when this sample was drawn">{s.populationSha256}</code></p>
          </details>)}
        </div>}
        <div className="mt-1 flex flex-wrap justify-between gap-1 text-sm">
          <span className="font-semibold">{pending ? "Needs my review: "+pending : audit.closed ? "Review closed" : "Review queue clear"}</span>
          <span>{done} of {scoped.length} requests answered</span>
          <span>{files} sealed files · {receipts} mapping receipts</span>
        </div>
        <div role="group" aria-label={buckets.map(b => b.status + " " + b.count).join(", ")}
          className="flex h-6 rounded-full bg-muted">
          {buckets.map(({status,count}) => count > 0 && <button key={status} type="button" disabled={busy}
            title={"Show " + count + " requests with status " + status} aria-label={"Filter by " + status + " (" + count + ")"}
            onClick={() => {select(status); search("");}} className={"portal-segment " + colors[status]} style={{flex:count}}/>)}
        </div>
      </section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Request status" className="flex flex-wrap gap-1 text-sm">
          {filters.map(name => <button key={name} disabled={busy} aria-pressed={filter === name}
            className="inline-flex items-center gap-2 !rounded-full aria-pressed:border-primary aria-pressed:bg-surface aria-pressed:font-semibold"
            onClick={() => select(name)}>
            {name !== "All" && <span aria-hidden="true" className={"size-2 rounded-full " + colors[name === "Needs my review" ? "Submitted" : name]}/>}
            {name} {counts[name]}
          </button>)}
        </div>
        <input type="search" disabled={busy} aria-label="Search requests" placeholder="Search requests" value={query}
          onChange={e => search(e.target.value)} className="w-full min-w-0 rounded-lg border border-input bg-card px-3 py-2 text-sm sm:w-64"/>
      </div>
      <p role="status" className="sr-only">{filtered.length} matching requests</p>
      <AuditorRequestList emptyMessage={!audit.id ? "Ask the audit lead to check your assignment or invitation."
        : !scoped.length ? "No requests assigned yet." : query.trim() ? "No requests match this search and filter."
        : filter === "Needs my review" ? "No requests need your review." : "No requests in this view."}
        rows={filtered} audit={audit} initialId={initialId} busy={busy} setBusy={setBusy}
        onReview={onReview} reset={() => {select("All"); search("");}} hasRequests={!!scoped.length}/>
    </div>
    <div className="hidden print:block">
      <h1 className="text-xl font-bold">{audit.title} · PBC summary</h1>
      <p>{reviewPeriod(audit["Period start"],audit["Period end"])} · {files} sealed files · {receipts} mapping receipts</p>
      <table className="mt-4 w-full table-fixed text-left text-xs">
        <thead><tr>{headings.slice(3).map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead>
        <tbody>{pbcSummary(audit,scoped).map((cells,i) => <tr key={i}>
          {cells.slice(3).map((value,j) => <td className="border-t py-2 pr-2 align-top" key={j}>{value || "None"}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </main>;
}

export default AuditorShell;
