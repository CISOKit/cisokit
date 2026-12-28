/**
 * Review generated replies against their workspace sources.
 * Approval and export eligibility are determined by the server.
 */
import { useEffect, useState } from "react";
import { MetricDetails } from "../uplift/vendors/MetricDetails";
import Surface from "@/components/primitives/Surface";
import { api, RequestError } from "../api";
import { ReviewTools, type Collaboration } from "../uplift/supplier-questionnaires/Review";
import { StatusChip } from "../components/StatusChip";

type Reference = {id:string; title:string};
type Summary = Reference & {createdAt:string};
type Catalog = {
  packs: (Reference & {count:number; description:string})[];
  runs: (Summary & {approved:number;total:number;owners:string[];due?:string})[];
  modelConfigured: boolean;
};
type Reply = Collaboration & {
  code:string; domain:string; question:string; reply:string; expectedEvidence:string;
  gap:boolean; state:"Drafted"|"Approved"; reviewer?:string; approvedAt?:string; edited?:boolean;
  controls:(Reference & {status:string})[]; policies:Reference[]; evidence:Reference[];
};
type Run = Summary & {polishAccepted?:boolean; rows:Reply[]; revision:number};

export function SecurityQuestionnaires() {
  const [catalog,setCatalog] = useState<Catalog>();
  const [name,setName] = useState("");
  const [search,setSearch] = useState("");
  const [filter,setFilter] = useState("");
  const [query,setQuery] = useState("");
  const [pack,setPack] = useState("core-saas");
  const [file,setFile] = useState<File>();
  const [run,setRun] = useState<Run>();
  const [index,setIndex] = useState(0);
  const [edit,setEdit] = useState<string>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const row = run?.rows[index];
  const dirty = edit !== undefined && edit !== row?.reply;
  const approved = run?.rows.filter(r => r.state === "Approved").length || 0;

  const pending = run?.rows.findIndex((r,i) => i > index && r.state === "Drafted") ?? -1;
  const nextDraft = pending >= 0 ? pending : run?.rows.findIndex(r => r.state === "Drafted") ?? -1;
  function reviewGroup(state: "Approved" | "Drafted" | "Gap") {
    if (!run || dirty) return;
    const first = run.rows.findIndex(r => state === "Gap" ? r.gap : r.state === state);
    setQuery("");
    setFilter(state);
    if (first >= 0) selectQuestion(first);
  }

  function selectQuestion(i:number) {
    setIndex(i);
    setEdit(undefined);
    setError("");
    setNotice("");
  }

  useEffect(() => {
    api<Catalog>("questionnaires").then(setCatalog).catch(() => setError("Could not load questionnaires. Reload to retry."));
  }, []);

  async function perform(work:()=>Promise<Run>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await work();
      if (next.id !== run?.id) setIndex(0);
      setEdit(undefined);
      setRun(next);
      const open = next.rows.filter(r=>r.state !== "Approved" && r.assignee);
      const summary = {id:next.id,title:next.title,createdAt:next.createdAt,total:next.rows.length,
        approved:next.rows.filter(r=>r.state==="Approved").length,owners:[...new Set(open.map(r=>r.assignee!))],
        due:open.map(r=>r.due).filter(Boolean).sort()[0]};
      setCatalog(c=>c && {...c,runs:[summary,...c.runs.filter(r=>r.id!==next.id)]});
      if (next.id !== run?.id) { setQuery(""); setFilter(""); }
    } catch (e) {
      setError(e instanceof RequestError ? e.problem?.message || (e.status === 429 ? "Too many requests. Try again in a minute." : e.status === 409 ? "This draft changed. Reload and review it again." : "Request failed. Reload and try again.") :
        e instanceof TypeError ? "Could not reach the workspace. Check your connection and retry." :
        e instanceof Error ? e.message : "Could not open the questionnaire. Reload and try again.");
    } finally {
      setBusy(false);
    }
  }

  function generate() {
    void perform(async () => {
      if (!catalog) throw Error("Questionnaires are loading.");
      if (!pack && (!file || file.size > 1048576)) throw Error("Choose a CSV file up to 1 MiB.");
      const next = await api<Run>("questionnaires",pack ? {packId:pack,title:name} : {csv:await file!.text(),title:name});
      setName(""); setSearch("");
      setNotice(`${next.rows.length} suggestions generated. Review the first reply below.`);
      return next;
    });
  }

  function change(action:"edit"|"approve"|"polish") {
    if (!run || !row) return;
    void perform(async () => {
      const next = await api<Run>("questionnaires/"+run.id+"/"+action,
        {index, revision:run.revision, reply:action === "edit" ? edit : undefined});
      if (action === "polish" && next.polishAccepted === false) setNotice("Model wording was unavailable or invalid. Review the original template below.");
      else if (action === "polish" && next.rows[index].reply === row.reply) setNotice("No changes returned. The draft is unchanged.");
      else setNotice(action === "approve" ? "Reply approved. It is now included in both exports." :
        action === "edit" ? "Draft saved. Review and approve it before export." : "Draft updated. Review the changes before approval.");
      return next;
    });
  }

  return <Surface as="section" className="admin-work grid min-w-0 gap-4">
    <div id="security-questionnaires">
      <h2>Security Questionnaires</h2>
      <p>Prepare replies for a customer. For a supplier review, open the vendor's details below.</p>
      <ol className="list-decimal pl-5 text-sm">
        <li>Pick a standard pack or customer CSV and generate templated drafts.</li>
        <li>Review each suggestion against current controls, policies and evidence. Save any edits.</li>
        <li>Choose Approve reply to sign off personally. Drafts remain suggestions until you approve them.</li>
        <li>Export approved replies as CSV or Markdown.</li>
      </ol>
    </div>

    {!catalog && !error && <p role="status">Loading question packs...</p>}
    {catalog && <fieldset disabled={busy || dirty} className="grid min-w-0 gap-3">
      <details className="admin-panel"><summary>Choose from {catalog.packs.length} standard sets with {catalog.packs.reduce((total, p) => total + p.count, 0)} questions in all, or import a customer CSV.</summary><ul>{catalog.packs.map(p => <li key={p.id}><strong>{p.title} ({p.count})</strong> {p.description}</li>)}</ul></details><p>Generating drafts starts a new set and keeps earlier approvals in their saved set.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label>Run name (optional)<input value={name} maxLength={160} onChange={e=>setName(e.target.value)}/></label>
        <label>Question set<select value={pack} onChange={e => { setPack(e.target.value); setFile(undefined); }}>
          {catalog.packs.map(p => <option key={p.id} value={p.id}>{p.title} ({p.count})</option>)}
          <option value="">Customer CSV</option>
        </select></label>
        {!pack && <label>CSV with Question and optional Code, Domain, Owner and Due (YYYY-MM-DD, requires Owner). Maximum 1 MiB.
          <input type="file" accept=".csv,text/csv" onChange={e => setFile(e.target.files?.[0])}/></label>}
        <button type="button" disabled={!pack && !file} onClick={generate}>Generate templated drafts</button>
      </div>
      {pack && <p className="text-sm text-muted-foreground">{catalog.packs.find(p => p.id === pack)?.description}</p>}
      {!catalog.runs.length && <p>No saved questionnaires yet. Your first set of drafts will appear here.</p>}
      {!!catalog.runs.length && <label>Search history by name, date or open assignment<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>}
      {!!catalog.runs.length && <label>Saved questionnaires<select value={run?.id || ""} onChange={e => {
        const path = "questionnaires/"+e.target.value;
        void perform(() => api<Run>(path));
      }}>
        <option disabled value="">Open a saved questionnaire</option>
        {catalog.runs.filter(r=>r.id===run?.id || [r.title,r.createdAt,...r.owners].join(" ").toLowerCase().includes(search.trim().toLowerCase())).map(r =>
          <option key={r.id} value={r.id}>{r.title} / {new Date(r.createdAt).toLocaleString()} / {r.approved} of {r.total} approved {r.due && " / Due "+r.due}</option>)}
      </select></label>}
    </fieldset>}
    {busy && <p role="status">Processing questionnaire...</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {run && row && <fieldset disabled={busy} className="grid min-w-0 gap-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-4">
        <MetricDetails title="Approval progress" trigger={<strong>{approved} of {run.rows.length} approved</strong>}>
          {approved ? <ul>{run.rows.filter(r => r.state === "Approved").map(r => <li key={r.code}>{r.code} · {r.question} · {r.reviewer}</li>)}</ul>
            : <p>No approved replies. Review a draft and approve it to enable export.</p>}
        </MetricDetails>
        {dirty ? <span>Save or discard your edit to continue.</span> : !approved ? <span>Approve a reply to enable export.</span> :
          approved === run.rows.length ? <button type="button" className="admin-detail" onClick={() => reviewGroup("Approved")}>All replies approved.</button> : <button type="button" className="admin-detail" onClick={() => reviewGroup("Drafted")}>{run.rows.length-approved} still need review.</button>}
        {approved > 0 && !dirty && !busy && <>
          <a href={"/api/questionnaires/"+run.id+"/export/csv"}>Export approved CSV</a>
          <a href={"/api/questionnaires/"+run.id+"/export/md"}>Export approved Markdown</a>
        </>}
      </div>
      <div className="flex flex-wrap gap-2">
        <label>Search questions or owners<input type="search" disabled={dirty} value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <label>Review status<select disabled={dirty} value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="">All questions</option><option>Drafted</option><option>Approved</option><option>Overdue</option><option>Unassigned</option><option>Gap</option>
        </select></label>
      </div>
      <label>Review question<select className="w-full" disabled={dirty} value={index} onChange={e => {
        selectQuestion(Number(e.target.value));
      }}>
        {run.rows.map((r,i) => {
          const match = (!filter || r.state===filter || (filter==="Gap" && r.gap) ||
            (filter==="Unassigned" && !r.assignee) || (filter==="Overdue" && r.state==="Drafted" && r.due && r.due<new Date().toISOString().slice(0,10))) &&
            [r.code,r.question,r.assignee,r.domain].join(" ").toLowerCase().includes(query.trim().toLowerCase());
          return (match || i===index) && <option key={i} value={i}>{!match && "Current / "}{r.code} / {r.state} / {r.assignee} {r.question.slice(0,100)}</option>;
        })}
      </select></label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="admin-detail" disabled={dirty} onClick={() => reviewGroup(row.state)}><StatusChip inline label={row.state === "Approved" && !dirty ? "Approved" : "Drafted"} tone={row.state === "Approved" && !dirty ? "success" : "warning"}/></button>
        {row.gap && <button type="button" className="admin-detail" disabled={dirty} onClick={() => reviewGroup("Gap")}><StatusChip inline label="Gap"/></button>}
        <strong className="break-words">{row.domain}</strong>
        {row.approvedAt && !dirty && <span>{row.reviewer} / {new Date(row.approvedAt).toLocaleString()}</span>}
      </div>
      <h3 className="whitespace-pre-wrap break-words">{row.question}</h3>
      <div className="grid gap-1 break-words text-sm">
        {row.gap && <p>No control or evidence matched when this draft was generated. Check the gap and describe any limitations before signing off.</p>}
        {row.expectedEvidence && <p>Expected evidence: {row.expectedEvidence}</p>}
        {!!(row.controls.length || row.policies.length || row.evidence.length) && <p>Sources open in a new tab so you can keep your place.</p>}
        {row.controls.map(c => <p key={c.id}>Control: <a target="_blank" rel="noreferrer" href={"/controls?control="+c.id}>{c.title}</a> ({c.status})</p>)}
        {row.policies.map(p => <p key={p.id}>Policy: <a target="_blank" rel="noreferrer" href={"/policies#"+p.id}>{p.title}</a></p>)}
        {row.evidence.map(e => <p key={e.id}>Evidence: <a target="_blank" rel="noreferrer" href={"/evidence-vault#"+e.id}>{e.title}</a></p>)}
      </div>
      <ReviewTools key={run.id+":"+index+":"+run.revision} row={row} disabled={dirty} reuse={text=>{setEdit(text);setNotice("Review the copied reply below and save it as a draft.");}}
        save={body=>void perform(async ()=>{
          const next = await api<Run>("questionnaires/"+run.id+"/collaborate",{...body,index,revision:run.revision});
          setNotice("Review details saved.");
          return next;
        })}/>
      <label>Reply<textarea rows={5} maxLength={16000} value={edit ?? row.reply} onChange={e => { setEdit(e.target.value); setNotice(""); setError(""); }}/></label>
      {catalog?.modelConfigured && !row.edited && !!row.controls.length && !dirty && row.state === "Drafted" &&
        <p><strong>Advisory only: human review required</strong>. Polishing sends topic words and control statuses to the configured model. If it fails, the original template replaces any earlier polish.</p>}
      {dirty && !edit?.trim() && <p role="alert">Enter a reply or discard the edit.</p>}
      {dirty && row.state === "Approved" && <p>Saving this edit removes the previous approval.</p>}
      <div className="flex flex-wrap gap-2">
        {dirty ? <>
          <button disabled={!edit?.trim()} onClick={() => change("edit")}>Save draft</button>
          <button className="btn-secondary" onClick={() => setEdit(undefined)}>Discard edit</button>
        </> : row.state === "Drafted" && <>
          <button onClick={() => change("approve")}>Approve reply</button>
          {catalog?.modelConfigured && !row.edited && !!row.controls.length && <button className="btn-secondary" onClick={() => change("polish")}>Polish draft with configured model</button>}
        </>}
        {index + 1 < run.rows.length && <button className="btn-secondary" disabled={dirty} onClick={() => selectQuestion(index+1)}>Next question</button>}
        {nextDraft >= 0 && nextDraft !== index && nextDraft !== index+1 &&
          <button className="btn-secondary" disabled={dirty} onClick={() => selectQuestion(nextDraft)}>Next unapproved reply</button>}
      </div>
    </fieldset>}
  </Surface>;
}
