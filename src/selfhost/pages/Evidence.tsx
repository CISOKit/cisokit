import { useEffect, useRef, useState, type DragEvent } from "react";
import { Drawer } from "@/components/ui/drawer";
import { FileLock2, FileText, Lock, ShieldCheck, UploadCloud } from "lucide-react";
import { EmptyState, RecordTable, RowButton } from "@/components/ui/empty-state";
import { LinkRule } from "../uplift/evidence-storage/Review";
import { EvidencePreview } from "../uplift/evidence-preview/EvidencePreview";
import { EvidenceLineage } from "../uplift/evidence-preview/Lineage";
import { ReviewSheet } from "../uplift/evidence-preview/ReviewSheet";
import { VerdictPanel } from "../uplift/evidence-verdict/VerdictPanel";
import { CaptureRecordPanel } from "../uplift/evidence-integrity/CaptureRecordPanel";
import { InventorySummary } from "../uplift/evidence-preview/InventorySummary";
import { runQueue, sendFile, uploadError, type Item } from "../uplift/evidence-storage/upload";
import { checkFile, queueFiles } from "@/lib/evidence-upload";
import { FormValidationError, RecordSheet } from "@/components/ui/sheet";
import { formatDay } from "@/lib/format";
import { frameworkExamples } from "../../../selfhost/coverage.mjs";
import { StatusChip } from "../components/StatusChip";
type Row = Record<string,string>;
const hasAttachment = (row:Row) => !!row.object || String(row.inline) === "true";
const actions = {reassign:"Reassign owner", link:"Link to control", archive:"Archive selected", unarchive:"Unarchive", delete:"Delete"};
type Action = keyof typeof actions;
const refresh = () => window.dispatchEvent(new Event("cisokit:records-changed"));

export function Evidence({file,versions,audits}:{file:Row;versions:Row[];audits:Row[]}) {
  const own = versions.filter(v=>v.Evidence===file.id);
  return <div className="grid gap-2 text-sm">
    <p className="!m-0">{[file.form==="attestation"?"Written attestation":hasAttachment(file)?"File":"", file.expiresAt && "Expires " + formatDay(file.expiresAt)].filter(Boolean).join(" · ")}{" "}
      {hasAttachment(file) && <a href={"/api/file/"+file.id}>Download</a>}
    </p>
    {audits.map(a=>{
      const preview = a.preview as unknown as {population:{id:string;version:number}[]};
      const selected = preview?.population?.find(v=>v.id===file.id);
      return selected && <p className="!m-0" key={a.id}><a href={"/audits#"+a.id}>{a.title}</a> uses sealed version {selected.version}.</p>;
    })}
    {own.length > 0 && <section aria-label="File versions" className="grid gap-1">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">File versions</h4>
      <ol className="grid gap-1">{own.map(v=>
        <li key={v.Version}>Version {v.Version} · {formatDay(v.Uploaded, v.Uploaded)} <code title="SHA-256 is a file fingerprint. Compare it with the downloaded file to check for changes." tabIndex={0} className="text-xs [overflow-wrap:anywhere]">{v.Digest || "No stored digest"}</code></li>)}</ol>
    </section>}
  </div>;
}

/** Linked control chip. Links to the control record. */
export function ControlChip({ control }: { control?: Row }) {
  if (!control) return <span className="text-xs text-muted-foreground">No control linked</span>;
  const base = typeof location !== "undefined" && location.pathname.startsWith("/sample/") ? "/sample/controls" : "/controls";
  return <a href={base + "#control=" + encodeURIComponent(control.id)}
    className="inline-flex max-w-56 items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs font-medium !text-foreground !no-underline hover:border-border-strong">
    <ShieldCheck size={12} aria-hidden="true" className="shrink-0 text-primary"/><span className="truncate">{control.title}</span>
  </a>;
}

export function EvidenceVault({ archived = false, downloadable = false, rows, controls, versions, audits, crosswalk = [], mappings = [], writable, createOpen, onCreateOpenChange }: {
  rows: Row[]; controls: Row[]; versions: Row[]; audits: Row[]; writable?: boolean; archived?: boolean; downloadable?: boolean;
  /** Control to requirement links and evidence to control mappings, used for the framework filter. */
  crosswalk?: Row[]; mappings?: Row[];
  createOpen?: boolean; onCreateOpenChange?: (open: boolean) => void;
}) {
  const [seed,setSeed] = useState<Row>();
  const [link, setLink] = useState<Row>();
  const [batch, setBatch] = useState<{ids:string[]; rows:Row[]; rule?:string; action:Action; clear?: () => void}>();
  const batchRows = batch?.rows ?? [];
  const lockedDelete = batch?.action === "delete" && batchRows.length > 0 && batchRows.every(row => String(row.locked) === "true");
  const [queue, setQueue] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<string[]>([]);
  const [version, setVersion] = useState(false);
  const [review,setReview] = useState<Row>();
  const pending = useRef(new Map<number,AbortController>());
  const single = useRef<AbortController | null>(null);
  const [inspected, inspect] = useState<string>();
  const record = rows.find(row => row.id === inspected);
  const [progress,setProgress] = useState<number>();
  useEffect(() => {
    const uploads = pending.current;
    return () => {
      for (const controller of uploads.values()) controller.abort();
      single.current?.abort();
    };
  },[]);
  function updateItem(id:number,patch:Partial<Item>) {
    setQueue(items => items.map(item => item.id === id ? {...item,...patch} : item));
  }
  const picker = useRef<HTMLInputElement>(null);
  const [edit, setEdit] = useState<Row>();
  const [upload, setUpload] = useState<File>();
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [downloading, setDownloading] = useState(false);
  async function downloadZip(ids: string[]) {
    if (downloading) return false;
    setDownloading(true);
    setNotice("Preparing ZIP...");
    setProblem("");
    try {
      const response = await fetch("/api/evidence/zip", {
        method:"POST", redirect:"error", headers:{"Content-Type":"application/json"}, body:JSON.stringify({ids}),
      });
      if (!response.ok || !response.headers.get("Content-Type")?.startsWith("application/zip")) {
        setNotice("");
        setProblem(response.status === 413 ? "Select up to 500 records and 32 MB of attachments." :
          response.status === 422 ? "These records have no attachments." :
          response.status === 409 ? "A file failed verification. Check the original before downloading." :
          "Could not download these files. Refresh the list and try again.");
        return false;
      }
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(await response.blob());
      anchor.download = "evidence.zip";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
      setNotice("ZIP download started. Records without attachments were skipped.");
    } catch {
      setNotice("");
      setProblem("Download interrupted. Try again.");
    } finally { setDownloading(false); }
    return false;
  }
  const [dragging, setDragging] = useState(false);
  const current: Row | undefined = edit ?? (createOpen ? {} : undefined);
  function start(row: Row = {}) {
    setProblem("");
    setUpload(undefined);
    setSnapshot(mappings.filter(m => m.Evidence === row.id).map(m => m.Control));
    setEdit(row);
  }
  function enqueue(files: FileList) {
    if (busy || !files.length) return;
    setNotice("");
    setProblem("");
    const items = queueFiles(Array.from(files));
    if (items.length === 1 && !queue.length && !items[0].reason) {
      start();
      setUpload(items[0].file);
    } else {
      const next = [...queue, ...items];
      setQueue(next);
      if (next.every(item => item.status === "failed"))
        setNotice("0 files saved, " + next.length + " failed. Check the reasons in the queue.");
    }
  }
  function close() {
    if (single.current) return;
    setVersion(false);
    setEdit(undefined);
    setUpload(undefined);
    onCreateOpenChange?.(false);
  }
  const drop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    enqueue(event.dataTransfer.files);
  };
  const byId = new Map(controls.map(c => [c.id, c]));
  // Evidence supports a framework when one of its controls is linked to a requirement that framework maps.
  const controlsOf = (row: Row) => [row.Control, ...mappings.filter(m => m.Evidence === row.id).map(m => m.Control)].filter(Boolean);
  const frameworksOf = (row: Row) => {
    const ids = new Set(controlsOf(row));
    const requirements = new Set(crosswalk.filter(link => ids.has(link.Control)).map(link => link.Requirement));
    return [...new Set(frameworkExamples.filter(e => requirements.has(e.requirement)).map(e => e.library))];
  };
  return <section className="min-w-0 space-y-4" data-evidence-vault="">
    {downloadable && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <a href={archived ? "/evidence-vault" : "/evidence-vault?archived=1"}>{archived ? "Back to active evidence" : "Show archived"}</a>
      {archived ? <strong>Archived evidence</strong> : writable && <a href="/audits" title="Open an engagement to find its collection playbooks">Collection playbooks</a>}
    </div>}
    <InventorySummary rows={rows} archived={archived}/>
    {record && <Drawer open title={record.title} onClose={() => inspect(undefined)}>
      <div className="grid gap-3 text-sm">
        {String(record.locked) === "true" && <p>{record.lockReason || "Locked for audit."}</p>}
        {record.object && <p>Sealed files are encrypted. Compare the file fingerprint below with the downloaded version to check for changes.</p>}
        <p>{record.reviewState || record.decision || "Unreviewed"}{record.reviewer && " by " + record.reviewer}</p>
        {record.note && <p className="whitespace-pre-wrap">{record.note}</p>}
        {downloadable && <EvidenceLineage row={record}/>}
        <Evidence file={record} versions={versions} audits={audits}/>
      </div>
    </Drawer>}
    {writable && !archived && <div role="group" aria-label="Upload evidence"
      onDragOver={event => { event.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)} onDrop={drop}
      className={"flex flex-wrap items-center gap-4 rounded-xl border-2 border-dashed px-5 py-4 transition-colors " +
        (dragging ? "border-primary bg-primary/5" : "border-border-strong/50 bg-surface/60")}>
      <span aria-hidden="true" className="grid size-10 place-items-center rounded-full bg-card ring-1 ring-border">
        <UploadCloud size={20} className="text-primary"/>
      </span>
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="font-semibold">{dragging ? "Release to add files" : "Drop files here or browse"}</span>
        <span className="text-sm text-muted-foreground">Up to 25 MiB per file. Executable files are blocked. Each upload is encrypted and keeps its version history.</span>
      </div>
      <input ref={picker} hidden multiple disabled={busy} type="file" aria-label="Choose evidence file" onChange={e => {
        if (e.target.files?.length) enqueue(e.target.files);
        e.target.value = "";
      }}/>
      <button type="button" disabled={busy} onClick={() => picker.current?.click()}
        className="!w-auto !rounded-lg !border !border-border-strong !bg-card !px-3 !py-2 !text-sm !font-semibold !text-foreground hover:!bg-surface">Browse files</button>
    </div>}
    {writable && !!queue.length && <form className="grid gap-3 rounded-xl border border-border p-4" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const fields = new FormData(event.currentTarget);
      setBusy(true);
      setNotice("");
      try {
        setNotice(await runQueue(queue,fields,pending.current,updateItem));
        refresh();
      } catch { setProblem("Could not start the upload. Reload and try again."); }
      finally { setBusy(false); }
    }}>
      <strong>Upload queue</strong>
      <div className="flex flex-wrap gap-4">
        <label>Batch owner (optional)<input name="Owner" maxLength={16000} disabled={busy}/></label>
        <label>Batch control (optional)<select name="Control" disabled={busy}>
          <option value="">No control</option>
          {controls.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
        </select></label>
      </div>
      <ul aria-live="polite">{queue.map(({id,file,status,reason,progress},index) => <li key={id} className="flex flex-wrap items-center gap-3 border-t py-2 text-sm">
        <span className="min-w-0 flex-1 break-all">{file.name}</span>
        <strong>{status}{reason && ": " + reason}</strong>
        {status === "uploading" && <>
          <progress aria-label={file.name} value={progress} max={100}/>
          {progress === 100 ? "Verifying" : progress + "%"}
        </>}
        {(status === "queued" || (status === "uploading" && progress !== 100)) &&
          <RowButton onClick={() => {
            pending.current.get(id)?.abort();
            updateItem(id,{status:"cancelled"});
          }}>Cancel upload</RowButton>}
        {!busy && (status === "failed" || status === "cancelled") && !checkFile(file) &&
          <RowButton onClick={() => updateItem(id,{status:"queued",reason:undefined,progress:0})}>Retry</RowButton>}
        {status !== "saved" && !checkFile(file) && <details>
          <summary className="cursor-pointer">Override batch settings</summary>
          <label>Owner for {file.name}<input name={"owner-" + index} maxLength={16000} disabled={busy} placeholder="Use batch owner"/></label>
          <label>Control for {file.name}<select name={"control-" + index} disabled={busy}>
            <option value="">Use batch control</option>
            {controls.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
          </select></label>
        </details>}
        {!busy && status !== "saved" && <RowButton onClick={() => {
          setQueue(queue.filter((_,i) => i !== index));
          setNotice("");
        }}>Remove</RowButton>}
      </li>)}</ul>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy || !queue.some(item => item.status === "queued")}>Upload queued files</button>
        {queue.some(item => item.status === "failed" && !checkFile(item.file)) &&
          <button type="button" disabled={busy} onClick={() => {
            setNotice("");
            setQueue(queue.map(item => item.status === "failed" && !checkFile(item.file) ? {...item, status:"queued", reason:undefined} : item));
          }}>Requeue failed uploads</button>}
        <button type="button" disabled={busy} onClick={() => { setQueue([]); setNotice(""); }}>Clear queue</button>
      </div>
    </form>}

    {problem && <p role="alert">{problem}</p>}
    {notice && <p role="status">{notice}</p>}
    <RecordTable label="Evidence" rows={rows} selectable={!!writable || downloadable}
      toolbar={downloadable ? shown => <RowButton disabled={downloading || !shown.length}
        title="Download attachments for all filtered records, up to 32 MB"
        onClick={() => void downloadZip(shown.map(row => row.id))}>{downloading ? "Preparing ZIP..." : "Download all (ZIP)"}</RowButton> : undefined}
      bulkActions={[
        ...(downloadable ? [{label:"Download selected (ZIP)", title:"Save selected attachments and a list of file fingerprints", run:downloadZip}] : []),
        ...(Object.keys(actions) as Action[]).filter(action => writable && (archived === (action === "unarchive")))
          .map(action => ({label:actions[action], run:(ids:string[], clear:() => void) => {
            const selected = new Set(ids);
            setBatch({action,ids,clear,rows:rows.filter(row => selected.has(row.id))});
            return false;
          }})),
      ]} status={row => String(row.inline) === "true" ? "Legacy file" : row.freshness || (!row.object ? "Missing" : row.Status || "Unreviewed")}
      urlKey="evidence-vault" exportName="evidence" savedViews
      searchText={row => [row.Description, row.Tags, ...controlsOf(row).map(id => byId.get(id)?.title)].join(" ")}
      due={row => row.expiresAt} dueLabel="Expires" statusFilterMin={1}
      filters={[
        { label: "Framework", plural: "frameworks", values: frameworksOf },
        { label: "Review", plural: "decisions", values: row => [row.reviewState || row.decision || "Unreviewed"] },
        { label: "Owner", plural: "owners", values: row => [row.Owner || "Unassigned"] },
      ]}
      columns={[
        { label: "Linked control", render: row => controlsOf(row).length ? <div className="flex flex-wrap gap-1">{[...new Set(controlsOf(row))].map(id => <ControlChip key={id} control={byId.get(id)}/>)}</div> : <ControlChip/> },
        { label: "Form", className: "whitespace-nowrap", render: row => <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          {row.form === "attestation" ? <><FileText size={14} aria-hidden="true"/>Attestation</> : String(row.inline) === "true" ? "Legacy file" : row.object ? <><FileLock2 size={14} aria-hidden="true"/><button className="compliance-action" type="button" aria-haspopup="dialog" onClick={() => inspect(row.id)} aria-label="Sealed file. Encrypted with a SHA-256 fingerprint to check for changes." title="Encrypted with a SHA-256 fingerprint to check for changes.">Sealed file</button></> : "Description only"}
        </span> },
      ]}
      empty={archived ? <EmptyState message="No archived evidence."/> : <EmptyState icon={UploadCloud} message={writable ? "Save a file or written attestation to support a control." : "This vault holds files and written attestations. Ask a control owner to add evidence."}
        action={writable ? "New evidence" : undefined} onAction={() => start()}/>}
      renderTitle={file => <article id={file.id} className="record-title grid gap-0.5">
        <h3 className="!m-0 !text-sm !font-semibold">{file.title} {String(file.locked) === "true" && <button type="button" className="compliance-action inline-flex items-center gap-1" aria-haspopup="dialog" onClick={() => inspect(file.id)}><Lock size={14} aria-hidden="true"/><StatusChip inline label="Locked" tone="info"/><span className="sr-only">{file.lockReason}</span></button>}</h3>
        {file.decision && <button type="button" className="compliance-action text-left text-xs font-medium" aria-haspopup="dialog" onClick={() => inspect(file.id)}>{file.decision} by {file.reviewer} on {formatDay(file.reviewedAt)}</button>}
        {!file.decision && file.reviewState === "Review outdated" && <button type="button" className="compliance-action text-left text-xs font-medium" aria-haspopup="dialog" onClick={() => inspect(file.id)}>Review outdated. An earlier version was reviewed.</button>}
        {file.Description && <span className="line-clamp-1 text-xs text-muted-foreground">{file.Description}</span>}
      </article>}
      detail={file => <>
        {file.Description && <p className="!m-0 text-sm">{file.Description}</p>}
        {file.Tags && <p><strong>Tags</strong> {file.Tags}</p>}
        {file.note && <p className="whitespace-pre-wrap"><strong>Review note</strong> {file.note}</p>}
        {downloadable && <VerdictPanel key={[file.id,file.updated,file.reviewId].join(":")} row={file} onReview={writable && !archived ? () => setReview(file) : undefined}/>}
        {downloadable && <CaptureRecordPanel key={["capture",file.id,file.updated,file.revision].join(":")} evidenceId={file.id} writable={writable} archived={archived}/>}
        {downloadable && <EvidencePreview key={file.revision || file.id} row={file}/>}
        {downloadable && <EvidenceLineage key={"lineage-" + (file.revision || file.id)} row={file}/>}
        <Evidence file={file} versions={versions} audits={audits}/>
      </>}
      actions={writable ? (row => archived ? <RowButton onClick={() => setBatch({action:"unarchive",ids:[row.id],rows:[row]})}>Unarchive</RowButton> : <>
        <RowButton primary onClick={() => start(row)}>Edit</RowButton>
        {String(row.locked) !== "true" && controls.some(c => !controlsOf(row).includes(c.id)) && <RowButton onClick={() => setLink(row)}>Link to control</RowButton>}
        <RowButton disabled={String(row.reviewLocked) === "true"} title={String(row.reviewLocked) === "true" ? "Only the reviewer or an administrator can change this decision." : undefined} onClick={() => setReview(row)}>{row.decision ? "Edit review" : "Review evidence"}</RowButton>
        {!!controls.length && (row.Owner || row.Tags?.replace(/[,\s]/g,"")) &&
          <RowButton onClick={()=>setSeed(row)}>Link by rule</RowButton>}
        <RowButton title="Replace the attachment and keep the previous version" onClick={() => { start(row); setVersion(true); }}>Upload new version</RowButton>
        <RowButton onClick={() => setBatch({action:"delete",ids:[row.id],rows:[row]})}>Delete</RowButton>
      </>) : undefined}/>
    {seed && writable && <LinkRule seed={seed} rows={rows} close={()=>setSeed(undefined)}
      select={(matches,rule)=>setBatch({action:"link",ids:matches.map(row=>row.id),rows:matches,rule})}/>}
    {review && writable && <ReviewSheet row={review} close={()=>setReview(undefined)} refresh={refresh}/>}
    {batch && writable && <RecordSheet title={lockedDelete ? "Locked for audit" : actions[batch.action]} submitLabel={lockedDelete ? "Skip locked items" : actions[batch.action]}
      onClose={() => setBatch(undefined)} description={<>
        <details open className="compliance-list"><summary>{batch.ids.length === 1 ? batchRows[0]?.title : batch.ids.length + " selected items"}</summary>
          <ul className="max-h-36 list-disc overflow-auto pl-5">{batchRows.map(row => <li key={row.id}>{row.title}{String(row.locked) === "true" && " (locked)"}</li>)}</ul>
        </details>
        {batch.rule && <p><strong>{batch.rule}</strong>. Review the list before linking.</p>}
        {!lockedDelete && <p>{batch.action === "delete" ? "Delete drafts and their control links? You cannot undo this here." :
          batch.action === "archive" ? "Move these records out of the active vault. Files, links and versions are kept." :
          batch.action === "unarchive" ? "Return these records to the active vault." :
          batch.action === "link" ? "Add this control without removing existing links." : "Replace the current owner on each draft. Written attestations will be sealed again."}</p>}
        <p>{lockedDelete ? "All selected items are locked for audit. Nothing will change." : "Locked audit items will be skipped."}{!archived && " Use Edit to create a new version."}</p>
      </>} onSave={async data => {
        const {api} = await import("../api");
        const results: {status:string; id:string}[] = [];
        for (let i = 0; i < batch.ids.length; i += 100) {
          const ids = batch.ids.slice(i,i+100);
          const expected = Object.fromEntries(batchRows.filter(row => ids.includes(row.id)).map(row => [row.id, {
            revision:row.revision ?? "", locked:String(row.locked) === "true", updated:row.updated,
          }]));
          try {
            const response = await api<{results:{status:string; id:string}[]}>("evidence/bulk", {ids, expected, action:batch.action, ...Object.fromEntries(data)});
            results.push(...response.results);
          } catch { results.push(...ids.map(id => ({id,status:"unconfirmed"}))); }
        }
        const count = (status:string) => results.filter(r => r.status === status).length;
        const saved = count("saved"), locked = count("locked"), unchanged = count("unchanged");
        const failed = results.filter(r => !["saved","locked","unchanged","changed"].includes(r.status));
        const names = failed.slice(0, 5).map(r => rows.find(row => row.id === r.id)?.title ?? "Unavailable item");
        setNotice([locked && locked + (locked === 1 ? " locked audit item skipped" : " locked audit items skipped"),
          saved + (saved === 1 ? " item " : " items ") + ({archive:"archived", unarchive:"restored", delete:"deleted", link:"linked", reassign:"reassigned"}[batch.action]),
          unchanged && unchanged + " unchanged", count("changed") && count("changed") + " changed since selection. Review before retrying.",
          failed.length && failed.length + " unconfirmed (" + names.join(", ") + (failed.length > 5 ? ", ..." : "") + "). Refresh to check."].filter(Boolean).join(". "));

        batch.clear?.();
        refresh();
      }}>
      {batch.action === "reassign" && <label>New owner<input name="Owner" required pattern=".*\S.*" maxLength={16000}/></label>}
      {batch.action === "link" && <label>Control<select required name="Control"><option value="">Select a control</option>
        {controls.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
      </select></label>}
    </RecordSheet>}
    {link && writable && <RecordSheet title="Link to control" description={link.title} onClose={() => setLink(undefined)}
      onSave={async data => {
        const mapping = { title: link.title, Evidence: link.id, Control: String(data.get("Control")), Rationale: String(data.get("Rationale")) };
        const { api } = await import("../api");
        await api("data/evidence-mapping", mapping);
        setNotice("Control linked");
        refresh();
      }}>
      <label>Control<select name="Control" required>
        <option value="">Select a control</option>
        {controls.filter(c => !controlsOf(link).includes(c.id)).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
      </select></label>
      <label>Rationale<textarea name="Rationale"/></label>
    </RecordSheet>}
    {current && writable && <RecordSheet title={version ? "Upload new version" : current.id ? "Edit evidence" : "New evidence"} onClose={close}
      onSave={async data => {
        const selected = upload || data.get("file");
        const file = selected instanceof File && selected.name ? selected : undefined;
        if (file && checkFile(file)) throw new FormValidationError(checkFile(file));
        if (current.form === "attestation" && !file && !data.has("form"))
          throw new FormValidationError("Keep the attestation checked or attach a file.");
        data.delete("file");
        const body = {...Object.fromEntries(data), links:data.getAll("links"),
          expectedLinks:snapshot, expectedRevision:current.revision ?? "",
          expectedUpdated:current.updated};
        const {api, RequestError} = await import("../api");
        const newVersion = current.id && (version || String(current.locked) === "true" || (file && hasAttachment(current)));
        try {
          const path = newVersion ? "evidence/" + encodeURIComponent(current.id) + "/version" : "data/evidence-vault";
          if (file) {
            single.current = new AbortController();
            setProgress(0);
          }
          const result = file ? await sendFile(path,body,file,single.current!.signal,setProgress)
            : await api<{version?:number}>(path,body);
          setNotice(result.version ? "Version " + result.version + " saved" : "Evidence saved");

          refresh();
        } catch (error) {
          if (error instanceof RequestError && error.status === 409)
            throw new FormValidationError("This record changed or was locked. Refresh and review the latest version.");
          if (error instanceof RequestError && error.status === 400)
            throw new FormValidationError("Check the title, control, file type and any written attestation.");
          if (file) throw new FormValidationError(uploadError(error));
          throw error;
        } finally {
          single.current = null;
          setProgress(undefined);
        }
      }}>
      {progress !== undefined && <div role="status">
        <progress aria-label="Upload progress" value={progress} max={100}/>
        {progress === 100 ? " Verifying" : <> {progress}% <RowButton onClick={()=>single.current?.abort()}>Cancel upload</RowButton></>}
      </div>}
      {current.id && <input type="hidden" name="id" value={current.id}/>}
      <label>Title<input required name="title" defaultValue={current.title || upload?.name}/></label>
      {(version || String(current.locked) === "true") && <p>Saving creates a new version. Audits keep the sealed original.</p>}
      <label>Owner<input name="Owner" defaultValue={current.Owner}/></label>
      <label>Primary control<select name="Control" defaultValue={current.Control}>
        <option value="">Select a control</option>
        {controls.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
      </select></label>
      {!!controls.length && <details>
        <summary className="cursor-pointer">Additional controls</summary>
        <div className="max-h-52 space-y-2 overflow-auto py-2">{controls.map(row =>
          <label key={row.id} className="!flex items-center"><input type="checkbox" name="links" value={row.id}
            defaultChecked={snapshot.includes(row.id)}/>{row.title}</label>)}</div>
      </details>}
      <label>Tags (comma separated)<input name="Tags" defaultValue={current.Tags}/></label>
      <label>Cadence days<input type="number" name="Cadence days" min={1} max={3660} defaultValue={current["Cadence days"]}/>
        <span className="font-normal">Leave blank to use control deadlines. The earliest deadline applies.</span></label>
      <label>Description<textarea name="Description" defaultValue={current.Description}/></label>
      {upload ? <p className="flex items-center gap-2">{upload.name}
        <button type="button" onClick={() => setUpload(undefined)}
          className="!w-auto !rounded-md !border !border-border-strong !bg-card !px-2 !py-1 !text-xs !text-foreground">Remove file</button></p> :
        <label>{hasAttachment(current) ? "Replace attachment" : "Evidence file"}<input className="compliance-file" type="file" required={version} name="file" onChange={e => {
          const file = e.target.files?.[0];
          e.target.setCustomValidity(file ? checkFile(file) : "");
        }}/></label>}
      {!version && (!hasAttachment(current) || current.form === "attestation") && <label className="!flex items-start gap-2 !font-normal">
        <input type="checkbox" name="form" value="attestation" defaultChecked={current.form === "attestation"}/>
        Seal the description as a written attestation. Auditors may see the title, owner, description, control and editor if sampled.
      </label>}
      {!version && !hasAttachment(current) && <p className="text-sm text-muted-foreground">For a written attestation, enter a description and select the checkbox. A file takes precedence. Without either, a new record cannot be sampled as evidence. <a href="/help/written-evidence">When to use written evidence</a></p>}
    </RecordSheet>}
  </section>;
}
