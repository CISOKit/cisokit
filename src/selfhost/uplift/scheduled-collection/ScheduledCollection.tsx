import { useEffect, useState } from "react";
import { api, RequestError } from "../../api";

const labels = {collection:"Automated checks", sessions:"Workspace session reconciliation", removals:"SCIM removal verification"};
type Connector = {name:string; passed:number; failed:number; errored:number; skipped:number; unavailable:number};
type Run = {at:number; attempt:number; state:string; detail:string; connectors?:Connector[]};
type Schedule = {job:keyof typeof labels; minutes:number; revision:string|null; next:number; queuedAt?:number; retry?:number; history:Run[]};
type Report = {directory:boolean; schedules:Schedule[]; now:number};
type Preview = {rows:{account:string; name:string; role:string}[]; errors:string[]; revision?:string};
const date = (time:number)=>new Date(time).toLocaleString();

function Result({run}:{run:Run}) {
  return <div className="text-sm">
    <strong>{run.state}</strong> &middot; {date(run.at)} &middot; Attempt {run.attempt} of 3
    <p>{run.detail}</p>
    {run.connectors?.map(c=><p key={c.name} className="border-l pl-2 my-1">
      <strong>{c.name}</strong> &middot; {c.passed} passed, {c.failed} failed, {c.errored} errors, {c.skipped} skipped, {c.unavailable} unavailable
    </p>)}
  </div>;
}

export function ScheduledCollection({refresh}:{refresh:()=>Promise<void>}) {
  const [report,setReport]=useState<Report>();
  const [draft,setDraft]=useState<{input:{Reviewer:string; campaign:string}; preview:Preview}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  async function reload() { setReport(await api<Report>("access/schedules")); }
  useEffect(()=>{
    let mounted=true;
    api<Report>("access/schedules").then(value=>{if(mounted) setReport(value);})
      .catch(()=>{if(mounted) setError("Could not load worker schedules.");});
    return ()=>{mounted=false;};
  },[]);
  async function perform(work:()=>Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); }
    catch (e) {
      setError(e instanceof RequestError && e.status===409 ?
        "The schedule or directory changed. Refresh results or preview the campaign again." :
        "Could not confirm the latest data. Refresh before retrying.");
    } finally { setBusy(false); }
  }
  return <section className="grid min-w-0 gap-3 border-y py-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Scheduled collection</h3>
      <button disabled={busy} onClick={()=>perform(async()=>{await reload(); await refresh();})}>Refresh results</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {report && <>
      <p className="text-sm">As of {date(report.now)}. The worker checks for queued work every minute. Run errors trigger up to two retries after one and two minutes.</p>
      {report.schedules.map(s=><details key={s.job} className="border-t pt-2">
        <summary className="cursor-pointer">{labels[s.job]} &middot; {s.history[0]?.state ?? "No runs recorded"} &middot; {s.next ?
          (s.next+120000<report.now ? "Overdue since " : s.retry ? "Retry due " : "Due ")+date(s.next) :
          s.queuedAt ? (s.queuedAt+120000<report.now ? "Overdue, queued " : "Queued ")+date(s.queuedAt) : "Awaiting worker"}</summary>
        {s.history[0] && <Result run={s.history[0]}/>}
        <form key={s.revision} className="flex flex-wrap items-end gap-2 my-3" onSubmit={e=>{
          e.preventDefault();
          const minutes=Number(new FormData(e.currentTarget).get("minutes"));
          void perform(async()=>{
            await api("access/schedules",{job:s.job,minutes,revision:s.revision});
            setNotice(labels[s.job]+" queued. Refresh results after the worker runs.");
            await reload();
          });
        }}>
          <label>Run every <select name="minutes" defaultValue={s.minutes}>
            {(s.job==="sessions"?[1,5,15]:[1,5,15,60,360,1440]).map(n=>
              <option key={n} value={n}>{n===1?"minute":n===1440?"day":n>=60?n/60+" h":n+" min"}</option>)}
          </select></label>
          <button disabled={busy}>Save and queue run</button>
        </form>
        {s.history.length>1 && <details><summary>Previous attempts</summary>
          {s.history.slice(1).map(run=><Result key={run.at} run={run}/>)}</details>}
      </details>)}
      <h3 className="font-semibold">Directory campaign</h3>
      {!report.directory ? <p>Configure SCIM provisioning to review directory accounts.</p> : <>
        <p className="text-sm">Review all active SCIM accounts in this instance, up to 500. Choose a reviewer outside the roster. After signing, the worker verifies rejected accounts when provisioning marks them inactive. External application access must be checked separately.</p>
        <form className="flex flex-wrap items-end gap-2" onChange={()=>setDraft(undefined)} onSubmit={e=>{
          e.preventDefault();
          const fields=new FormData(e.currentTarget);
          const input={Reviewer:String(fields.get("reviewer")),campaign:String(fields.get("campaign"))};
          setDraft(undefined);
          void perform(async()=>setDraft({input,preview:await api<Preview>("access/directory/preview",input)}));
        }}>
          <label>Campaign name<input name="campaign" required maxLength={200} disabled={busy}/></label>
          <label>Reviewer email<input name="reviewer" type="email" required maxLength={200} disabled={busy}/></label>
          <button disabled={busy}>Preview accounts</button>
        </form>
        {draft && (draft.preview.errors.length ? <div role="alert" className="max-h-48 overflow-auto">
          {draft.preview.errors.map((error,i)=><p key={i}>{error}</p>)}</div> : <>
          <ul className="max-h-52 overflow-auto text-sm break-words">{draft.preview.rows.map(r=>
            <li key={r.account}>{[r.account,r.name,r.role].filter(Boolean).join(" / ")}</li>)}</ul>
          <button disabled={busy || !draft.preview.revision} onClick={()=>perform(async()=>{
            const result=await api<{count:number}>("access/directory/start",{...draft.input,revision:draft.preview.revision});
            setDraft(undefined); setNotice("Started a review for "+result.count+" accounts.");
            await refresh();
          })}>Start review for {draft.preview.rows.length} accounts</button>
        </>)}
      </>}
    </>}
  </section>;
}
