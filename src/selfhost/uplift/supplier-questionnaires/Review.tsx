import { useEffect, useState } from "react";
import { api } from "../../api";

export type Collaboration = {
  assignee?:string; due?:string; library?:boolean;
  notes?:{actor:string;at:string;note:string}[];
};
type Entry = {id:string;index:number;title:string;question:string;reply:string;reviewer:string;approvedAt:string};
export function ReviewTools({row,disabled,save,reuse}:{
  row:Collaboration & {state:string;reply:string};
  disabled:boolean;save:(body:object)=>void;reuse:(text:string)=>void;
}) {
  const [owner,setOwner] = useState(row.assignee || "");
  const [due,setDue] = useState(row.due || "");
  const [note,setNote] = useState("");
  const [search,setSearch] = useState("");
  const [offset,setOffset] = useState(0);
  const [entries,setEntries] = useState<Entry[]>();
  const [error,setError] = useState("");
  const [open,setOpen] = useState(false);
  useEffect(()=>{
    if (!open) return;
    let active = true;
    setEntries(undefined);
    setError("");
    const timer = setTimeout(()=>{
      api<Entry[]>("answer-library?offset="+offset+"&q="+encodeURIComponent(search)).then(list=>{
        if (active) setEntries(list);
      }).catch(()=>{if (active) setError("Unable to load the library. Reopen it to retry.");});
    },250);
    return ()=>{active=false;clearTimeout(timer);};
  },[search,open,offset]);
  return <fieldset disabled={disabled} className="grid min-w-0 gap-3">
    <details className="admin-panel">
      <summary>Assignment and discussion ({row.notes?.length || 0}) / {row.assignee || "Unassigned"} {row.due}</summary>
      <div className="flex flex-wrap items-end gap-2 py-2">
        <label>Owner name or email<input maxLength={160} value={owner} onChange={e=>setOwner(e.target.value)}/></label>
        <label>Due date<input type="date" value={due} onChange={e=>setDue(e.target.value)}/></label>
        <button type="button" disabled={!!due && !owner.trim()} onClick={()=>save({action:"assign",assignee:owner,due})}>Save assignment</button>
      </div>
      <p className="text-sm">Assignments track responsibility within the workspace. Clear both fields to unassign.</p>
      {row.notes?.map((n,i)=><article key={i} className="my-2 border-l-2 pl-3">
        <strong>{n.actor}</strong> / {new Date(n.at).toLocaleString()}
        <p className="whitespace-pre-wrap break-words">{n.note}</p>
      </article>)}
      <label>Internal comment<textarea maxLength={2000} value={note} onChange={e=>setNote(e.target.value)}/></label>
      <button type="button" disabled={!note.trim()} onClick={()=>save({action:"comment",note})}>Add comment</button>
    </details>
    <details className="admin-panel" onToggle={e=>setOpen(e.currentTarget.open)}>
      <summary>Answer library{row.library && " / Saved"}</summary>
      <p>Only approved replies can be saved. Editing a saved reply removes it from the library. Check the sources again before approving reused text.</p>
      {row.state==="Approved" && <button type="button" onClick={()=>save({action:"library",library:!row.library})}>
        {row.library ? "Remove from library" : "Save to library"}
      </button>}
      <label>Search by question, reply, domain or run<input type="search" maxLength={160} value={search} onChange={e=>{setSearch(e.target.value);setOffset(0);}}/></label>
      {error && <p role="alert">{error}</p>}
      {!error && !entries && <p role="status">Searching...</p>}
      {entries?.length===0 && <p>No saved replies match.</p>}
      {entries && (offset>0 || entries.length>50) && <div className="flex items-center gap-2">
        <button type="button" disabled={!offset} onClick={()=>setOffset(offset-50)}>Previous</button>
        <span>Page {offset/50+1}</span>
        <button type="button" disabled={entries.length<=50} onClick={()=>setOffset(offset+50)}>Next</button>
      </div>}
      {entries?.slice(0,50).map(entry=><details key={entry.id+":"+entry.index} className="my-2">
        <summary>{entry.title} / {entry.question}</summary>
        <p>{entry.reviewer} / {new Date(entry.approvedAt).toLocaleString()}</p>
        <p className="whitespace-pre-wrap break-words">{entry.reply}</p>
        <button type="button" disabled={entry.reply===row.reply} onClick={()=>reuse(entry.reply)}>Use as draft</button>
      </details>)}
    </details>
  </fieldset>;
}
