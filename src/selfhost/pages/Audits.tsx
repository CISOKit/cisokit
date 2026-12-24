import { auditPeriodCoverage } from "@/lib/audit-period-coverage";
import { AuditorPacketButton } from "@/components/audit/AuditorPacketButton";
import { useEffect, useState } from "react";
import { choices } from "../../../selfhost/model.mjs";
import { EmptyState, RecordTable } from "@/components/ui/empty-state";
import { RecordSheet, type SaveRecord } from "@/components/ui/sheet";
// Ported from AuditorPortalManager
import Surface from "@/components/primitives/Surface";
import { ActionError, type Problem } from "../components/ActionError";
import { StatusChip } from "../components/StatusChip";
type Row = Record<string,string>;

// Multiple expanded audits share one read for the current workspace snapshot.
const historyReads = new WeakMap<object, Promise<Row[]>>();
function PeriodReport({ audit, data, eligible }: {
  audit: Row; data: Record<string, Row[]>; eligible: { title: string; version: number; form: string }[];
}) {
  const [tests, setTests] = useState<Row[] | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (data["control-tests"]) return;
    let active = true;
    setTests(undefined);
    const read = historyReads.get(data) ?? import("../api").then(({ api }) => api<Row[]>("data/control-tests"));
    historyReads.set(data, read);
    read.then(rows => { if (active) setTests(rows); }, () => {
      historyReads.delete(data);
      if (active) setTests(null);
    });
    return () => { active = false; };
  }, [data, attempt]);
  const history = data["control-tests"] ?? tests;
  const coverage = auditPeriodCoverage(audit.Control, audit["Period start"], audit["Period end"], history ?? []);
  const packet = <AuditorPacketButton audit={audit} control={data.controls?.find(c => c.id === audit.Control)}
    coverage={coverage} eligible={eligible} requests={data.auditor ?? []}/>;
  if (!coverage) return <><p>Select a control and a valid audit period to calculate coverage.</p>{packet}</>;
  if (!history) return history === null ? <p role="alert">Test history unavailable. <button type="button" onClick={() => retry(attempt + 1)}>Retry</button></p> : <p>Loading test history...</p>;
  return <section className="grid gap-2" aria-label="Audit period coverage">
    <h4>Audit period coverage</h4>
    {coverage.percent === null ? <p>No pass or fail results recorded for this period.</p> : <>
      <p>{coverage.passed} passed, {coverage.failed} failed ({coverage.percent}% passed). Each recorded pass or failure counts once.</p>
      <progress className="w-full accent-primary" aria-label="Passed tests" value={coverage.passed} max={coverage.total}/>
      <details><summary>Test occurrences ({coverage.total})</summary>
        <table><thead><tr><th>Recorded (UTC)</th><th>Result</th></tr></thead><tbody>
          {coverage.occurrences.map((t, i) => <tr key={i}><td>{t.at}</td><td>{t.result}</td></tr>)}
        </tbody></table>
      </details>
    </>}
    {packet}
  </section>;
}

export function Audits({audit,data,action,downloadPack}:{audit:Row;data:Record<string,Row[]>;action?:(path:string,body:unknown,done:string,reload?:boolean)=>void;downloadPack:React.MouseEventHandler<HTMLAnchorElement>}) {
  const preview = audit.preview as unknown as (Problem & {ready:boolean; population:{id:string;title:string;version:number;form:string}[]; excluded?:{id:string;reason:string}[]; requestPopulation?:{id:string;title:string}[]}) | undefined;
  const draw = audit.draw as unknown as {seed:string; selected:string[]; population:number; mode?:string} | undefined;
  const scope = (r:Row)=>r.Control===audit.Control;
  const ids = new Set((data["evidence-mapping"]||[]).filter(scope).map(m=>m.Evidence));
  const expiring = (data["evidence-vault"]||[]).filter(f=>(scope(f)||ids.has(f.id)) && f.expiresAt &&
    f.expiresAt.slice(0,10)>=audit["Period start"] && f.expiresAt.slice(0,10)<=audit["Period end"]);
  const requests = (data.auditor||[]).filter(r=>r.Audit===audit.id && r.Status==="Open");
  const control = (data.controls||[]).find(c=>c.id===audit.Control);
  const exceptions = (data.exceptions||[]).filter(e=>scope(e)&&e.State==="Approved"&&Date.parse(e.Expires)+86400000>Date.now());
  return <Surface><h4>Audit readiness</h4>
    <PeriodReport audit={audit} data={data} eligible={preview?.population ?? []}/>
    {preview && (preview.ready ? <>
      <StatusChip label="Ready to sample"/>
      <p>{preview.population.length} sealed {preview.population.length===1?"item is":"items are"} ready. The sample uses the version on file at the period end.</p>
      <details><summary>Eligible files</summary>{preview.population.map(f=><p key={f.id}>{[f.title, f.form==="attestation"?"Written attestation":"File", "Version "+f.version].join(" · ")}</p>)}</details>
      {preview.excluded?.map(item=><p key={item.id}>Excluded {data["evidence-vault"]?.find(f=>f.id===item.id)?.title} · {item.reason==="after-period"?"Saved after the period ended":"Needs a file or written attestation"}</p>)}
    </> : <ActionError problem={preview}/>)}
    {!!preview?.requestPopulation?.length && <section>
      <p>Request missing files from the control owner. The auditor will receive only the selected mapping receipts. Evidence is still missing.</p>
      <ul>{preview.requestPopulation.map(r=><li key={r.id}>{r.title}</li>)}</ul>
      {action && <button onClick={()=>action("audits/"+audit.id+"/sample",{mode:"requests"},"Missing file requests added to the Auditor Portal.")}>Sample requests for missing files</button>}
    </section>}
    {draw && Array.isArray(draw.selected) && <details><summary>Recorded sample of {draw.selected.length} from {draw.population} {draw.mode==="requests"?(draw.population===1?"mapping receipt":"mapping receipts"):(draw.population===1?"evidence item":"evidence items")}</summary>
      <p>Selection seed <code>{draw.seed}</code></p>
      <ol>{draw.selected.map(id=><li key={id}>{data["evidence-vault"]?.find(file=>file.id===id)?.title}</li>)}</ol>
    </details>}
    <p>{requests.length} open requests · Control test: {control?.["Test result"] || "Not run"} · {exceptions.length} active exceptions</p>
    <p>{audit["Period end"] ? expiring.length+" files expire during the period" : "Set both period dates to check file expiry."}</p>
    {action && (
      <>
        <button disabled={!preview?.ready} title={audit.guidance}
          onClick={() =>
            action("audits/" + audit.id + "/sample", {mode:"files"}, "Sample added to the Auditor Portal.")
          }
        >
          Draw a reproducible sample
        </button>
        <a href={"/api/pack/" + audit.id} onClick={downloadPack}>Download audit pack</a>
        {audit["Auditor email"] && (
          <button
            onClick={() =>
              action(
                "invite",
                { audit: audit.id, days: 45 },
                "Auditor invite created.",
              )
            }
          >
            Invite the auditor
          </button>
        )}
      </>
    )}
  </Surface>;
}

export function AuditList({ rows, onSave, ...props }: Omit<React.ComponentProps<typeof Audits>, "audit"> & {
  rows: Row[]; onSave?: SaveRecord;
}) {
  const [edit, setEdit] = useState<Row>();
  const create = () => setEdit({});
  const controls = props.data.controls ?? props.data.Control ?? [];
  return <section className="min-w-0 space-y-4">
    <header className="flex items-center justify-between">
      <h2>Audits</h2>
      {onSave && !!rows.length && <button type="button" onClick={create}>New audit</button>}
    </header>
    <RecordTable rows={rows} label="Audit"
      status={audit => audit.Status || (audit.draw ? "Sample drawn" :
        (audit.preview as unknown as {ready?: boolean})?.ready ? "Ready to sample" : "In preparation")}
      searchText={audit => [audit.Scope, audit["Auditor email"]].join(" ")}
      empty={onSave && <EmptyState message="Define a review period to prepare your first audit." action="New audit" onAction={create}/>}
      renderTitle={audit => <details id={audit.id}>
        <summary className="cursor-pointer font-medium">{audit.title}</summary>
        <p>{audit.Scope}</p>
        <p>{[audit["Auditor email"], audit.Frequency].filter(Boolean).join(" · ")}</p>
        <p>{audit["Period start"] || "Start pending"} to {audit["Period end"] || "End pending"}</p>
        <Audits audit={audit} {...props}/>
      </details>}
      actions={onSave && (row => <button type="button" onClick={() => setEdit(row)}>Edit</button>)}/>
    {edit && onSave && <RecordSheet title={edit.id ? "Edit audit" : "New audit"} onClose={() => setEdit(undefined)} onSave={onSave}>
      {edit.id && <input type="hidden" name="id" value={edit.id}/>}
      <label>Title<input name="title" required defaultValue={edit.title}/></label>
      <label>Auditor email<input type="email" name="Auditor email" defaultValue={edit["Auditor email"]}/></label>
      <label>Scope<textarea name="Scope" defaultValue={edit.Scope}/></label>
      <label>Control<select name="Control" required defaultValue={edit.Control}>
        <option value="">Select a control</option>
        {controls.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
      </select></label>
      <label>Frequency<select name="Frequency" defaultValue={edit.Frequency}>
        <option value="">Select frequency</option>
        {choices.Frequency.map(f => <option key={f}>{f}</option>)}
      </select></label>
      {["Due date", "Period start", "Period end"].map(name =>
        <label key={name}>{name}<input name={name} type="date" defaultValue={edit[name]}/></label>)}
    </RecordSheet>}
  </section>;
}
