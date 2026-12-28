import { useEffect, useState } from "react";
import { policyApi } from "./client";
import { auditCsv, type AuditRow } from "./exception-model";

const events = ["check_passed","check_failed","check_bypassed_via_exception","exception_granted","exception_renewed",
  "exception_revoked","exception_auto_expired"];
const label = (s: string) => s.replaceAll("_"," ");

function download(rows: AuditRow[], format: "csv" | "json") {
  const csv = format === "csv";
  const link = document.createElement("a");
  link.download = "policy-audit." + format;
  link.href = URL.createObjectURL(new Blob([csv ? auditCsv(rows) : JSON.stringify(rows,null,2)],
    {type: csv ? "text/csv;charset=utf-8" : "application/json"}));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),1000);
}

async function page(query: string, before: string, search: string, live: () => boolean) {
  const matches: AuditRow[] = [];
  let cursor = before;
  do {
    const params = new URLSearchParams(query);
    if (cursor) params.set("before",cursor);
    const batch = await policyApi<AuditRow[]>("policy-audit?" + params);
    cursor = batch.length === 500 ? batch[batch.length-1].id : "";
    matches.push(...batch.filter(r => !search || JSON.stringify(r).toLowerCase().includes(search.toLowerCase())));
  } while (live() && cursor && matches.length < 50);
  return {matches,cursor};
}

export function PolicyAudit() {
  const [rows,setRows] = useState<AuditRow[]>([]);
  const [event,setEvent] = useState("");
  const [decision,setDecision] = useState("");
  const [policy,setPolicy] = useState("");
  const [search,setSearch] = useState("");
  const [limit,setLimit] = useState(50);
  const [before,setBefore] = useState("");
  const [cursor,setCursor] = useState("");
  const [error,setError] = useState(false);
  const [loading,setLoading] = useState(true);
  const [exporting,setExporting] = useState(false);
  const query = new URLSearchParams({...event && {event},...decision && {decision},...policy && {policy}}).toString();
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(false);
    const timer = setTimeout(() => {
      void page(query,before,search,() => live).then(batch => {
        if (!live) return;
        setRows(old => before ? [...old,...batch.matches] : batch.matches);
        setCursor(batch.cursor);
        setLoading(false);
      }).catch(() => { if (live) { setError(true); setLoading(false); } });
    },250);
    return () => { live = false; clearTimeout(timer); };
  },[query,before,search]);
  function reset() {
    setBefore("");
    setCursor("");
    setRows([]);
    setLimit(50);
  }
  async function exportAll(format: "csv" | "json") {
    setExporting(true);
    try {
      const all = [...rows];
      let next = cursor;
      while (next) {
        const batch = await page(query,next,search,() => true);
        all.push(...batch.matches);
        next = batch.cursor;
      }
      download(all,format);
    } catch { setError(true); }
    finally { setExporting(false); }
  }
  return <section className="grid min-w-0 gap-3" aria-label="Policy-check audit log">
    <fieldset disabled={exporting} className="flex flex-wrap items-end gap-2">
      <label>Event type<select value={event} onChange={e => {reset(); setEvent(e.target.value);}}>
        <option value="">All events</option>{events.map(v => <option value={v} key={v}>{label(v)}</option>)}</select></label>
      <label>Decision<select value={decision} onChange={e => {reset(); setDecision(e.target.value);}}>
        <option value="">All decisions</option>{["pass","fail","excepted"].map(v => <option key={v}>{v}</option>)}</select></label>
      <label>Policy rule<input placeholder="Exact rule key" value={policy} maxLength={128}
        onChange={e => {reset(); setPolicy(e.target.value);}}/></label>
      <label>Search history<input type="search" value={search} onChange={e => {reset(); setSearch(e.target.value);}}/></label>
      {(["csv","json"] as const).map(format => <button type="button" className="!w-auto" key={format}
        disabled={loading || error || !rows.length} onClick={() => void exportAll(format)}>Export {format.toUpperCase()}</button>)}
    </fieldset>
    {error && <p role="alert">Could not load audit history. Refresh to try again.</p>}
    <p role="status">{exporting ? "Preparing export..." : loading ? "Loading audit history..." :
      "Showing " + Math.min(rows.length,limit) + " events. Exports include all matches."}</p>
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Audit events">
      <table className="w-full text-left text-sm"><thead><tr>{["Time","Event","Policy / subject","Decision","Actor","Details"].map(h =>
        <th key={h} scope="col" className="p-2">{h}</th>)}</tr></thead>
        <tbody>{rows.slice(0,limit).map(r => <tr key={r.id} className="border-t align-top [&>td]:p-2">
          <td>{new Date(r.created_at).toLocaleString()}</td><td>{label(r.event_type)}</td><td>{r.policy_key}<br/>{r.subject}</td>
          <td>{r.decision || "Lifecycle"}</td><td>{r.actor_label}</td>
          <td><details><summary>View details</summary><div className="max-w-sm break-words">{r.reason}
            {r.control_id && <p>Control {r.control_id}</p>}{r.exception_id && <p>Exception {r.exception_id}</p>}
            <pre className="whitespace-pre-wrap">{JSON.stringify(r.metadata,null,2)}</pre></div></details></td>
        </tr>)}</tbody>
      </table>
    </div>
    {(limit < rows.length || cursor) && <button type="button" disabled={loading || exporting || error} onClick={() => {
      if (limit >= rows.length) setBefore(cursor);
      setLimit(limit+50);
    }}>Show more events</button>}
  </section>;
}
