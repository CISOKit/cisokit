import { useState, type FormEvent } from "react";
import { api, RequestError } from "../../api";

export type AccountFacts = {
  line:number; account:string; name:string; department:string; role:string; login:string; mfa:string; flags:string[];
};
type Preview = {rows:AccountFacts[]; errors:string[]; revision?:string};
type Input = {csv:string; System:string; Reviewer:string; campaign:string; days:number; requireMfa:boolean};

export function RosterImport({refresh}:{refresh:()=>Promise<void>}) {
  const [draft,setDraft] = useState<{input:Input; preview:Preview}>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  async function inspect(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(""); setNotice(""); setDraft(undefined);
    const file = form.get("file");
    if (!(file instanceof File) || !file.size || file.size>1048576) {
      setError("Choose a nonempty CSV up to 1 MiB.");
      return;
    }
    setBusy(true);
    try {
      const csv = new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
      const input = {csv,System:String(form.get("system")),Reviewer:String(form.get("reviewer")),
        campaign:String(form.get("campaign")),days:Number(form.get("days")),requireMfa:form.has("mfa")};
      setDraft({input,preview:await api<Preview>("access/roster/preview",input)});
    } catch {
      setError("Preview failed. Check the UTF-8 encoding and your connection.");
    } finally { setBusy(false); }
  }
  async function commit() {
    if (!draft?.preview.revision) return;
    setBusy(true); setError("");
    try {
      const saved = await api<{count:number}>("access/roster/import",{...draft.input,revision:draft.preview.revision});
      setDraft(undefined);
      setNotice("Imported "+saved.count+" pending accounts.");
      try { await refresh(); }
      catch { setError("Import saved. Reload to see the campaign."); }
    } catch (e) {
      setDraft(undefined);
      setError(e instanceof RequestError && e.status===409 ? "The roster or open reviews changed. Preview again." :
        "Could not confirm the import. Reload to check before retrying.");
    } finally { setBusy(false); }
  }
  return <details className="admin-panel">
    <summary className="cursor-pointer font-medium">Import a CSV roster</summary>
    <p className="my-2 text-sm">Use one Email column and up to 500 accounts. Optional columns include Name, Department, Role, Last login (YYYY-MM-DD) and MFA (yes or no). Flags guide the reviewer. Every account starts pending.</p>
    <form onSubmit={inspect} onChange={()=>{setDraft(undefined);setError("");setNotice("");}}>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label>System<input name="system" required maxLength={200}/></label>
        <label>Campaign name<input name="campaign" required maxLength={200}/></label>
        <label>Reviewer email<input name="reviewer" type="email" required maxLength={200}/></label>
        <label>Flag inactivity after (days)<input name="days" type="number" required min={1} max={3650} defaultValue={90}/></label>
        <label>Roster file<input className="max-w-full" name="file" type="file" accept=".csv,text/csv" required/></label>
        <label className="flex items-center gap-2"><input name="mfa" type="checkbox" defaultChecked/>Flag disabled or unknown MFA</label>
        <button type="submit">Preview accounts</button>
      </fieldset>
    </form>
    {draft && <div className="my-3 grid min-w-0 gap-2">
      <details open><summary><strong>{draft.preview.rows.length} rows · {draft.preview.rows.filter(r=>r.flags.length).length} flagged · {draft.preview.errors.length} errors</strong></summary>
      {!!draft.preview.errors.length && <ul role="alert" className="max-h-40 overflow-auto">
        {draft.preview.errors.map((message,i)=><li key={i}>{message}</li>)}</ul>}
      {!!draft.preview.rows.length && <div className="max-h-72 overflow-auto">
        <table className="w-full text-left text-sm">
          <caption>Roster preview for {draft.input.System}</caption>
          <thead><tr>{["Line","Account","Role and department","Last login","MFA","Flags"].map(h=><th key={h}>{h}</th>)}</tr></thead>
          <tbody>{draft.preview.rows.map(r=><tr key={r.line}>
            <td>{r.line}</td><td>{r.account}<br/>{r.name}</td><td>{[r.role,r.department].filter(Boolean).join(" · ")}</td>
            <td>{r.login || "Unknown"}</td><td>{r.mfa || "Unknown"}</td><td>{r.flags.join(" · ") || "None"}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      </details>
      {draft.preview.revision && <button disabled={busy} onClick={commit}>Import {draft.preview.rows.length} accounts</button>}
    </div>}
    {busy && <p role="status">Processing roster…</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </details>;
}
