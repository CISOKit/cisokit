import { useRef, useState, type DragEvent } from "react";
import { FileLock2, FileText, Lock, ShieldCheck, UploadCloud } from "lucide-react";
import { EmptyState, RecordTable, RowButton } from "@/components/ui/empty-state";
import { RecordSheet, type SaveRecord } from "@/components/ui/sheet";
import { formatDay } from "@/lib/format";
import { frameworkExamples } from "../../../selfhost/coverage.mjs";
import { StatusChip } from "../components/StatusChip";
type Row = Record<string,string>;

export function Evidence({file,versions,audits}:{file:Row;versions:Row[];audits:Row[]}) {
  const own = versions.filter(v=>v.Evidence===file.id);
  return <div className="grid gap-2 text-sm">
    <p className="!m-0">{[file.form==="attestation"?"Written attestation":file.object?"File":"", file.freshness, file.expiresAt && "Expires " + formatDay(file.expiresAt)].filter(Boolean).join(" · ")}{" "}
      {file.object && <a href={"/api/file/"+file.id}>Download</a>}
    </p>
    {audits.map(a=>{
      const preview = a.preview as unknown as {population:{id:string;version:number}[]};
      const selected = preview?.population?.find(v=>v.id===file.id);
      return selected && <p className="!m-0" key={a.id}><a href={"/audits#"+a.id}>{a.title}</a> uses sealed version {selected.version}.</p>;
    })}
    {own.length > 0 && <section aria-label="File versions" className="grid gap-1">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">File versions</h4>
      {file.object && <p className="!m-0 text-muted-foreground">Edit this record and attach a new file to add a version.</p>}
      <ol className="grid gap-1">{own.map(v=>
        <li key={v.Version}>Version {v.Version} · {formatDay(v.Uploaded, v.Uploaded)} <code className="text-xs [overflow-wrap:anywhere]">{v.Digest || "No stored digest"}</code></li>)}</ol>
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

export function EvidenceVault({ rows, controls, versions, audits, crosswalk = [], mappings = [], onSave, createOpen, onCreateOpenChange }: {
  rows: Row[]; controls: Row[]; versions: Row[]; audits: Row[]; onSave?: SaveRecord;
  /** Control to requirement links and evidence to control mappings, used for the framework filter. */
  crosswalk?: Row[]; mappings?: Row[];
  createOpen?: boolean; onCreateOpenChange?: (open: boolean) => void;
}) {
  const [link, setLink] = useState<Row>();
  const [extra, setExtra] = useState<Row[]>([]);
  const [version, setVersion] = useState(false);
  const reviewKey = (file: Row) => "evidence-review:" + file.id + ":" + file.updated;
  const [reviewed, setReviewed] = useState(() => {
    try { return new Set(rows.map(reviewKey).filter(key => sessionStorage.getItem(key) === "1")); }
    catch { return new Set<string>(); }
  });
  function toggleReview(file: Row) {
    const next = new Set(reviewed);
    const key = reviewKey(file);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setReviewed(next);
    try {
      if (next.has(key)) sessionStorage.setItem(key, "1");
      else sessionStorage.removeItem(key);
    } catch { setProblem("Browser storage unavailable. Review marks last until you leave this page."); }
  }
  const picker = useRef<HTMLInputElement>(null);
  const [edit, setEdit] = useState<Row>();
  const [upload, setUpload] = useState<File>();
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  // The page header "New evidence" button opens a blank record through createOpen.
  const current = edit ?? (createOpen ? {} : undefined);
  function start(row: Row = {}, files?: FileList | null) {
    if (files && files.length !== 1) {
      setProblem("Choose one file at a time.");
      return;
    }
    const file = files?.[0];
    if (file && (!file.size || file.size > 4000000)) {
      setProblem("Choose a nonempty file up to 4 MB.");
      return;
    }
    setProblem("");
    setUpload(file);
    setEdit(row);
  }
  function close() {
    setVersion(false);
    setEdit(undefined);
    setUpload(undefined);
    onCreateOpenChange?.(false);
  }
  const drop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    start({}, event.dataTransfer.files);
  };
  const byId = new Map(controls.map(c => [c.id, c]));
  // Evidence supports a framework when one of its controls is linked to a requirement that framework maps.
  const controlsOf = (row: Row) => [row.Control, ...[...mappings, ...extra].filter(m => m.Evidence === row.id).map(m => m.Control)].filter(Boolean);
  const frameworksOf = (row: Row) => {
    const ids = new Set(controlsOf(row));
    const requirements = new Set(crosswalk.filter(link => ids.has(link.Control)).map(link => link.Requirement));
    return [...new Set(frameworkExamples.filter(e => requirements.has(e.requirement)).map(e => e.library))];
  };
  return <section className="min-w-0 space-y-4" data-evidence-vault="">
    {onSave && <p>For repeat collections, open an engagement in <a href="/audits">Audit Manager</a> and choose Show details to find collection playbooks.</p>}
    {onSave && <div role="group" aria-label="Upload evidence"
      onDragOver={event => { event.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)} onDrop={drop}
      className={"flex flex-wrap items-center gap-4 rounded-xl border-2 border-dashed px-5 py-4 transition-colors " +
        (dragging ? "border-primary bg-primary/5" : "border-border-strong/50 bg-surface/60")}>
      <span aria-hidden="true" className="grid size-10 place-items-center rounded-full bg-card ring-1 ring-border">
        <UploadCloud size={20} className="text-primary"/>
      </span>
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="font-semibold">{dragging ? "Release to seal this file" : "Drop a file to seal it as evidence"}</span>
        <span className="text-sm text-muted-foreground">One file up to 4 MB. Each upload is encrypted and keeps its version history.</span>
      </div>
      <input ref={picker} hidden type="file" aria-label="Choose evidence file" onChange={e => {
        if (e.target.files?.length) start({}, e.target.files);
        e.target.value = "";
      }}/>
      <button type="button" onClick={() => picker.current?.click()}
        className="!w-auto !rounded-lg !border !border-border-strong !bg-card !px-3 !py-2 !text-sm !font-semibold !text-foreground hover:!bg-surface">Browse files</button>
    </div>}
    {onSave && !!rows.length && <p className="text-xs text-muted-foreground">Review marks apply to this version in this browser tab only. They do not change evidence freshness.</p>}
    {problem && <p role="alert">{problem}</p>}
    {notice && <p role="status">{notice}</p>}
    <RecordTable label="Evidence" rows={rows} status={row => row.freshness || (!row.object ? "Missing" : row.Status || "Unreviewed")}
      urlKey="evidence-vault" exportName="evidence" savedViews
      searchText={row => [row.Description, byId.get(row.Control)?.title].join(" ")}
      due={row => row.expiresAt} dueLabel="Expires" statusFilterMin={1}
      filters={[
        { label: "Framework", plural: "frameworks", values: frameworksOf },
        { label: "Owner", plural: "owners", values: row => [row.Owner || "Unassigned"] },
      ]}
      columns={[
        { label: "Linked control", render: row => controlsOf(row).length ? <div className="flex flex-wrap gap-1">{[...new Set(controlsOf(row))].map(id => <ControlChip key={id} control={byId.get(id)}/>)}</div> : <ControlChip/> },
        { label: "Form", className: "whitespace-nowrap", render: row => <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          {row.form === "attestation" ? <><FileText size={14} aria-hidden="true"/>Attestation</> : row.object ? <><FileLock2 size={14} aria-hidden="true"/>Sealed file</> : "Description only"}
        </span> },
      ]}
      empty={<EmptyState icon={UploadCloud} message={onSave ? "Save a file or written attestation to support a control." : "This vault holds files and written attestations. Ask a control owner to add evidence."}
        action={onSave ? "New evidence" : undefined} onAction={() => start()}/>}
      renderTitle={file => <article id={file.id} className="record-title grid gap-0.5">
        <h3 className="!m-0 !text-sm !font-semibold">{file.title} {String(file.locked) === "true" && <span className="inline-flex items-center gap-1"><Lock size={14} aria-hidden="true"/><StatusChip label="Locked" tone="info"/><span className="sr-only">{file.lockReason}</span></span>}</h3>
        {file.Description && <span className="line-clamp-1 text-xs text-muted-foreground">{file.Description}</span>}
      </article>}
      detail={file => <>
        {file.Description && <p className="!m-0 text-sm">{file.Description}</p>}
        <Evidence file={file} versions={versions} audits={audits}/>
      </>}
      actions={onSave && (row => <>
        {String(row.locked) !== "true" && <RowButton onClick={() => start(row)}>Edit</RowButton>}
        {String(row.locked) !== "true" && controls.some(c => !controlsOf(row).includes(c.id)) && <RowButton onClick={() => setLink(row)}>Link to control</RowButton>}
        <RowButton onClick={() => toggleReview(row)}>{reviewed.has(reviewKey(row)) ? "Reviewed (undo)" : "Mark reviewed"}</RowButton>
        <RowButton onClick={() => { start(row); setVersion(true); }}>Upload new version</RowButton>
      </>)}/>
    {link && onSave && <RecordSheet title="Link to control" description={link.title} onClose={() => setLink(undefined)}
      onSave={async data => {
        const mapping = { title: link.title, Evidence: link.id, Control: String(data.get("Control")), Rationale: String(data.get("Rationale")) };
        const { api } = await import("../api");
        await api("data/evidence-mapping", mapping);
        setExtra(previous => [...previous, mapping]);
      }}>
      <label>Control<select name="Control" required>
        <option value="">Select a control</option>
        {controls.filter(c => !controlsOf(link).includes(c.id)).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
      </select></label>
      <label>Rationale<textarea name="Rationale"/></label>
    </RecordSheet>}
    {current && onSave && <RecordSheet title={version ? "Upload new version" : current.id ? "Edit evidence" : "New evidence"} onClose={close}
      onSave={async data => {
        if (upload) data.set("file", upload);
        if (version && current.id) {
          const selected = data.get("file");
          if (!(selected instanceof File) || !selected.size) throw Error("Choose a file");
          const encoded = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1]);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(selected);
          });
          const { api } = await import("../api");
          const result = await api<{version:number}>("evidence/" + encodeURIComponent(current.id) + "/version", {file:encoded, title:String(data.get("title") || ""), Description:String(data.get("Description") || "")});
          setNotice(`Version ${result.version} saved`);
          window.dispatchEvent(new Event("cisokit:records-changed"));
        } else await onSave(data);
      }}>
      {current.id && <input type="hidden" name="id" value={current.id}/>}
      <label>Title<input required name="title" defaultValue={current.title || upload?.name}/></label>
      {version && <p>The current version stays on file for audits that already used it.</p>}
      {!version && <><label>Owner<input name="Owner" defaultValue={current.Owner}/></label>
      <label>Control<select name="Control" defaultValue={current.Control}>
        <option value="">Select a control</option>
        {controls.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
      </select></label>
      </>}
      <label>Description<textarea name="Description" defaultValue={current.Description}/></label>
      {upload ? <p className="flex items-center gap-2">{upload.name}
        <button type="button" onClick={() => setUpload(undefined)}
          className="!w-auto !rounded-md !border !border-border-strong !bg-card !px-2 !py-1 !text-xs !text-foreground">Remove file</button></p> :
        <label>Evidence file<input type="file" required={version} name="file" onChange={e => {
          const file = e.target.files?.[0];
          e.target.setCustomValidity(file && (!file.size || file.size > 4000000) ? "Choose a nonempty file up to 4 MB." : "");
        }}/></label>}
      {!version && (!current.object || current.form === "attestation") && <label className="!flex items-start gap-2 !font-normal">
        <input type="checkbox" name="form" value="attestation" defaultChecked={current.form === "attestation"}/>
        Seal the description as a written attestation. Auditors may see the title, owner, description, control and editor if sampled.
      </label>}
      {!version && <p className="text-sm text-muted-foreground">For a written attestation, enter a description and select the checkbox. A file takes precedence. Without either, a new record cannot be sampled as evidence. <a href="/help/written-evidence">When to use written evidence</a></p>}
    </RecordSheet>}
  </section>;
}
