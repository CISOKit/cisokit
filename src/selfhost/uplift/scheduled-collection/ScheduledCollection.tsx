import { useEffect, useState } from "react";
import { api, RequestError } from "../../api";

const labels = {collection:"Automated checks", sessions:"Workspace session reconciliation", removals:"SCIM removal verification"};
type Connector = {name:string; passed:number; failed:number; errored:number; skipped:number; unavailable:number};
type Run = {at:number; attempt:number; state:string; detail:string; connectors?:Connector[]};
type Schedule = {job:keyof typeof labels; minutes:number; revision:string|null; next:number; queuedAt?:number; retry?:number; history:Run[]};
type Receipt = {manifest:{name:string;sha256:string}[];control:string; collector:string; collectedAt:string; sha256:string; summary:string;
  assertion:{rule:string;version:number;result:string}; scope:{population:string;include:string;exclude:string};
  populationFile?:{status:string; sha256?:string; populationSha256?:string; items?:number}};
type Connection = {configured:boolean;reachable:boolean|null;permission:string;detail:string};
type Collection = {at:number;attempt:number;source:string;checks:{collector:string;rule:string;result:string;diagnostic:string;
  accounts?:{declared:number;unavailable:string[];failed?:string[]}}[]};
type Report = {providers:string[];receipts:Receipt[];runs:Collection[];directory:boolean; schedules:Schedule[]; now:number};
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
  const [connection,setConnection]=useState<{name:string;status:Connection}>();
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
      <details className="border-t pt-2">
        <summary className="cursor-pointer">Test a read-only connection</summary>
        <p className="text-sm my-2">Read provider data without saving evidence or changing the schedule.</p>
        <div className="flex flex-wrap gap-2">{report.providers.map(name=>
          <button key={name} disabled={busy} onClick={()=>perform(async()=>{
            setConnection(undefined);
            setConnection({name,status:await api<Connection>("access/schedules/test",{collector:name})});
          })}>Test {({idp:"Okta",aws:"AWS",github:"GitHub",entra:"Microsoft Entra ID",google:"Google Workspace"} as Record<string,string>)[name]}</button>)}</div>
        {connection && <p role="status" className="text-sm my-2">{connection.name} · {connection.status.configured?"Configured":"Unconfigured"} · {connection.status.reachable===null?"Reachability unknown":connection.status.reachable?"Reachable":"Could not connect"} · Permissions {connection.status.permission.toLowerCase()} · {connection.status.detail}</p>}
      </details>
      <details className="border-t pt-2">
        <summary className="cursor-pointer">Latest daily receipts ({report.receipts.length})</summary>
        <p className="text-sm">Each control keeps the latest result for the UTC day. Unbound checks use the check ID as the control key.</p>
        {report.receipts.map(r=><details className="text-sm my-2 break-words" key={r.control}>
          <summary className="cursor-pointer">{r.assertion.result} · {r.assertion.rule} · Control {r.control}</summary>
          <p>{r.summary}</p><p>{r.scope.population} · {r.scope.include} · {r.scope.exclude}</p>
          <p>{r.collectedAt} · Rule version {r.assertion.version}</p>
          <p>Population file: {r.populationFile?.status ?? "Not provided"}{r.populationFile?.items != null ? " · " + r.populationFile.items + " items" : ""}</p>
          {r.populationFile?.sha256 && <code className="break-all">Population file SHA-256 {r.populationFile.sha256}</code>}
          <code className="break-all">SHA-256 {r.sha256}</code>
          <details><summary className="cursor-pointer">Artifact hashes</summary>
            {r.manifest.map(a=><p key={a.name} className="break-all">{a.name} · <code>{a.sha256}</code></p>)}
          </details>
        </details>)}
      </details>
      <details className="border-t pt-2">
        <summary className="cursor-pointer">Recent provider runs ({report.runs.length})</summary>
        {report.runs.map(run=><details key={run.at} className="text-sm my-2">
          <summary className="cursor-pointer">{run.source} · {date(run.at)} · Attempt {run.attempt} · {run.checks.filter(c=>c.result==="Error").length} errors</summary>
          {run.checks.map(c=><p key={c.rule}>{c.collector} · {c.rule} · {c.result} {c.diagnostic}
            {c.accounts && <> · {c.accounts.declared} accounts declared{c.accounts.unavailable.length ? ", unavailable: "+c.accounts.unavailable.join(", ") : ""}{c.accounts.failed?.length ? ", failures observed: "+c.accounts.failed.join(", ") : ""}</>}</p>)}
        </details>)}
      </details>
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
