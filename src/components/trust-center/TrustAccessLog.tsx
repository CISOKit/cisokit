import { useState } from "react";
import { ArrowDown, ArrowUp, Download, History } from "lucide-react";
import { formatDateTime } from "@/lib/format";
import { csvDocument, downloadCsv } from "@/lib/csv-cell";
import { READINESS_DISCLAIMER } from "@/lib/hosting-copy";
import { accessLog, type AccessLogEntry, type TrustRow } from "@/lib/trust-center/access";

/** Entries per action label, in first seen order. */
export function logCounts(entries: AccessLogEntry[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const e of entries) counts.set(e.action, (counts.get(e.action) ?? 0) + 1);
  return [...counts];
}

/** Views and downloads per record, most active first. */
export function recordActivity(entries: AccessLogEntry[], limit = 5): { record: string; views: number; downloads: number }[] {
  const rows = new Map<string, { record: string; views: number; downloads: number }>();
  for (const e of entries) {
    if (e.action !== "Viewed statement" && e.action !== "Downloaded statement") continue;
    const row = rows.get(e.record) ?? { record: e.record, views: 0, downloads: 0 };
    if (e.action === "Viewed statement") row.views += 1;
    else row.downloads += 1;
    rows.set(e.record, row);
  }
  return [...rows.values()].sort((a, b) => b.views + b.downloads - (a.views + a.downloads) || a.record.localeCompare(b.record)).slice(0, limit);
}

const CHIP = "!inline-flex !w-auto !items-center !gap-2 !rounded-full !border !px-3 !py-1 !text-xs !font-semibold whitespace-nowrap ";

/**
 * Who did what, to which Trust Center record, and when. Covers views,
 * downloads, NDA acknowledgements, approvals, denials and revocations.
 * Count chips filter by action, the When column sorts, and the shown rows export as CSV.
 */
export function TrustAccessLog({
  events,
  titles,
  limit = 50,
}: {
  events: TrustRow[];
  /** Record id to display title, for statements and requests. */
  titles?: Record<string, string>;
  limit?: number;
}) {
  const [action, setAction] = useState("");
  const [dir, setDir] = useState<"desc" | "asc">("desc");
  const entries = accessLog(events, titles);
  if (!entries.length) return (
    <div data-trust-log-empty="" className="flex items-start gap-3 rounded-lg border border-dashed border-border-strong/60 bg-surface/60 px-4 py-4">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-card ring-1 ring-border" aria-hidden="true">
        <History size={16} className="text-primary"/>
      </span>
      <div className="grid gap-0.5">
        <p className="!m-0 text-sm font-semibold">No Trust Center activity recorded yet.</p>
        <p className="!m-0 text-sm text-muted-foreground">Views, downloads, agreements and access decisions appear here with who acted and when.</p>
      </div>
    </div>
  );
  const counts = logCounts(entries);
  const filtered = action ? entries.filter(e => e.action === action) : entries;
  const sorted = dir === "desc" ? filtered : [...filtered].reverse();
  const shown = sorted.slice(0, limit);
  const top = recordActivity(entries);
  const exportCsv = () => downloadCsv(csvDocument([
    ["When", "Who", "Action", "Record"],
    ...sorted.map(e => [e.when, e.who, e.action, e.record]),
    [],
    ["Notice", READINESS_DISCLAIMER],
  ]), "trust-center-access-log");
  return (
    <div className="grid gap-3" data-trust-log-panel={entries.length}>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Filter by action" className="flex flex-wrap gap-1.5">
          {([["", entries.length], ...counts] as [string, number][]).map(([label, n]) => {
            const active = label === action;
            return <button key={label || "all"} type="button" aria-pressed={active} data-trust-log-count={label || "All"}
              onClick={() => setAction(label)}
              className={CHIP + (active ? "!border-primary !bg-primary !text-primary-foreground" : "!border-border !bg-card !text-foreground hover:!border-border-strong")}>
              {label || "All activity"}<span className={"tabular-nums " + (active ? "opacity-80" : "text-muted-foreground")}>{n}</span>
            </button>;
          })}
        </div>
        <button type="button" onClick={exportCsv}
          className="ml-auto !inline-flex !w-auto items-center gap-1.5 !rounded-md !border !border-border !bg-card !px-3 !py-1.5 !text-sm !font-semibold">
          <Download size={14} aria-hidden="true"/>Export CSV
        </button>
      </div>
      {top.length > 0 && <p className="!m-0 text-sm text-muted-foreground" data-trust-record-activity="">
        Most read: {top.map(t => t.record + " (" + t.views + (t.views === 1 ? " view" : " views") +
          (t.downloads ? ", " + t.downloads + (t.downloads === 1 ? " download" : " downloads") : "") + ")").join("; ")}.
      </p>}
      <div role="region" aria-label="Trust Center access log" tabIndex={0} className="relative overflow-x-auto rounded-xl border border-border bg-card">
        <table data-slot="table" data-trust-log="" className="record-table w-full border-separate border-spacing-0 text-left text-sm">
          <caption className="sr-only">Trust Center access log</caption>
          <thead className="bg-surface text-xs uppercase tracking-wide text-muted-foreground">
            <tr className="[&>th]:border-b [&>th]:border-border [&>th]:px-4 [&>th]:py-2.5 [&>th]:font-semibold">
              <th scope="col" aria-sort={dir === "desc" ? "descending" : "ascending"}>
                <button type="button" onClick={() => setDir(d => d === "desc" ? "asc" : "desc")}
                  className="!inline-flex !w-auto items-center gap-1 !border-0 !bg-transparent !p-0 !text-xs !font-semibold uppercase tracking-wide !text-muted-foreground">
                  When{dir === "desc" ? <ArrowDown size={12} aria-hidden="true"/> : <ArrowUp size={12} aria-hidden="true"/>}
                </button>
              </th>
              <th scope="col">Who</th>
              <th scope="col">Action</th>
              <th scope="col">Record</th>
            </tr>
          </thead>
          <tbody className="[&_td]:border-b [&_td]:border-border/70 [&_td]:px-4 [&_td]:py-2.5">
            {shown.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap tabular-nums">{formatDateTime(e.when, "Not recorded")}</td>
                <td className="[overflow-wrap:anywhere]">{e.who}</td>
                <td>{e.action}</td>
                <td className="[overflow-wrap:anywhere]">{e.record}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="!m-0 text-xs text-muted-foreground">
        Showing {shown.length} of {filtered.length} {filtered.length === 1 ? "entry" : "entries"}{action ? " for " + action.toLowerCase() : ""}.
        {filtered.length > shown.length ? " Export CSV for the full list." : ""}
      </p>
    </div>
  );
}

export default TrustAccessLog;
