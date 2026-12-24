import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { StatusChip } from "./StatusChip";

type Check = { id: string; label: string; category: string; status: "pass" | "warn" | "fail" | "na"; remediation: string; passText: string };
type Posture = { status: "pass" | "warn" | "fail"; checkedAt: string; checks: Check[]; summary: Record<"pass" | "warn" | "fail", number> };
export function InstancePosture() {
  const [data, setData] = useState<Posture | null>(null);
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
      <div className="flex flex-wrap items-center gap-2"><StatusChip label={{fail:"Action required",warn:"Review recommended",pass:"Ready"}[data.status]} tone={{fail:"danger",warn:"warning",pass:"success"}[data.status] as "danger" | "warning" | "success"}/>
        <StatusChip label={`${data.summary.fail} failed`} tone="danger"/><StatusChip label={`${data.summary.warn} need review`} tone="warning"/><StatusChip label={`${data.summary.pass} passed`} tone="success"/></div>
      <p>Checked {new Date(data.checkedAt).toLocaleString()}.</p>
      {[...new Set(data.checks.map(check => check.category))].map(category => <section key={category} className="grid gap-3"><h3>{category}</h3><ul className="grid gap-3">{data.checks.filter(check => check.category === category).sort((a,b) => ["fail","warn","pass","na"].indexOf(a.status) - ["fail","warn","pass","na"].indexOf(b.status)).map(check => <li key={check.id} className="rounded-lg border border-border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{check.label}</strong><StatusChip label={{pass:"Pass",warn:"Review",fail:"Fail",na:"Not applicable"}[check.status]} tone={{pass:"success",warn:"warning",fail:"danger",na:"neutral"}[check.status] as "success" | "warning" | "danger" | "neutral"}/></div><p className="mt-2 text-sm text-muted-foreground">{check.status === "pass" ? check.passText : check.status === "na" ? "Not applicable to this configuration." : check.remediation}</p><code className="text-xs">{check.id}</code></li>)}</ul></section>)}
    </div>}
  </section>;
}
