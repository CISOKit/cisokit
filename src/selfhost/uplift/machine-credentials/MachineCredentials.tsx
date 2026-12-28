import { useEffect, useState } from "react";
import { api, RequestError } from "../../api";

/** Scoped tokens for scripts that push evidence and test results. Administrators only. */
type Credential = {id:string; title:string; scopes:string[]; controls:string[]; state:"Active"|"Expired"|"Revoked"; fingerprint:string|null;
  createdAt:string; createdBy:string; expiresAt:string; rotatedAt:string|null; revokedAt:string|null; lastUsedAt:string|null};
type Issued = Credential & {token:string};
type Control = {id:string; title:string; check?:string};
const scopeLabels:Record<string,string> = {"evidence:write":"Upload evidence", "tests:write":"Record control test results"};
const when = (value:string|null) => value ? new Date(value).toLocaleString() : "Never";

export function MachineCredentials() {
  const [rows,setRows] = useState<Credential[]>();
  const [controls,setControls] = useState<Control[]>([]);
  const [issued,setIssued] = useState<Issued>();
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState<{error?:boolean; text:string}>();
  async function reload() { setRows(await api<Credential[]>("machine-credentials")); }
  useEffect(() => {
    let mounted = true;
    Promise.all([api<Credential[]>("machine-credentials"), api<Control[]>("data/controls")])
      .then(([list, all]) => { if (mounted) { setRows(list); setControls(all); } })
      .catch(() => { if (mounted) setMessage({error:true, text:"Could not load machine credentials."}); });
    return () => { mounted = false; };
  }, []);
  async function perform(work:() => Promise<void>, failure:string) {
    setBusy(true); setMessage(undefined);
    try { await work(); }
    catch (e) { setMessage({error:true, text:e instanceof RequestError && e.status === 409 ? "That credential changed or the limit is reached. Reload and try again." : failure}); }
    finally { setBusy(false); }
  }
  const writable = controls.filter(c => !c.check);
  return <section className="grid min-w-0 gap-3 border-y py-3" aria-labelledby="machine-credentials">
    <h3 id="machine-credentials" className="font-semibold">Machine credentials</h3>
    <p className="text-sm">Give a script its own token for uploading evidence and recording control test results.
      A token cannot sign in, read records, manage people, approve exceptions or change settings.
      Controls bound to an automated check keep their collector results. Each token expires within a year.</p>
    {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
    {issued && <div role="status" className="grid gap-2 border p-2">
      <strong>Copy this token now. It is shown once and only its hash is stored.</strong>
      <code className="break-all select-all" data-testid="machine-token">{issued.token}</code>
      <p className="text-sm">Store it in the job's secret store. Send it as <code>Authorization: Bearer</code>, never in a URL.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void navigator.clipboard?.writeText(issued.token).then(() => setMessage({text:"Token copied."}))}>Copy token</button>
        <button type="button" onClick={() => setIssued(undefined)}>I stored the token</button>
      </div>
    </div>}
    <details>
      <summary className="cursor-pointer">Create a credential</summary>
      <form className="grid gap-2 my-2" onSubmit={e => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const target = e.currentTarget;
        void perform(async () => {
          const created = await api<Issued>("machine-credentials", {title:String(form.get("title") || ""),
            scopes:form.getAll("scopes").map(String), expiresInDays:Number(form.get("days")), controls:form.getAll("controls").map(String)});
          setIssued(created); target.reset(); await reload();
        }, "Check the name, choose at least one permission and try again.");
      }}>
        <label>Name<input name="title" required maxLength={80} placeholder="Nightly backup report"/></label>
        <fieldset className="grid gap-1"><legend>Permissions</legend>
          {Object.entries(scopeLabels).map(([value,label]) => <label key={value} className="flex items-center gap-2">
            <input type="checkbox" name="scopes" value={value} defaultChecked/>{label}</label>)}
        </fieldset>
        <label>Expires after<select name="days" defaultValue="90">
          {[30,90,180,365].map(d => <option key={d} value={d}>{d} days</option>)}
        </select></label>
        <label>Limit to controls (optional)<select name="controls" multiple size={Math.min(6, Math.max(2, writable.length))}>
          {writable.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select></label>
        <p className="text-sm">Leave the list empty to allow every control without an automated check.</p>
        <button disabled={busy}>Create credential</button>
      </form>
    </details>
    {rows && !rows.length && <p className="text-sm">No machine credentials yet.</p>}
    {rows && rows.length > 0 && <ul className="grid gap-2">{rows.map(row => <li key={row.id} className="border-l pl-2 text-sm break-words">
      <strong>{row.title}</strong> · {row.state} · {row.fingerprint && "Fingerprint " + row.fingerprint}
      <p>{row.scopes.map(s => scopeLabels[s] || s).join(", ")} · {row.controls.length ? row.controls.length + " controls" : "All manual controls"}</p>
      <p>Created {when(row.createdAt)} by {row.createdBy} · Expires {when(row.expiresAt)} · Last used {when(row.lastUsedAt)}
        {row.rotatedAt ? " · Rotated " + when(row.rotatedAt) : ""}{row.revokedAt ? " · Revoked " + when(row.revokedAt) : ""}</p>
      {row.state !== "Revoked" && <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => perform(async () => {
          setIssued(await api<Issued>("machine-credentials/" + row.id + "/rotate", {})); await reload();
        }, "Could not rotate the credential.")}>Rotate</button>
        <button type="button" disabled={busy} onClick={() => {
          if (!confirm("Revoke " + row.title + "? Scripts using it stop working immediately.")) return;
          void perform(async () => { await api("machine-credentials/" + row.id + "/revoke", {}); setIssued(current => current?.id === row.id ? undefined : current); await reload(); setMessage({text:"Credential revoked."}); },
            "Could not revoke the credential.");
        }}>Revoke</button>
      </div>}
    </li>)}</ul>}
  </section>;
}
