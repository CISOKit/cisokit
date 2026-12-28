import { useEffect, useState } from "react";
import { DataTable } from "@/components/ui/DataTable";
import { Drawer } from "@/components/ui/drawer";
import { RowButton } from "@/components/ui/empty-state";
import { StatusChip } from "../../components/StatusChip";
import { api, RequestError } from "../../api";

type Entry = {
  testId:string; collector:string; check:string; title:string; label:string; at:string;
  result:string; detail:string; digest:string; canAccept?:boolean;
  exception?:{state:string; expires:string};
  review?:{decision:string; actor:string; at:string; note:string; expires?:string; evidenceId?:string;
    exceptionId?:string; state?:string; resolution?:string; resolvedBy?:string};
};
type Queue = { pending:Entry[]; history:Entry[]; bound:number; collected:number };
const path = "connectors/reviews";
const date = (at:string) => new Date(at).toLocaleString();

export function ConnectorReviews({checks}:{checks:unknown[]}) {
  const [queue,setQueue] = useState<Queue>();
  const [history,setHistory] = useState(false);
  const [reload,setReload] = useState(0);
  const [selected,select] = useState<Entry>();
  const [error,setError] = useState("");
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const [decision,choose] = useState("");
  const [problem,setProblem] = useState("");

  useEffect(() => {
    let active = true;
    setError("");
    setQueue(undefined);
    api<Queue>(path).then(data => { if (active) setQueue(data); })
      .catch(() => { if (active) setError("Could not load connector reviews. Refresh to try again."); });
    return () => { active = false; };
  },[checks,reload]);

  async function save(row:Entry, fields:FormData) {
    setBusy(true);
    setProblem("");
    try {
      const target = row.review?.exceptionId ? "connectors/exceptions/" + row.review.exceptionId : path + "/" + row.testId;
      await api(target, {decision, digest:row.digest, note:fields.get("note"), expires:fields.get("expires")});
      setMessage(row.review ? "Exception decision recorded. The test result is unchanged."
        : decision === "Accept" ? "Verified evidence saved to the vault and linked to the test."
        : decision === "Reject" ? "Result rejected. The original test remains in history." : "Exception requested. Open Decisions to review the request.");
      select(undefined);
      setReload(v => v + 1);
    } catch (e) {
      setProblem(e instanceof RequestError && e.status === 409
        ? "The test or exception changed. Close this panel and refresh the queue."
        : "Could not confirm the decision. Check your access and refresh before retrying.");
    } finally { setBusy(false); }
  }

  const rows = history ? queue?.history : queue?.pending;
  return <section id="connector-reviews" className="my-5 space-y-3 border-y border-border py-4" aria-label="Connector evidence">
    <h3>Connector evidence</h3>
    <p>Review the latest automated result for each linked control. Accept a current pass to seal its summary in the Evidence Vault. Platform checks stay separate.</p>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" aria-pressed={!history} onClick={() => setHistory(false)}>Review queue ({queue?.pending.length ?? "…"})</button>
      <button type="button" aria-pressed={history} onClick={() => setHistory(true)}>Decisions ({queue?.history.length ?? "…"})</button>
      <button type="button" onClick={() => { setMessage(""); setReload(v => v+1); }}>Refresh queue</button>
    </div>
    {message && <p role="status">{message}</p>}
    {error ? <p role="alert">{error}</p> : !queue ? <p role="status">Loading results…</p> :
      <p>{queue.collected} of {queue.bound} linked controls have collector records.{" "}
        {!queue.bound ? <a href="/setup">Review starter controls in Setup</a> :
          queue.collected < queue.bound && "Run checks to collect missing results."}</p>}
    {rows && (rows.length ? <DataTable key={String(history)} label={history ? "Connector decisions" : "Connector review queue"}
      rows={rows} rowKey={row => row.testId} columns={[
        {label:"Control",sortValue:r=>r.title,render:r=><RowButton onClick={()=>{
          setProblem(""); choose(""); select(r);
        }}>{r.title}</RowButton>},
        {label:"Source",facet:true,sortValue:r=>r.collector,render:r=>r.collector},
        {label:"Collected",sortValue:r=>r.at,render:r=>date(r.at)},
        {label:"Result",facet:true,sortValue:r=>r.result,render:r=><StatusChip label={r.result}/>},
        {label:history ? "Decision" : "Review",render:r=>r.review?.state ? "Exception · " + r.review.state :
          r.review?.decision || (r.canAccept ? "Ready for review" : "Needs attention")},
      ]}/> : <p>{history ? "No decisions recorded." : "No results awaiting review."}</p>)}
    {selected && <Drawer open title={selected.title} onClose={()=>{if (!busy) select(undefined);}}
      description={<StatusChip label={selected.result}/>}>
      <div className="space-y-3 [overflow-wrap:anywhere]">
        <p><strong>{selected.label}</strong></p>
        <p>{selected.detail}</p>
        <p>{selected.collector} · {selected.check} · {date(selected.at)}</p>
        <details><summary>Test and artifact details</summary>
          <p>Test ID {selected.testId}</p><p>Summary SHA-256 {selected.digest}</p>
        </details>
        {selected.review && <>
          <p>{selected.review.decision} · {selected.review.actor} · {date(selected.review.at)}</p>
          <p>{selected.review.note}</p>
          {selected.review.expires && <p>Exception · {selected.review.state} · Ends {selected.review.expires}</p>}
          {selected.review.resolvedBy && <p>{selected.review.resolvedBy} · {selected.review.resolution}</p>}
          {selected.review.evidenceId && <a href={"/evidence-vault#"+selected.review.evidenceId}>View evidence in the vault</a>}
        </>}
        {(!selected.review || selected.review.state === "Requested") &&
        <form className="grid gap-3" onSubmit={e=>{e.preventDefault(); void save(selected,new FormData(e.currentTarget));}}>
          {!selected.canAccept && !selected.review && <p>Only a current passing test can supply evidence. Investigate the result and run checks again.</p>}
          {selected.exception && <p>Exception {selected.exception.state.toLowerCase()} through {selected.exception.expires}.</p>}
          <label>Decision
            <select required value={decision} onChange={e=>choose(e.target.value)}>
              <option value="">Choose a decision</option>
              {selected.review ? <>
                <option value="Approved">Approve exception</option>
                <option value="Declined">Decline exception</option>
              </> : <>
                {selected.canAccept && <option value="Accept">Accept as adequate evidence</option>}
                <option value="Reject">Reject as evidence</option>
                {selected.result !== "Passed" && !selected.exception && <option>Request exception</option>}
              </>}
            </select>
          </label>
          {decision === "Request exception" && <label>Expires on
            <input name="expires" type="date" required max={new Date(Date.now()+364*86400000).toISOString().slice(0,10)} min={new Date().toISOString().slice(0,10)}/>
          </label>}
          <label>{decision === "Approved" ? "Compensating controls and approval reason" : "Reason"}<textarea name="note" required maxLength={2000} rows={4}/></label>
          {problem && <p role="alert">{problem}</p>}
          <button type="submit" disabled={busy || !decision}>{busy ? "Saving…" : "Save decision"}</button>
        </form>}
      </div>
    </Drawer>}
  </section>;
}
