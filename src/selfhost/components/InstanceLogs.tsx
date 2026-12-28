import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { StatusChip } from "./StatusChip";

type Entry = { id: string; timestamp: string; level: "info" | "warn" | "error"; kind: string; actor: string | null; actorRole: string; action: string; status: number; durationMs: number; requestId: string; summary: string; route: string; detail?: string; count?: number };
export function InstanceLogs() {
  const [kind, setKind] = useState("all");
  const [level, setLevel] = useState("all");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Entry[]>([]);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [copied, setCopied] = useState("");
  const copy = async (value: string) => {
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(value);
      else { const input = document.createElement("textarea"); input.value = value; document.body.appendChild(input); input.select(); if (!document.execCommand("copy")) throw new Error("Copy failed"); input.remove(); }
      setCopied(value);
    } catch { setCopied(""); }
  };
  const download = async () => {
    setDownloadError(false); setDownloading(true);
    try {
      const response = await fetch("/api/admin/diagnostics-bundle");
      if (!response.ok) throw new Error("Download failed");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a"); link.href = url; link.download = "cisokit-diagnostics.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setDownloadError(true); } finally { setDownloading(false); }
  };
  const refresh = useCallback(async () => {
    setLoading(true); setError(false);
    try { setRows(await api<Entry[]>(`admin/logs?${new URLSearchParams({ kind, level, q: query })}`)); }
    catch { setError(true); } finally { setLoading(false); }
  }, [kind, level, query]);
  useEffect(() => { const timer = setTimeout(() => void refresh(), 300); return () => clearTimeout(timer); }, [refresh]);
  return <section aria-labelledby="logs-title" className="grid gap-4">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="logs-title">Logs &amp; Troubleshooting</h2><p>Review recent activity and errors, or download a diagnostics bundle.</p></div><button type="button" className="rounded-md bg-primary px-4 py-2 text-primary-foreground" disabled={downloading} onClick={() => void download()}>{downloading ? "Downloading..." : "Download Diagnostics Bundle"}</button></div>
    <div className="flex flex-wrap items-end gap-3">
      <label>Kind <select value={kind} onChange={event => setKind(event.target.value)}><option value="all">All</option><option value="activity">Activity</option><option value="error">Errors</option></select></label>
      <label>Severity <select value={level} onChange={event => setLevel(event.target.value)}><option value="all">All</option><option value="info">Info</option><option value="warn">Warning</option><option value="error">Error</option></select></label>
      <label>Search <input value={query} maxLength={200} onChange={event => setQuery(event.target.value)} placeholder="Request ID, actor, or action" /></label>
      <button type="button" onClick={() => void refresh()} disabled={loading}>{loading ? "Loading..." : "Refresh"}</button>
    </div>
    {downloadError && <p role="alert">Could not download the diagnostics bundle.</p>}
    {error && <p role="alert">Could not load logs. Check your connection and try again.</p>}
    {!error && !loading && rows.length === 0 && <p>No matching log entries.</p>}
    <p aria-live="polite">{loading ? "Loading logs..." : `Showing ${rows.length} entries`}</p>
    <p>Search covers the latest 500 entries and recent anonymous aggregates.</p>
    <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{["Time", "Level", "Kind", "Actor", "Action", "Status", "Duration", "Request ID"].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.id} className="border-t border-border"><td className="p-2">{new Date(row.timestamp).toLocaleString()}</td><td className="p-2"><button type="button" className="metric-count" data-log-level={row.level} aria-pressed={level === row.level}
      title={level === row.level ? "Show every severity" : "Show only " + row.level + " entries"}
      aria-label={(level === row.level ? "Show every severity. Current: " : "Show only entries with severity ") + row.level}
      onClick={() => setLevel(level === row.level ? "all" : row.level)}>
      <StatusChip label={row.level} tone={row.level === "error" ? "danger" : row.level === "warn" ? "warning" : "neutral"}/></button></td><td className="p-2">{row.kind}</td><td className="p-2">{row.actor || row.actorRole}</td><td className="p-2">{row.action}<details><summary>Safe details</summary><p>{row.summary}{row.count ? ` (${row.count})` : ""}</p><p>{row.route}</p>{row.detail && <pre className="whitespace-pre-wrap">{row.detail}</pre>}</details></td><td className="p-2">{row.status || "n/a"}</td><td className="p-2">{row.durationMs == null ? "n/a" : `${row.durationMs} ms`}</td><td className="p-2">{row.requestId || "n/a"} {row.requestId && <button type="button" onClick={() => void copy(row.requestId)} aria-label={`Copy request ID ${row.requestId}`}>{copied === row.requestId ? "Copied" : "Copy"}</button>}</td></tr>)}</tbody></table></div>
  </section>;
}
