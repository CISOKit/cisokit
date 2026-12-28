/** Workspace forms for assignments, private documents and validated imports. */
import { useState } from "react";
import Surface from "@/components/primitives/Surface";
import { api, sample } from "../api";
import { refreshFrameworks, type FrameworkState } from "../components/framework-state";

type Row = Record<string,string>;
const options = (rows:Row[]) => rows.map(r => <option key={r.id} value={r.id}>{r.title}</option>);
const refresh = () => window.dispatchEvent(new Event("cisokit:records-changed"));

export function AssignedRuns({controls, tests, files, writable}:{controls:Row[]; tests:Row[]; files:Row[]; writable:boolean}) {
  const [run, edit] = useState<Row>();
  const [message, report] = useState("");
  const today = new Date().toISOString().slice(0,10);
  const runs = tests.filter(t => t.source === "assigned");
  if (!controls.length || (!runs.length && !writable)) return null;
  return <Surface as="section" className="grid gap-3">
    <div className="flex flex-wrap items-center justify-between"><h2>Assigned test runs</h2>
      {writable && <button type="button" disabled={!!run} onClick={() => { report(""); edit({}); }}>Assign test</button>}</div>
    {!runs.length && !run && <p>Assign a control to a tester and set a due date. Scheduled and in-progress tests appear in Overview reminders within 14 days of the deadline.</p>}
    {run && <form key={run.id || "new"} className="grid gap-3 md:grid-cols-2" onSubmit={async e => {
      e.preventDefault();
      const {control,...body} = Object.fromEntries(new FormData(e.currentTarget));
      try {
        await api("controls/" + encodeURIComponent(run.control || String(control)) + "/runs",{...body,id:run.id});
        edit(undefined); refresh(); report("Test run saved.");
      } catch { report("Could not save the run. Check the control, evidence and due date."); }
    }}>
      <label>Control<select autoFocus={!run.id} name="control" required disabled={!!run.id} defaultValue={run.control || ""}><option value="">Select a control</option>{options(controls)}</select></label>
      <label>Tester<input autoFocus={!!run.id} name="owner" required maxLength={200} defaultValue={run.Owner}/></label>
      <label>Due date<input type="date" name="dueDate" required defaultValue={run.dueDate}/></label>
      <label>Status<select name="status" defaultValue={run.status}>{["Scheduled","In progress","Passed","Failed","Exception"].map(s => <option key={s}>{s}</option>)}</select></label>
      <label>Evidence<select name="evidenceId" defaultValue={run.evidenceId}><option value="">None</option>{options(files)}</select></label>
      <label>Test notes<textarea name="note" maxLength={2000} defaultValue={run.note}/></label>
      <button>Save run</button><button type="button" onClick={() => edit(undefined)}>Cancel</button>
    </form>}
    {message && <p role="status">{message}</p>}
    {runs.map(t => <article key={t.id} id={"run-"+t.id} className="border-t pt-2 target:ring-2 target:ring-primary">
      <a aria-label={t.title} className="inline-flex flex-wrap items-center gap-2" href={(sample ? "/sample" : "") + "/controls?control="+encodeURIComponent(t.control)}>
        <strong>{t.title}</strong><span className="rounded-full border border-border bg-card px-2 text-xs">{t.status}</span>
        {t.Owner} | Due {t.dueDate}
        {["Scheduled","In progress"].includes(t.status) && t.dueDate <= today &&
          <strong> {t.dueDate === today ? "Due today" : "Overdue"}</strong>}
      </a>
      {writable && <button type="button" className="ml-3" disabled={!!run} onClick={() => { report(""); edit(t); }}>Edit run</button>}
      <p>{t.note}</p>{t.evidenceId && <a href={"/evidence-vault#" + encodeURIComponent(t.evidenceId)}>Linked evidence</a>}
      <small className="block">Recorded by {t.recordedBy} on {new Date(t.recordedAt).toLocaleString()}</small>
    </article>)}
  </Surface>;
}

async function upload(file:FormDataEntryValue | null) {
  if (!(file instanceof File) || !file.size || file.size > 1048576) throw Error("Invalid file size");
  return file.text();
}

export function TicketDraw({audit}:{audit:string}) {
  const [message, report] = useState("");
  return <details><summary>Sample tickets from CSV</summary>
    <p>Use an id or title column with unique values. Up to 1 MiB, 5,000 rows and 32 columns. The audit pack includes all identifiers and the full rows drawn. Use non-sensitive IDs.</p>
    <form className="grid gap-2" onSubmit={async e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      try {
        const csv = await upload(data.get("file"));
        await api("audits/" + encodeURIComponent(audit) + "/sample", {mode:"tickets", csv,
          size:Number(data.get("size")), seed:data.get("seed") || undefined});
        refresh(); report("Ticket sample saved. Open Recorded samples above to review the seed and selected rows.");
      } catch { report("Draw failed. Check the audit is open, IDs are unique, cells contain no formulas and the sample fits the population."); }
    }}>
      <label>Ticket population<input name="file" className="compliance-file" type="file" accept=".csv" required/></label>
      <label>Sample size<input name="size" type="number" min="1" max="5000" required/></label>
      <label>Replay seed (optional)<input name="seed" pattern="([a-f0-9]{2}){16,64}" placeholder="Leave blank to generate a seed"/></label>
      <p>To repeat a draw, use the same CSV, sample size and seed from Recorded samples. Enter 16 to 64 pairs of lowercase hexadecimal digits.</p>
      <button>Draw ticket sample</button>
    </form><p role="status">{message}</p>
  </details>;
}

export function Libraries({admin,state}:{admin:boolean;state:FrameworkState|null}) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{body:{content:string};count:number}>();
  const [message, report] = useState("");
  const custom = state?.loadedFrameworks.filter(f => f.custom) || [];
  if (!admin && !custom.length) return null;
  return <Surface className="grid gap-3">
    {admin && <details><summary>Import a requirement library</summary>
      <p>Upload CSV with code, title, description columns or a JSON array with those keys. Use unique codes, up to 1,000 requirements and 1 MiB.</p>
      <form className="grid gap-2" onChange={() => { setPreview(undefined); report(""); }} onSubmit={async e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        try {
          setBusy(true); setPreview(undefined); report("Checking library...");
          const file = data.get("file") as File;
          const body = {title:data.get("title"), version:data.get("version"), source:data.get("source"),
            content:await upload(file), format:file.name.toLowerCase().endsWith(".json") ? "json" : "csv"};
          const result = await api<{requirementCount:number}>("frameworks/import",{...body, mode:"preview"});
          setPreview({body,count:result.requirementCount}); report("");
        } catch { setPreview(undefined); report("Check the file size, required fields and duplicate codes."); }
        finally { setBusy(false); }
      }}>
        <fieldset disabled={busy} className="grid min-w-0 gap-2">
        <label>Pack title<input name="title" required maxLength={160}/></label>
        <label>Version<input name="version" required maxLength={80}/></label>
        <label>Source<input name="source" required maxLength={300}/></label>
        <label>Library file<input className="compliance-file" type="file" name="file" accept=".json,.csv" required/></label>
        <button>Preview library</button></fieldset>
      </form>
      {/* Commit the exact previewed input. The server validates it again under admin authorization. */}
      {preview && <><details className="compliance-list"><summary>1 pack, {preview.count} requirements.</summary><pre className="max-h-60 overflow-auto">{String(preview.body.content)}</pre></details><button type="button" disabled={busy} onClick={async () => {
        setBusy(true);
        try { await api("frameworks/import",{...preview.body,mode:"commit"}); setPreview(undefined); await refreshFrameworks(); report("Library imported. Select a requirement and a control below to link them."); }
        catch { report("Import failed. Check whether this pack version already exists."); }
        finally { setBusy(false); }
      }}>Confirm import</button></>}
    </details>}
    {!!custom.length && <details><summary>Map a custom requirement</summary>
      {!state?.controls.length ? <p>Add a control in <a href="/controls">Controls</a> before mapping requirements.</p> : <form onSubmit={async e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        try { await api("frameworks/map",{...Object.fromEntries(data),remove:data.has("remove")}); await refreshFrameworks(); report(data.has("remove") ? "Mapping removed." : "Mapping saved."); }
        catch { report("Could not save this mapping."); }
      }}>
        <label>Requirement<select name="requirement" required>{custom.map(f => <optgroup label={f.name+" "+f.version} key={f.id}>
          {f.requirements.map(r => <option key={r.id} value={r.id}>{r.code} {r.title}</option>)}</optgroup>)}</select></label>
        <label>Control<select name="control" required>{state?.controls.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
        <label><input type="checkbox" name="remove"/> Remove this link</label><button>Save mapping</button>
      </form>}
    </details>}
    <p role="status">{message}</p>
  </Surface>;
}

// Only staff mount this panel. A vault link is independent of any guest grant.
export function SignedDocuments({requests,files,admin}:{requests:Row[];files:Row[];admin:boolean}) {
  const [message, report] = useState("");
  const eligible = files.filter(f => f.object && (!f.form || f.form === "file"));
  return <Surface><details open={typeof location !== "undefined" && location.hash === "#signed-documents"}><summary id="signed-documents">Signed NDA documents</summary>
    <p>Only staff can see these links. Linking a signed file does not approve access or replace the guest agreement.</p>
    {!requests.length && <p>No requests yet. Signed documents can be linked once a request is logged.</p>}
    {admin && <p>Upload the signed file in <a href="/evidence-vault">Evidence Vault</a>, link it here, then review <a href="/trust-requests">access requests</a>.</p>}
    {requests.map(r => <article key={r.id} className="border-t py-2">
      <strong>{r.title}</strong> | {r.Email} | {r.ndaEvidenceId
        ? <a href={"/api/file/"+encodeURIComponent(r.ndaEvidenceId)}>{files.find(f => f.id === r.ndaEvidenceId)?.title || "Download signed NDA"}</a>
        : "No document linked"}
      {admin && !!eligible.length && <form onSubmit={async e => {
        e.preventDefault();
        const evidenceId = new FormData(e.currentTarget).get("file");
        try { await api("trust-requests/"+encodeURIComponent(r.id)+"/nda",{evidenceId}); refresh(); report("Signed NDA linked."); }
        catch { report("Could not link this document. Choose an uploaded vault file."); }
      }}><label>Vault file<select name="file" required defaultValue={r.ndaEvidenceId || ""}><option value="">Select file</option>
        {options(eligible)}</select></label><button>Link signed NDA</button></form>}
    </article>)}
    <p role="status">{message}</p>
  </details></Surface>;
}
