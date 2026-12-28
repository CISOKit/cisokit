import { useEffect, useState, type FormEvent } from "react";
import { badgeVariants } from "@/components/ui/badge";
import { policyApi, PolicyProblem } from "./client";
import { timing, type Target, type ExceptionRow } from "./exception-model";
import { PolicyAudit } from "./PolicyAudit";

type Register = { targets: Target[]; exceptions: ExceptionRow[] };
type Edit = { action: "grant" | "renew" | "revoke"; row?: ExceptionRow };
const local = (date: string) => new Date(date).toLocaleString();
const filters = ["All","Active","Expiring soon","Pending","Expired","Revoked"];

export function ExceptionRegister({admin, data, now, onEdit}: {
  admin: boolean; data: Register; now: number; onEdit: (edit: Edit) => void;
}) {
  const [filter,setFilter] = useState("All");
  const rows = data.exceptions.map(row => ({row,...timing(row,now)}))
    .filter(t => filter === "All" || filter === t.status || (filter === "Expiring soon" && t.soon));
  return <>
    <div className="flex flex-wrap items-end gap-3">
      <label>Exception status<select value={filter} onChange={e => setFilter(e.target.value)}>
        {filters.map(v => <option key={v}>{v}</option>)}</select></label>
      {admin && <button type="button" className="!w-auto" onClick={() => onEdit({action:"grant"})}>Grant exception</button>}
    </div>
    <p className="text-sm text-muted-foreground">Expiring soon covers the next 7 days. Exceptions pause drift alerts for matching failures. Evidence retains the original result.</p>
    {!rows.length && <p>No matching exceptions.</p>}
    {rows.map(({row,status,soon,badge}) => <article key={row.id} className="grid gap-2 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2"><strong>{row.policy_key} / {row.subject}</strong>
        <span className={badgeVariants({variant:soon ? "warning" : status === "Active" ? "success" : "muted"})}>{badge}</span>
      </div>
      {row.control_id && <span>Control {data.targets.find(t => t.control_id === row.control_id)?.label || row.control_id}</span>}
      <span>{local(row.starts_at)} to {local(row.expires_at)}</span>
      <span>Owner {row.owner} · Approved by {row.approver} · Renewals {row.renewals}</span>
      <details><summary>Rationale and controls</summary><p>{row.rationale}</p><p>Compensating controls · {row.compensating_controls}</p>
        <p>Exception {row.id}</p></details>
      {row.revoked_at && <span>Revoked by {row.revoked_by} on {local(row.revoked_at)} · {row.revocation_reason}</span>}
      {admin && status !== "Revoked" && <div className="flex gap-2">
        <button type="button" className="!w-auto" onClick={() => onEdit({action:"renew",row})}>Renew</button>
        {status !== "Expired" && <button type="button" className="!w-auto" onClick={() => onEdit({action:"revoke",row})}>Revoke</button>}
      </div>}
    </article>)}
  </>;
}

export function PolicyExceptions({admin}: {admin: boolean}) {
  const [view,setView] = useState("");
  const [data,setData] = useState<Register>();
  const [edit,setEdit] = useState<Edit>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [revision,refresh] = useState(0);
  const [now,setNow] = useState(Date.now);
  useEffect(() => {
    if (view !== "exceptions") return;
    let live = true;
    const load = () => policyApi<Register>("policy-exceptions").then(d => {
      if (live) { setData(d); setNow(Date.now()); }
    }).catch(() => { if (live) setError("Could not load exceptions. Refresh to try again."); });
    void load();
    const timer = setInterval(load,60000);
    const tick = setInterval(() => setNow(Date.now()),1000);
    return () => { live = false; clearInterval(timer); clearInterval(tick); };
  },[view,revision]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edit || !data || busy) return;
    setBusy(true);
    setError("");
    const fields = new FormData(event.currentTarget);
    const date = (key: string) => fields.get(key) ? new Date(String(fields.get(key))).toISOString() : undefined;
    try {
      const target = data.targets.find(t => JSON.stringify([t.policy_key,t.control_id,t.subject]) === fields.get("target"));
      await policyApi("policy-exceptions/"+edit.action, {
        ...target,id:edit.row?.id,rationale:fields.get("rationale"),owner:fields.get("owner"),
        compensating_controls:fields.get("compensating_controls"),starts_at:date("starts_at"),
        expires_at:date("expires_at"),revocation_reason:fields.get("revocation_reason"),
      });
      setEdit(undefined);
      setData(undefined);
      setNotice("Exception " + ({grant:"granted",revoke:"revoked",renew:"renewed"})[edit.action] + ".");
      refresh(n => n+1);
    } catch (cause) {
      setError(cause instanceof PolicyProblem ? cause.message : "Could not save the exception. Refresh to check its status.");
    } finally { setBusy(false); }
  }
  return <section aria-label="Policy checks" className="grid min-w-0 gap-3 rounded-lg border p-3">
    <div className="flex flex-wrap gap-2">
      {["exceptions","audit"].map(key => <button type="button" disabled={busy} key={key} className="!w-auto" aria-expanded={view === key}
        onClick={() => { setView(view === key ? "" : key); setEdit(undefined); setError(""); setNotice(""); setData(undefined); }}>
        {key === "exceptions" ? "Policy exceptions" : "Policy-check audit log"}</button>)}
      {view && <button type="button" disabled={busy} className="!w-auto" onClick={() => { setError(""); refresh(n => n+1); }}>Refresh</button>}
    </div>
    {view === "audit" && <PolicyAudit key={revision}/>}
    {notice && <p role="status">{notice}</p>}
    {view === "exceptions" && !data && !error && <p role="status">Loading exceptions...</p>}
    {view === "exceptions" && data && (!edit ?
      <ExceptionRegister admin={admin} data={data} now={now} onEdit={value => { setEdit(value); setNotice(""); setError(""); }}/> :
      <form onSubmit={submit} className="grid gap-3 text-sm">
        <h3>{({grant:"Grant",renew:"Renew",revoke:"Revoke"})[edit.action]} exception {edit.row?.policy_key}</h3>
        {edit.row && <p>{edit.row.subject} · Current expiry {local(edit.row.expires_at)}</p>}
        {edit.action === "grant" && <>
          <label>Policy rule, control and subject<select name="target" required defaultValue="">
            <option value="">Select a check</option>{data.targets.map(t => {
              const value = JSON.stringify([t.policy_key,t.control_id,t.subject]);
              return <option key={value} value={value}>{t.policy_key} · {t.label} · {t.subject}</option>;
            })}</select></label>
          <label>Owner<input name="owner" required maxLength={2000}/></label>
          <label>Rationale<textarea name="rationale" required maxLength={2000}/></label>
          <label>Compensating controls<textarea name="compensating_controls" required maxLength={2000}/></label>
          <label>Start in local time (defaults to now)<input type="datetime-local" name="starts_at"/></label>
        </>}
        {edit.action === "revoke" ? <label>Revocation reason<textarea name="revocation_reason" required maxLength={2000}/></label>
          : <label>Expiry in local time (required, up to 365 days per term)<input type="datetime-local" name="expires_at" required/></label>}
        <div className="flex gap-2"><button type="submit" disabled={busy}>{busy ? "Saving..." : "Confirm " + edit.action}</button>
          <button type="button" disabled={busy} onClick={() => { setEdit(undefined); setError(""); }}>Cancel</button></div>
      </form>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}
