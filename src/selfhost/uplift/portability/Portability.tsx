import { useEffect, useState, type FormEvent } from "react";
import { sections } from "../../../../selfhost/model.mjs";

const base = "/api/portability/";
const kinds = ["controls","risks","actions","policies","vendors","assets","people","evidence-vault",
  "evidence-mapping","audits","access","integrations","control-crosswalk"];
type Run = {id:string;updated:string;count:number;undone:boolean;organization:string};
type Reversal = {run:string;token:string;ready:boolean;count:number;changed:number;linked:number};
type Summary = {
  issues:{kind:string;id:string;reason:string}[];
  organization:string;discovered:number;create:number;files:number;bytes:number;owners:number;unmapped:number;
  modules:Record<string,{create:number;unchanged:number;conflict:number;excluded:number;unresolved:number}>;
};

async function request(action:string, body?:Blob | object) {
  const response = await fetch(base+action,body instanceof Blob ? {method:"POST",body} : body ?
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)} : {});
  if (!response.ok) throw Error(response.status===409 ? "Preview expired or workspace changed. Preview again."
    : response.status===422 ? "Check the source format, organization, file integrity and passphrase."
    : response.status===413 ? "This file exceeds the transfer limit."
    : "Request failed. Check your administrator session and connection, then review recent imports.");
  return response;
}

export function Portability({saveFile,onChange}:{saveFile:(file:Blob,name:string)=>void;onChange:()=>void}) {
  const [pack,setPack] = useState(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const [runs,setRuns] = useState<Run[]>([]);
  const [more,setMore] = useState(false);
  const [before,setBefore] = useState("");
  const [issuePage,setIssuePage] = useState(0);
  const [summary,setSummary] = useState<Summary>();
  const [token,setToken] = useState("");
  const [undo,setUndo] = useState<Reversal>();
  const [revision,setRevision] = useState(0);
  useEffect(()=>{
    let active = true;
    request("runs"+(before?"?before="+before:"")).then(r=>r.json()).then(page=>{
      if(active) { setRuns(page.runs); setMore(page.more); }
    })
      .catch(()=>{if(active) setError("Recent imports could not be loaded. Refresh this page.");});
    return ()=>{active=false;};
  },[revision,before]);

  async function perform(work:()=>Promise<void>) {
    if (busy) return;
    setBusy(true); setError(""); setMessage(""); setUndo(undefined); setToken("");
    try { await work(); }
    catch (e) { setError(e instanceof Error ? e.message : "Transfer failed."); }
    finally { setBusy(false); }
  }

  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    void perform(async()=>{
      setSummary(undefined);
      setIssuePage(0);
      const phrase = String(values.get("phrase"));
      const file = values.get("source");
      if (!(file instanceof File) || !file.size || file.size > (pack ? 48 : 96)*1024*1024)
        throw Error("Choose a nonempty file within the transfer limit.");
      if (phrase.trim().length<24 || (pack && phrase!==values.get("repeat")))
        throw Error("Use at least 24 characters and check both entries when creating an archive.");
      const header = JSON.stringify({phrase,organization:values.get("organization")})+"\n";
      const response = await request(pack?"package":"preview",new Blob([header,file],{type:"application/octet-stream"}));
      if (pack) {
        saveFile(await response.blob(),"cisokit-cloud.cskx");
        setPack(false);
        setMessage("Encrypted archive created. Select the downloaded archive to preview it.");
      } else {
        const result = await response.json();
        setSummary(result.summary);
        if (result.summary.create) setToken(result.token);
      }
      form.reset();
    });
  }

  return <section className="admin-work grid gap-4" aria-labelledby="cloud-return">
    <h3 id="cloud-return">Bring a Cloud workspace here</h3>
    <p>Only new records are added. Conflicts stay unchanged. Imported policies start as drafts, tests and decisions reset, and accounts and invitations stay separate. Local reports use local calculations.</p>
    <form className="admin-panel" onSubmit={submit}>
      <fieldset disabled={busy} className="grid gap-3">
        <label className="grid gap-1">Transfer step
          <select value={pack?"package":"preview"} onChange={e=>{
            setPack(e.target.value==="package"); setToken(""); setSummary(undefined); setError(""); setMessage("");
          }}>
            <option value="preview">Preview archive</option>
            <option value="package">Encrypt Cloud data</option>
          </select>
        </label>
        <div key={String(pack)} className="grid gap-3">
          {pack && <>
            <p><strong>Cloud JSON and CSV files are unencrypted.</strong> Use a secure connection and restrict access to the originals. Keep them for reconciliation.</p>
            <details><summary>Prepare the Cloud source</summary>
              <p>Use a Cloud risk register or remediation CSV (500 rows, 1 MiB), or ask an authorized Cloud administrator for a JSON array from member_core_records for one organization (10,000 records, 48 MiB). Include organization_id, collection, record_id and data. Evidence needs inline contentBase64, fileName, fileSize and sha256 under data.attachment. External objects are never fetched.</p>
              <p>Only editable fields in the report collections below transfer. Unsupported rows and broken references stay in the archive. CSV links by title require manual review. Cloud risk tiers map from Enterprise, Business unit and System or process to Business risk, Theme and Finding respectively. Keep the original for source details and historical scores.</p>
            </details>
            <label className="grid gap-1">Cloud organization ID<input name="organization" required pattern="[a-f0-9\-]{36}" /></label>
          </>}
          <label className="grid gap-1">{pack?"Cloud JSON or CSV":"Encrypted Cloud archive (.cskx, up to 96 MiB)"}
            <input type="file" name="source" accept={pack?".json,.csv":".cskx"} required
              onChange={()=>{setSummary(undefined);setToken("");setMessage("");}} />
          </label>
          <label className="grid gap-1">Archive passphrase (24 to 512 characters)
            <input type="password" name="phrase" autoComplete="new-password" required minLength={24} maxLength={512}/>
          </label>
          {pack && <label className="grid gap-1">Repeat passphrase<input type="password" name="repeat" autoComplete="new-password" required /></label>}
        </div>
        <button type="submit">{pack?"Download encrypted archive":"Preview import"}</button>
      </fieldset>
    </form>
    <div role="status">{busy?"Working…":message}</div>
    {error && <p role="alert">{error}</p>}
    {summary && <>
      <details open className="admin-panel"><summary className="break-all">Cloud organization {summary.organization} · {summary.discovered} records reviewed · {summary.files} files to import ({summary.bytes} bytes)</summary>
      <div className="overflow-x-auto"><table>
        <caption>Reconciliation by collection</caption>
        <thead><tr>{["Collection","New","Unchanged","Conflicts kept","Excluded","Broken links"].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{Object.entries(summary.modules).map(([kind,m])=><tr key={kind}>
          <th scope="row">{kind}</th><td>{m.create}</td><td>{m.unchanged}</td><td>{m.conflict}</td><td>{m.excluded}</td><td>{m.unresolved}</td>
        </tr>)}</tbody>
      </table></div>
      <p>Review {summary.owners} owner labels and {summary.unmapped} records with unmapped links. Excluded rows may have unsupported fields, unavailable files or historical states.</p>
      {summary.issues.length>0 && <details>
        <summary>Inspect {summary.issues.length} skipped records</summary>
        <ul className="break-all">{summary.issues.slice(issuePage*25,issuePage*25+25).map(item=>
          <li key={item.kind+item.id}>{item.kind} · {item.id} · {item.reason}</li>)}</ul>
        <button disabled={!issuePage} onClick={()=>setIssuePage(n=>n-1)}>Previous 25</button>
        <button disabled={(issuePage+1)*25>=summary.issues.length} onClick={()=>setIssuePage(n=>n+1)}>Next 25</button>
      </details>}
      </details>
      {token && <button disabled={busy} onClick={()=>void perform(async()=>{
        const result = await (await request("commit",{token})).json();
        setMessage("Imported "+result.summary.create+" records. Refresh other open views to see the changes.");
        setBefore(""); setRevision(n=>n+1); onChange();
      })}>Import {summary.create} new records within 10 minutes</button>}
    </>}
    {runs.length>0 && <div className="grid gap-2">
      <h4>Recent imports</h4>
      {runs.map(run=><div key={run.id} className="flex flex-wrap items-center justify-between gap-2">
        <details className="min-w-0"><summary className="break-all">{new Date(run.updated).toLocaleString()} · {run.count} records · {run.organization} · Run {run.id.slice(0,8)}</summary><p className="break-all">Import ID {run.id} · {run.undone ? "Undo completed" : "Imported"}</p></details>
        {run.undone?"Undone":<button disabled={busy} onClick={()=>void perform(async()=>{
          setUndo(await (await request("check-undo",{run:run.id})).json());
        })}>Preview undo</button>}
      </div>)}
      {more && <button disabled={busy} onClick={()=>{setUndo(undefined);setBefore(runs[runs.length-1].id);}}>Older imports</button>}
      {before && <button disabled={busy} onClick={()=>{setUndo(undefined);setBefore("");}}>Latest imports</button>}
      {undo && <div className="grid gap-2">
        <details open className="admin-panel"><summary>Run {undo.run.slice(0,8)} · {undo.changed} changed records · {undo.linked} later references</summary><p>{undo.count} imported records. Later edits or references can prevent undo.</p></details>
        {undo.ready ? <>
          <p>Undo removes all {undo.count} imported records. The audit history and sealed files are retained.</p>
          <button disabled={busy} onClick={()=>void perform(async()=>{
            await request("undo",{run:undo.run,token:undo.token});
            setSummary(undefined); setRevision(n=>n+1); setMessage("Import undone."); onChange();
          })}>Confirm undo of {undo.count} records</button>
        </> : <p>Undo is blocked to protect changes and linked records.</p>}
      </div>}
    </div>}
    <h3>Stream a register report</h3>
    <form method="post" action={base+"report"} className="admin-panel grid gap-3">
      <label className="grid gap-1">Register<select name="kind">{kinds.map(k=><option key={k} value={k}>{sections[k][0]}</option>)}</select></label>
      <label><input type="checkbox" required name="confirm" value="yes"/> I understand this CSV is unencrypted and may contain confidential information. I will store it securely.</label>
      <button type="submit">Download unencrypted CSV</button>
    </form>
  </section>;
}
