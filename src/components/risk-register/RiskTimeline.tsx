import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { formatDateTime } from "@/lib/format";
import { historyLabel } from "@/lib/risk-register/drilldown";
import { riskGet } from "@/selfhost/uplift/risk-register/client";

export interface TimelineEntry {
  when: string; actor: string; action: string; note?: string; detail?: string;
  changes: { field: string; from: string; to: string }[];
}

const LABELS: Record<string, string> = {
  review: "Review recorded", complete: "Completion recorded", close: "Closed", reopen: "Reopened", accept: "Acceptance approved",
  "remediation-added": "Remediation added", "remediation-closed": "Remediation closed",
  "remediation-verified": "Remediation verified", "remediation-rejected": "Remediation rejected",
};
const FIELD_LABELS: Record<string, string> = { title: "Title" };
const short = (value: string) => value.length > 80 ? value.slice(0, 77) + "..." : value;

export function normalizeTimeline(input: unknown): TimelineEntry[] {
  if (!Array.isArray(input)) return [];
  return input.filter((e): e is TimelineEntry => !!e && typeof e === "object" && typeof e.when === "string" && typeof e.action === "string")
    .map(e => ({ ...e, actor: typeof e.actor === "string" && e.actor ? e.actor : "System",
      changes: Array.isArray(e.changes) ? e.changes.filter(c => c && typeof c.field === "string") : [] }));
}

/**
 * Field level change history for one risk from GET /api/risks/:id/timeline:
 * who changed what, review notes, closure reasons and remediation steps.
 */
export function RiskTimeline({ id, load = (rid: string) => riskGet("risks/" + encodeURIComponent(rid) + "/timeline") }: {
  id: string; load?: (id: string) => Promise<unknown>;
}) {
  const [state, setState] = useState<TimelineEntry[] | "loading" | "unavailable">("loading");
  useEffect(() => {
    let live = true;
    setState("loading");
    load(id).then(rows => { if (live) setState(normalizeTimeline(rows)); }).catch(() => { if (live) setState("unavailable"); });
    return () => { live = false; };
  }, [id, load]);
  return <section aria-label="Risk history" data-risk-history={typeof state === "string" ? state : state.length} className="grid gap-2">
    <h3 className="!m-0 inline-flex items-center gap-1.5 !text-sm !font-semibold"><History size={14} aria-hidden="true"/>History</h3>
    {state === "loading" && <p role="status" className="!m-0 text-sm text-muted-foreground">Loading changes...</p>}
    {state === "unavailable" && <p role="status" className="!m-0 text-sm text-muted-foreground">Change history is not available. Reopen the risk to retry.</p>}
    {Array.isArray(state) && (state.length ? <ol className="!m-0 grid list-none gap-0 border-l border-border !p-0">
      {state.slice(0, 50).map((entry, index) => <li key={entry.when + index} className="relative grid gap-0.5 py-1.5 pl-4" data-timeline-action={entry.action}>
        <span aria-hidden="true" className="absolute -left-[5px] top-3 size-2.5 rounded-full border-2 border-card bg-primary"/>
        <span className="text-sm font-medium">{LABELS[entry.action] || historyLabel(entry.action)}{entry.detail ? ": " + entry.detail : ""}</span>
        <span className="text-xs text-muted-foreground">{formatDateTime(entry.when, entry.when)} by {entry.actor}</span>
        {entry.note && <span className="text-sm">{entry.note}</span>}
        {entry.changes.length > 0 && <ul className="!m-0 grid list-none gap-0.5 !p-0 text-xs">
          {entry.changes.slice(0, 12).map(c => <li key={c.field}>
            <span className="font-semibold">{FIELD_LABELS[c.field] || c.field}</span>{" "}
            <span className="text-muted-foreground">{c.from ? short(c.from) : "empty"}</span>{" to "}{c.to ? short(c.to) : "empty"}
          </li>)}
        </ul>}
      </li>)}
    </ol> : <p className="!m-0 text-sm text-muted-foreground">No recorded changes yet.</p>)}
  </section>;
}

export default RiskTimeline;
