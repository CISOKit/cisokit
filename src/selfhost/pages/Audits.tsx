/** Scoped audit readiness, samples and pack actions. */
import { EmailChoice } from "../components/Email";
import { TicketDraw } from "./Inventory";
import { auditPeriodCoverage } from "@/lib/audit-period-coverage";
import { AuditorPacketButton } from "@/components/audit/AuditorPacketButton";
import { useEffect, useState } from "react";
import { api, sample } from "../api";
import { EngagementPanel } from "../uplift/audits/EngagementPanel";
import { CollectionReceipts } from "../uplift/collection-receipts/CollectionReceipts";
import { CarryForward } from "../uplift/audit-carry-forward/CarryForward";
import { choices } from "../../../selfhost/model.mjs";
import { EmptyState, RecordTable } from "@/components/ui/empty-state";
import { RecordSheet, type SaveRecord } from "@/components/ui/sheet";
import Surface from "@/components/primitives/Surface";
import { ActionError, type Problem } from "../components/ActionError";
import { StatusChip } from "../components/StatusChip";
import { DrillLink, FilterChip, FilterNotice } from "../uplift/risk-register/Drill";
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
    coverage={coverage} eligible={eligible} requests={(data.auditor ?? []).filter(r => r.Audit === audit.id)}/>;
  if (!coverage) return <><p>Select a control and a valid audit period to calculate coverage.</p>{packet}</>;
  if (!history) return history === null ? <p role="alert">Test history unavailable. <button type="button" className="drill-quiet" onClick={() => retry(attempt + 1)}>Retry</button></p> : <p role="status">Loading test history...</p>;
  return <section className="grid gap-2" aria-label="Audit period coverage">
    <h4>Audit period coverage</h4>
    {coverage.percent === null ? <p>No pass or fail results recorded for this period.</p> : <>
      <p>{coverage.passed} passed, {coverage.failed} failed ({coverage.percent}% passed). Each recorded pass or failure counts once.</p>
      <details><summary title="Inspect the test results behind this percentage">Test occurrences ({coverage.total})
        <progress className="block w-full accent-primary" aria-label="Passed tests" value={coverage.passed} max={coverage.total}/>
      </summary>
        <div className="overflow-x-auto" role="region" aria-label="Test occurrences" tabIndex={0}><table><thead><tr><th>Recorded (UTC)</th><th>Result</th></tr></thead><tbody>
          {coverage.occurrences.map((t, i) => <tr key={i}><td>{t.at}</td><td>{t.result}</td></tr>)}
        </tbody></table></div>
      </details>
    </>}
    {packet}
  </section>;
}

type Comparison = { summary: Record<string, number>; priorAudit: Row; rows: {controlId:string; controlTitle:string; framework:string; priorStatus:string; currentStatus:string; delta:string; openRequests:{id:string; title:string}[]; priorAcceptedEvidence:{requestId:string; filename:string; capturedAt:string; owner:string; sha256:string}[]}[] };
type CollectionPlaybook = {id:string; auditId:string; controlId:string; title:string; sourceSystem:string; owner:string; cadence:string; steps:string[]; cliSnippet:string; expectedFormat:string; revision:number; author?:string};
function ComparisonPanel({audit, controls, writable}: {audit:Row; controls:Row[]; writable:boolean}) {
  const [comparison, setComparison] = useState<Comparison | null>();
  const [playbooks, setPlaybooks] = useState<CollectionPlaybook[] | null>();
  const [message, setMessage] = useState("");
  const [version, setVersion] = useState(0);
  const [delta, setDelta] = useState("");
  useEffect(() => {
    let active = true;
    setDelta("");
    setComparison(undefined);
    setPlaybooks(undefined);
    if (audit.prior_audit_id) api<Comparison>("audits/" + encodeURIComponent(audit.id) + "/yoy").then(r => {if (active) setComparison(r);}, () => {if (active) setComparison(null);});
    api<CollectionPlaybook[]>("collection-playbooks").then(r => {if (active) setPlaybooks(r.filter(p => p.auditId === audit.id));}, () => {if (active) setPlaybooks(null);});
    return () => {active = false;};
  }, [audit.id, audit.prior_audit_id, version]);
  return <section className="grid gap-3" aria-label="Year-over-year comparison">
    <h4>Year-over-Year Comparison</h4>
    {!audit.prior_audit_id && <p>Edit this audit to link a prior audit period.</p>}
    {audit.prior_audit_id && comparison === undefined && <p role="status">Loading comparison...</p>}
    {comparison === null && <p role="alert">Comparison unavailable. Check the prior audit and reload to retry.</p>}
    {comparison && <><p>Compared with {comparison.priorAudit.title}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter controls by change">{(["Regressed","Improved","Unchanged","New","Removed"] as const).map(label => {
        const count = comparison.summary[label.toLowerCase()] || 0;
        return <FilterChip key={label} label={`${label}: ${count}`} pressed={delta === label} disabled={!count && delta !== label}
          controls={"yoy-" + audit.id} name={(delta === label ? "Show every control. Showing " : "Show ") + count + " " + label.toLowerCase() + " controls"}
          tone={({Regressed:"danger",Improved:"success",Unchanged:"neutral",New:"info",Removed:"neutral"} as const)[label]}
          onToggle={() => setDelta(current => current === label ? "" : label)}/>;
      })}</div>
      {delta && <FilterNotice shown={comparison.rows.filter(r => r.delta === delta).length} total={comparison.rows.length} label={delta.toLowerCase() + " controls"} onClear={() => setDelta("")}/>}
      <div id={"yoy-" + audit.id} className="grid gap-2">
      {[...comparison.rows].filter(row => !delta || row.delta === delta).sort((a,b) => Number(b.delta === "Regressed") - Number(a.delta === "Regressed")).map(row => <article key={row.controlId} className="drill-card">
        <strong>{row.controlTitle}</strong> {row.framework} <StatusChip label={row.delta}/>
        <p>{row.priorStatus || "Not in prior audit"} to {row.currentStatus || "Not in current audit"}</p>
        {row.openRequests.map(request => <p key={request.id}>Open request: {request.title}</p>)}
        <h5>Prior accepted evidence</h5>
        {row.priorAcceptedEvidence.length ? <ul>{row.priorAcceptedEvidence.map(file => <li key={file.requestId}><a href={`/api/auditor/${encodeURIComponent(file.requestId)}/file`}>{file.filename}</a><dl><dt>Captured</dt><dd>{file.capturedAt ? new Date(file.capturedAt).toLocaleDateString() : "Unknown"}</dd><dt>Owner</dt><dd>{file.owner || "Unknown"}</dd><dt>SHA-256</dt><dd><code title={file.sha256}>{file.sha256.slice(0,12)}</code> <button type="button" className="drill-quiet" aria-label={`Copy SHA-256 for ${file.filename}`} onClick={() => void navigator.clipboard.writeText(file.sha256)}>Copy</button></dd></dl></li>)}</ul> : <p>No accepted evidence recorded.</p>}
      </article>)}
      </div>
    </>}
    <h4>Collection playbooks</h4>
    {playbooks === undefined && <p role="status">Loading collection playbooks...</p>}
    {playbooks === null && <p role="alert">Collection playbooks unavailable. Reload to retry.</p>}
    {playbooks?.length === 0 && <p>No collection playbooks for this audit.{writable && " Add one to document who collects evidence, how often and in what format."}</p>}
    {playbooks?.map(p => <article key={p.id} className="drill-card"><strong>{p.title}</strong> (revision {p.revision})
      <p>{p.sourceSystem} | {p.owner} | {p.cadence} | {p.expectedFormat}</p><ol>{p.steps.map((step,i) => <li key={i}>{step}</li>)}</ol>
      {p.cliSnippet && <><p>Review before running. Author: {p.author || "Unknown"}. Revision: {p.revision}.</p><pre className="overflow-x-auto rounded bg-muted p-3 font-mono">{p.cliSnippet}</pre><button type="button" className="drill-quiet" aria-label={"Copy CLI snippet for " + p.title} onClick={() => navigator.clipboard.writeText(p.cliSnippet).then(() => setMessage("Snippet copied."), () => setMessage("Could not copy snippet."))}>Copy CLI snippet</button></>}
    </article>)}
    {writable && audit.prior_audit_id && <button type="button" onClick={() => api<{created:number;skipped:number}>("audits/" + encodeURIComponent(audit.id) + "/carry-forward-playbooks", {}).then(r => {setMessage(`Carried forward ${r.created}; skipped ${r.skipped}.`); setVersion(v => v + 1);}, () => setMessage("Could not carry forward playbooks."))}>{`Copy playbooks from ${comparison?.priorAudit.title || "prior audit"}`}</button>}
    {writable && <details><summary>Add collection playbook</summary><form onSubmit={e => {e.preventDefault(); const form = new FormData(e.currentTarget); const value = (key:string) => String(form.get(key) || ""); api("collection-playbooks", {auditId:audit.id, controlId:value("controlId"), title:value("title"), sourceSystem:value("sourceSystem"), owner:value("owner"), cadence:value("cadence"), expectedFormat:value("expectedFormat"), cliSnippet:value("cliSnippet"), steps:value("steps").split("\n").map(s => s.trim()).filter(Boolean)}).then(() => {setMessage("Playbook saved."); setVersion(v => v + 1);}, () => setMessage("Could not save playbook. Check the title, control and step count, then confirm the audit is open."));}}>
      <label>Title<input name="title" required/></label><label>Control<select name="controlId" defaultValue={audit.Control} required>{controls.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
      {[["sourceSystem","Source system"],["owner","Owner"],["expectedFormat","Expected format"]].map(([name,label]) => <label key={name}>{label}<input name={name}/></label>)}
      <label>Cadence<select name="cadence"><option value="">Select cadence</option>{choices.Frequency.map(f => <option key={f}>{f}</option>)}</select></label>
      <label>Steps, one per line (up to 100)<textarea name="steps"/></label><label>CLI snippet<textarea name="cliSnippet"/></label><button type="submit">Save playbook</button>
    </form></details>}
    {message && <p role={/^Could not/.test(message) ? "alert" : "status"}>{message}</p>}
  </section>;
}

/** Sample workspace routes use /sample/<slug>. Requests have no sample page, so that tile stays plain text there. */
const sampleSlug: Record<string,string> = { controls:"controls", "evidence-vault":"evidence" };
const pageLink = (route:string, query="") => sample ? (sampleSlug[route] ? "/sample/" + sampleSlug[route] + query : undefined) : "/" + route + query;
type Tone = "neutral"|"danger"|"warning"|"success";

function Tile({id, label, value, href, hint, tone, empty}:{id:string; label:string; value:string|number; href?:string; hint:string; tone:Tone; empty:boolean}) {
  return <li className="grid">{href ? <DrillLink href={href} label={label} value={value} hint={hint} tone={tone} empty={empty} testid={"audit-" + id}/> :
    <div className="drill-tile" data-tone={tone} data-empty={empty ? "" : undefined} data-drill={"audit-" + id}>
      <span className="drill-tile-label">{label}</span><span className="drill-tile-value">{value}</span>
      <span className="drill-tile-hint">{hint}</span></div>}</li>;
}

/** Open requests, control test, exceptions and expiring files. Each tile opens the records behind it. */
export function ReadinessTiles({audit, requests, control, exceptions, expiring}: {
  audit:Row; requests:number; control?:Row;
  /** Active exceptions, when this role can read them. */
  exceptions?:number;
  /** Evidence IDs that expire inside the audit period. Undefined until the period end is set. */
  expiring?:string[];
}) {
  const result = control?.["Test result"] || "Not run";
  const controlHref = control ? pageLink("controls", "?control=" + encodeURIComponent(control.id)) : undefined;
  const requestHref = pageLink("auditor", "?engagement=" + encodeURIComponent(audit.id) + "&status=Open");
  const expiringHref = expiring?.length ? pageLink("evidence-vault", "?ids=" + encodeURIComponent(expiring.join(","))) : undefined;
  const testTone: Tone = /^passed$/i.test(result) ? "success" : /^(failed|error)$/i.test(result) ? "danger" : "warning";
  return <section aria-label="Audit readiness summary" className="grid gap-2">
    <ul className="drill-tiles">
      <Tile id="requests" label={requests === 1 ? "Open request" : "Open requests"} value={requests} href={requestHref}
        hint={requestHref ? "Open in Auditor Portal" : "Requests appear in the Auditor Portal"} tone={requests ? "warning" : "neutral"} empty={!requests}/>
      <Tile id="test" label="Control test" value={result} href={controlHref} tone={control ? testTone : "neutral"} empty={!control}
        hint={controlHref ? "Open " + (control?.title || "the control") : "Select a control on this audit"}/>
      {exceptions !== undefined && <Tile id="exceptions" label="Active exceptions" value={exceptions} href={controlHref}
        hint={controlHref ? "Review them on the control" : "Select a control on this audit"} tone={exceptions ? "warning" : "neutral"} empty={!exceptions}/>}
      <Tile id="expiring" label="Files expiring in period" value={expiring ? expiring.length : "Not checked"} href={expiringHref}
        hint={!expiring ? "Set both period dates to check file expiry" : expiring.length ? "Open these files" : "No file expires during the period"}
        tone={expiring?.length ? "warning" : "neutral"} empty={!expiring?.length}/>
    </ul>
  </section>;
}

export function Audits({audit,data,action,downloadPack}:{audit:Row;data:Record<string,Row[]>;action?:(path:string,body:unknown,done:string,reload?:boolean)=>void;downloadPack:React.MouseEventHandler<HTMLAnchorElement>}) {
  const [sendEmail,setSendEmail] = useState(false);
  const [acceptError, setAcceptError] = useState("");
  const [acceptNotice, setAcceptNotice] = useState("");
  const preview = audit.preview as unknown as (Problem & {ready:boolean; population:{id:string;title:string;version:number;form:string}[]; excluded?:{id:string;reason:string}[]; requestPopulation?:{id:string;title:string}[]}) | undefined;
  const draw = audit.draw as unknown as {seed:string; selected:string[]; population:number; mode?:string} | undefined;
  const scope = (r:Row)=>r.Control===audit.Control;
  const ids = new Set((data["evidence-mapping"]||[]).filter(scope).map(m=>m.Evidence));
  const expiring = (data["evidence-vault"]||[]).filter(f=>(scope(f)||ids.has(f.id)) && f.expiresAt &&
    f.expiresAt.slice(0,10)>=audit["Period start"] && f.expiresAt.slice(0,10)<=audit["Period end"]);
  const requests = (data.auditor||[]).filter(r=>r.Audit===audit.id && r.Status==="Open");
  const control = (data.controls||[]).find(c=>c.id===audit.Control);
  const exceptions = (data.exceptions||[]).filter(e=>scope(e)&&e.State==="Approved"&&Date.parse(e.Expires)+86400000>Date.now());
  return <Surface><h3>Audit readiness</h3>
    {!sample && action && <CarryForward key={audit.id} audit={audit}/>}
    {!sample && <EngagementPanel auditId={audit.id} admin={!!action} controls={data.controls || []}/>}
    {!sample && <CollectionReceipts auditId={audit.id} admin={!!action} closed={!!audit.closedAt}/>}
    {action && !audit.closedAt && (data.auditor || []).filter(r => r.Audit === audit.id && r.Status === "Responded" && r.mode !== "requests" && r.form !== "receipt" && (r.file || r.objectId)).map(request => <form key={request.id} className="grid gap-2" onSubmit={event => { event.preventDefault(); const form = new FormData(event.currentTarget); setAcceptError(""); fetch(`/api/auditor/${encodeURIComponent(request.id)}/accept`, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({reason:form.get("reason")})}).then(async response => { if (!response.ok) { const body = await response.json().catch(() => ({})); throw Error(body.message || "Could not accept evidence."); } setAcceptNotice("Evidence accepted."); window.dispatchEvent(new Event("cisokit:records-changed")); }).catch(error => setAcceptError(error.message)); }}><strong>{request.title}</strong><label>Reason for acceptance<input name="reason" required/></label><button type="submit">Accept evidence</button></form>)}
    {acceptError && <p role="alert">{acceptError}</p>}{acceptNotice && <p role="status">{acceptNotice}</p>}
    <ComparisonPanel audit={audit} controls={data.controls || []} writable={!!action && !audit.closedAt}/>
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
      {action && !audit.closedAt && <button type="button" onClick={()=>action("audits/"+audit.id+"/sample",{mode:"requests"},"Missing file requests added to the Auditor Portal.")}>Sample requests for missing files</button>}
    </section>}
    {/* The server checks closure again while holding the engagement lock. */}
    {action && !audit.closedAt && <TicketDraw audit={audit.id}/>}
    {draw && draw.mode !== "tickets" && Array.isArray(draw.selected) && <details><summary>Recorded sample of {draw.selected.length} from {draw.population} {draw.mode==="requests"?(draw.population===1?"mapping receipt":"mapping receipts"):(draw.population===1?"evidence item":"evidence items")}</summary>
      <p>Selection seed <code>{draw.seed}</code></p>
      <ol>{draw.selected.map(id=><li key={id}>{data[draw.mode === "requests" ? "evidence-mapping" : "evidence-vault"]?.find(file=>file.id===id)?.title || "Earlier version (" + id.slice(0,8) + ")"}</li>)}</ol>
    </details>}
    <ReadinessTiles audit={audit} requests={requests.length} control={control} exceptions={data.exceptions ? exceptions.length : undefined}
      expiring={audit["Period end"] ? expiring.map(f => f.id) : undefined}/>
    {action && (
      <>
        <button type="button" disabled={!!audit.closedAt || !preview?.ready} title={audit.guidance}
          onClick={() =>
            action("audits/" + audit.id + "/sample", {mode:"files"}, "Sample added to the Auditor Portal.")
          }
        >
          Draw a reproducible sample
        </button>
        <a className="drill-quiet" href={"/api/pack/" + audit.id + "?format=zip"} onClick={downloadPack}>Download audit pack</a>
        {!audit.closedAt && audit["Auditor email"] && (
          <><EmailChoice label="Email the invite link" checked={sendEmail} onChange={setSendEmail}/>
          <button type="button"
            onClick={() =>
              action(
                "invite",
                { audit: audit.id, days: 45, sendEmail },
                "Auditor invite created.",
              )
            }
          >
            Invite the auditor
          </button></>
        )}
      </>
    )}
  </Surface>;
}

export function AuditList({ rows, onSave, ...props }: Omit<React.ComponentProps<typeof Audits>, "audit"> & {
  rows: Row[]; onSave?: SaveRecord;
}) {
  const [edit, setEdit] = useState<Row>();
  const [open, setOpen] = useState<Record<string, boolean>>({});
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
      renderTitle={audit => <details id={audit.id} onToggle={event => setOpen(current => ({...current, [audit.id]:event.currentTarget.open}))}>
        <summary className="cursor-pointer font-medium">{audit.title}</summary>
        <p>{audit.Scope}</p>
        <p>{[audit["Auditor email"], audit.Frequency].filter(Boolean).join(" · ")}</p>
        <p>{audit["Period start"] || "Start pending"} to {audit["Period end"] || "End pending"}</p>
        {open[audit.id] && <Audits audit={audit} {...props}/>}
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
      <label>Prior audit<select name="prior_audit_id" defaultValue={edit.prior_audit_id || ""}><option value="">No prior audit</option>{rows.filter(a => a.id !== edit.id).map(a => <option key={a.id} value={a.id}>{a.title}</option>)}</select></label>
      <label>Frequency<select name="Frequency" defaultValue={edit.Frequency}>
        <option value="">Select frequency</option>
        {choices.Frequency.map(f => <option key={f}>{f}</option>)}
      </select></label>
      {["Due date", "Period start", "Period end"].map(name =>
        <label key={name}>{name}<input name={name} type="date" defaultValue={edit[name]}/></label>)}
    </RecordSheet>}
  </section>;
}
