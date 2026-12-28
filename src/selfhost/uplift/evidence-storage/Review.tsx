import { useState } from "react";
import { RowButton } from "@/components/ui/empty-state";
import { FormValidationError, RecordSheet } from "@/components/ui/sheet";
import { api, RequestError } from "../../api";

type Row = Record<string,string>;
export function Review({row, close, refresh}:{row:Row; close:()=>void; refresh:()=>void}) {
  const [decision,setDecision] = useState(row.decision || "Reviewed");
  const independent = String(row.independent) === "true";
  return <RecordSheet title="Review evidence" onClose={close} submitLabel="Save review"
    description={<><strong>{row.title}</strong><p>Check the scope, date and linked controls. A review leaves the upload date and audit locks unchanged.</p></>}
    onSave={async data => {
      try {
        await api("evidence/"+row.id+"/review",{
          decision, note:data.get("note") || "", revision:row.revision || "",
          updated:row.updated, reviewId:row.reviewId || "",
        });
        refresh();
      } catch (error) {
        if (error instanceof RequestError && error.status === 409)
          throw new FormValidationError("The evidence or its review changed. Refresh before reviewing again.");
        if (error instanceof RequestError && error.status === 403)
          throw new FormValidationError("Only the reviewer or an administrator can change this review. Adequacy requires an independent reviewer.");
        throw error;
      }
    }}>
    {row.Description && <p>{row.Description}</p>}
    {(row.object || String(row.inline) === "true") && <a className="compliance-download" href={"/api/file/"+row.id}>Download this version</a>}
    <label>Decision<select value={decision} onChange={e=>setDecision(e.target.value)}>
      <option>Reviewed</option>
      <option disabled={!independent}>Adequate</option>
      <option>Needs changes</option>
      {row.reviewId && <option value="Clear">Clear review</option>}
    </select></label>
    {!independent && <p className="text-sm">Adequacy requires a sealed item and a reviewer other than the recorded uploader.</p>}
    {decision !== "Clear" && <label>Reason or requested changes<textarea name="note" maxLength={2000}
      defaultValue={row.note} required={decision !== "Reviewed"}/></label>}
  </RecordSheet>;
}

export function Preview({row}:{row:Row}) {
  const [open,setOpen] = useState(false);
  const [failed,setFailed] = useState(false);
  if (!row.object || !/\.(png|jpe?g|webp|gif)$/i.test(row.filename)) return null;
  return open ? <figure>
    {failed ? <p role="alert">Preview unavailable. Check the file and try again.</p> :
      <img className="max-h-96 max-w-full object-contain" src={"/api/file/"+row.id+"?preview=1"}
        alt={row.title} onError={()=>setFailed(true)}/>}
    <RowButton onClick={()=>setOpen(false)}>Close preview</RowButton>
  </figure> : <RowButton onClick={()=>{setFailed(false);setOpen(true);}}>Preview image</RowButton>;
}

const tagsOf = (row:Row) => (row.Tags || "").split(",").map(t=>t.trim().toLowerCase()).filter(Boolean);
export function LinkRule({seed,rows,close,select}:{
  seed:Row; rows:Row[]; close:()=>void; select:(rows:Row[],label:string)=>void;
}) {
  const rules = [...new Set(tagsOf(seed))].map(tag=>({
    label:"Tag matches "+tag, matches:(row:Row)=>tagsOf(row).includes(tag)
  }));
  if (seed.Owner) rules.push({label:"Owner matches "+seed.Owner,matches:row=>row.Owner === seed.Owner});
  const [index,setIndex] = useState(0);
  const rule = rules[index];
  const matches = rows.filter(rule.matches);
  return <RecordSheet title="Link evidence by rule" onClose={close} submitLabel="Choose control"
    description="Choose the matching files to link. Existing control links will be kept."
    onSave={async data=>{
      const ids = new Set(data.getAll("match"));
      const selected = matches.filter(row=>ids.has(row.id) && String(row.locked) !== "true");
      if (!selected.length) throw new FormValidationError("Choose at least one unlocked file.");
      select(selected,rule.label);
    }}>
    <label>Match rule<select value={index} onChange={event=>setIndex(Number(event.target.value))}>
      {rules.map(({label},i)=><option value={i} key={label}>{label}</option>)}
    </select></label>
    <details open key={index} className="compliance-list"><summary>{matches.length} matches</summary>
    <fieldset className="grid gap-2"><legend className="sr-only">{matches.length} matches</legend>
      {matches.map(row=>{
        const locked = String(row.locked) === "true";
        return <label key={row.id} className="!flex items-center gap-2">
          <input type="checkbox" name="match" value={row.id} disabled={locked} defaultChecked={!locked}/>
          {row.title}{locked && " (locked)"}
        </label>;
      })}
    </fieldset></details>
  </RecordSheet>;
}
