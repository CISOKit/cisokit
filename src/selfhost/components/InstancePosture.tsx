import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { StatusChip } from "./StatusChip";

type Check = { id: string; label: string; category: string; status: "pass" | "warn" | "fail" | "na"; remediation: string; passText: string };
type Posture = { status: "pass" | "warn" | "fail"; checkedAt: string; checks: Check[]; summary: Record<"pass" | "warn" | "fail", number> };
export function InstancePosture() {
  const [data, setData] = useState<Posture | null>(null);
  const [filter,setFilter] = useState("");
  const visible = data?.checks.filter(c => !filter || c.status === filter) ?? [];
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const refresh = useCallback(async () => {
    setLoading(true); setError(false);
    try { setData(await api<Posture>("admin/instance-posture")); } catch { setError(true); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <section aria-labelledby="posture-title" className="grid gap-4">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="posture-title">Instance Security &amp; Lockdown</h2><p>Review configuration and take the recommended steps before admitting staff.</p></div><button type="button" onClick={() => void refresh()} disabled={loading}>{loading ? "Checking..." : "Refresh"}</button></div>
    {error && <p role="alert">Could not load the security posture. Check your connection and try again.</p>}
    {loading && !data && <p role="status">Checking instance security...</p>}
    {data && <div className="grid gap-4" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        {/* The overall result opens the checks behind it: failures first, then reviews. A ready instance shows every check. */}
        <button className="metric-count" type="button" data-posture-overall={data.status}
          aria-pressed={data.status !== "pass" && filter === data.status}
          title={data.status === "pass" ? "Show all checks" : "Show the checks behind this result"}
          onClick={() => setFilter(data.status === "pass" || filter === data.status ? "" : data.status)}>
          <StatusChip label={{fail:"Action required",warn:"Review recommended",pass:"Ready"}[data.status]} tone={{fail:"danger",warn:"warning",pass:"success"}[data.status] as "danger" | "warning" | "success"}/>
        </button>
        {([["fail","failed","danger"],["warn","need review","warning"],["pass","passed","success"]] as const).map(([key,label,tone]) =>
          <button key={key} className="metric-count" type="button" aria-pressed={filter === key}
            title={filter === key ? "Show all checks" : "Filter checks by this result"} onClick={() => setFilter(filter === key ? "" : key)}>
            <StatusChip label={data.summary[key] + " " + label} tone={tone}/>
          </button>)}</div>
      {!visible.length && <p>No matching checks. <button onClick={() => setFilter("")}>Show all</button></p>}
      <p>Checked {new Date(data.checkedAt).toLocaleString()}.</p>
      {[...new Set(visible.map(check => check.category))].map(category => <section key={category} className="grid gap-3"><h3>{category}</h3><ul className="grid gap-3">{visible.filter(check => check.category === category).sort((a,b) => ["fail","warn","pass","na"].indexOf(a.status) - ["fail","warn","pass","na"].indexOf(b.status)).map(check => <li key={check.id} className="rounded-lg border border-border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{check.label}</strong><StatusChip label={{pass:"Pass",warn:"Review",fail:"Fail",na:"Not applicable"}[check.status]} tone={{pass:"success",warn:"warning",fail:"danger",na:"neutral"}[check.status] as "success" | "warning" | "danger" | "neutral"}/></div><p className="mt-2 text-sm text-muted-foreground">{check.status === "pass" ? check.passText : check.status === "na" ? "Not applicable to this configuration." : check.remediation}</p><code className="text-xs">{check.id}</code></li>)}</ul></section>)}
    </div>}
  </section>;
}
