import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { formatDateTime } from "@/lib/format";
import { historyLabel, normalizeHistory, type HistoryEntry } from "@/lib/risk-register/drilldown";

type Loader = (id: string) => Promise<unknown>;

const defaultLoader: Loader = async id => {
  const response = await fetch("/api/history/risks/" + encodeURIComponent(id), { credentials: "same-origin" });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
};

/**
 * Change timeline for one risk from GET /api/history/risks/:id. When the host has no
 * history endpoint, or the role cannot read it, the panel says so instead of failing.
 */
export function RiskHistory({ id, load = defaultLoader, fallback }: { id: string; load?: Loader; fallback?: string }) {
  const [state, setState] = useState<HistoryEntry[] | "loading" | "unavailable">("loading");
  useEffect(() => {
    let live = true;
    setState("loading");
    load(id).then(rows => { if (live) setState(normalizeHistory(rows)); }).catch(() => { if (live) setState("unavailable"); });
    return () => { live = false; };
  }, [id, load]);
  return <section aria-label="Risk history" data-risk-history={typeof state === "string" ? state : state.length} className="grid gap-2">
    <h3 className="!m-0 inline-flex items-center gap-1.5 !text-sm !font-semibold"><History size={14} aria-hidden="true"/>History</h3>
    {state === "loading" && <p role="status" className="!m-0 text-sm text-muted-foreground">Loading changes...</p>}
    {state === "unavailable" && <p role="status" className="!m-0 text-sm text-muted-foreground">
      {fallback || "Change history is not available here. Reopen to retry or check the last update in the register."}
    </p>}
    {Array.isArray(state) && (state.length ? <ol className="!m-0 grid list-none gap-0 border-l border-border !p-0 pl-0">
      {state.slice(0, 20).map((entry, index) => <li key={entry.when + index} className="relative grid gap-0.5 py-1.5 pl-4">
        <span aria-hidden="true" className="absolute -left-[5px] top-3 size-2.5 rounded-full border-2 border-card bg-primary"/>
        <span className="text-sm font-medium">{historyLabel(entry.action)}</span>
        <span className="text-xs text-muted-foreground">{formatDateTime(entry.when, entry.when)} by {entry.actor}</span>
      </li>)}
    </ol> : <p className="!m-0 text-sm text-muted-foreground">No recorded changes yet.</p>)}
  </section>;
}

export default RiskHistory;
