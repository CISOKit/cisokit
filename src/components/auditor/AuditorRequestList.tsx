import { Discussion, type DiscussionProps } from "@/components/auditor/Discussion";
import { AuditorPortal } from "@/selfhost/pages/AuditorPortal";
import { useState, type FormEvent, type ReactNode } from "react";
import { ClipboardList, Download, FileCheck2, MessageSquareText, Shuffle, Target } from "lucide-react";
import { EmptyState, RecordTable } from "@/components/ui/empty-state";
import { RecordSheet, type SaveRecord } from "@/components/ui/sheet";
import {
  DRAW_LABELS, drawKind, groupRequests, isResponded, portalSummary, responseProblem, type AuditorRow, type AuditGroup,
} from "@/lib/auditor-portal/requests";

export interface AuditorRequestListProps extends DiscussionProps {
  rows: AuditorRow[];
  auditTitles?: Record<string, string>;
  onRespond?: (id: string, response: string) => void | Promise<void>;
  fileHref?: (row: AuditorRow) => string | undefined;
  receiptHref?: (row: AuditorRow) => string | undefined;
  /** Only staff authorized to create requests supply this callback. */
  onCreate?: SaveRecord;
  statusFilter?: boolean;
  /** Controlled create sheet, so the page header can open it. */
  createOpen?: boolean;
  onCreateOpenChange?: (open: boolean) => void;
}

const s = (v: unknown) => typeof v === "string" ? v : "";

export function requestStatus(row: AuditorRow) {
  if (row.Status === "Returned" || row.Status === "Accepted") return row.Status;
  return row.Status === "Submitted" || isResponded(row) ? "Submitted" : "Open";
}

function Step({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return <li className="relative grid gap-0.5 pl-9">
    <span aria-hidden="true" className="absolute left-0 top-0 grid size-7 place-items-center rounded-full border border-border bg-card text-muted-foreground">{icon}</span>
    <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
    <div className="text-sm [overflow-wrap:anywhere]">{children}</div>
  </li>;
}

/** Per-request evidence thread: what was asked, what was drawn, the sealed evidence and the response. */
function RequestThread({ row, openRequest, role, onReview, onRespond, fileHref, receiptHref }: Omit<AuditorRequestListProps, "rows"> & {row: AuditorRow; openRequest: () => void}) {
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const kind = drawKind(row);
  const href = kind === "file" ? fileHref?.(row) : receiptHref?.(row);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const issue = responseProblem(draft);
    setProblem(issue);
    if (issue || !onRespond || busy) return;
    setBusy(true);
    try {
      await onRespond(s(row.id), draft.trim());
      setDraft("");
    } catch {
      setProblem("Could not save your response. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
    <ol aria-label="Evidence thread" className="relative grid gap-4 before:absolute before:bottom-2 before:left-3.5 before:top-2 before:border-l before:border-border">
      {s(row["Evidence request"]) && <Step icon={<ClipboardList size={14}/>} label="Request">{s(row["Evidence request"])}</Step>}
      {s(row.Sample) && <Step icon={<Target size={14}/>} label="Sampled item">{s(row.Sample)}</Step>}
      {s(row.Method) && <Step icon={<Shuffle size={14}/>} label="Draw method"><span className="font-mono text-xs">{s(row.Method)}</span></Step>}
      <Step icon={<FileCheck2 size={14}/>} label={kind === "receipt" ? "Mapping receipt" : "Sealed evidence"}>
        {href ? <a className="inline-flex items-center gap-1.5 font-semibold text-link underline" href={href}>
          <Download size={14} aria-hidden="true"/>{kind === "receipt" ? "Download mapping receipt" :
            row.form === "attestation" ? "Download written attestation" : "Download sealed file"}</a> :
          <span className="text-muted-foreground">{kind === "receipt" ? "The control owner still needs to supply a file." : "No file attached yet."}</span>}
      </Step>
      {s(row.Response) && <Step icon={<MessageSquareText size={14}/>} label="Response"><span className="whitespace-pre-wrap">{s(row.Response)}</span></Step>}
    </ol>
    {onRespond && (role === "admin" || role === "editor") && ["Open","Returned","Submitted"].includes(requestStatus(row)) &&
      <button type="button" className="self-start" onClick={openRequest}>{row.attachment ? "Manage response attachment" : "Attach sealed evidence"}</button>}
    <Discussion row={row} role={role} onReview={onReview}/>
    {["Open", "Returned"].includes(requestStatus(row)) && onRespond ? <form onSubmit={submit} className="grid content-start gap-2 rounded-lg border border-border bg-card p-3">
      <label className="grid gap-1 text-sm font-medium">Response<textarea className="min-h-24 w-full rounded-md border border-input bg-card p-2" name="Response" required
        value={draft} maxLength={16000} placeholder="Describe what you reviewed or what is still needed."
        onChange={e => setDraft(e.target.value)}/></label>
      <button type="submit" disabled={busy} className="!w-fit !rounded-md !border !border-primary !bg-primary !px-3 !py-2 !font-semibold !text-primary-foreground">{row.Status === "Returned" ? "Resubmit response" : "Send response"}</button>
      {problem && <p role="alert">{problem}</p>}
    </form> : <p className="!m-0 self-start rounded-lg bg-surface p-3 text-sm text-muted-foreground">
      {requestStatus(row) === "Open" ? "Waiting for the control owner." : "See the current request status above."}
    </p>}
  </div>;
}

export function AuditorRequestList({ rows, auditTitles = {}, onCreate, statusFilter, createOpen, onCreateOpenChange, ...thread }: AuditorRequestListProps) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = createOpen ?? ownOpen;
  const setOpen = onCreateOpenChange ?? setOwnOpen;
  const groups = groupRequests(rows, auditTitles);
  const total = portalSummary(groups);
  const create = () => setOpen(true);
  const ordered: (AuditorRow & { group: AuditGroup })[] = groups.flatMap(group => [...group.files, ...group.receipts].map(row => ({ ...row, group })));
  const [selected, setSelected] = useState<string>();
  const [sort, setSort] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  function dueStatus(row: AuditorRow) {
    const due = s(row["Due date"]);
    if (!due) return "No due date";
    if (!["Open", "Returned"].includes(requestStatus(row))) return "Responded";
    return due < today ? "Overdue" : due === today ? "Due today" : "Upcoming";
  }
  if (sort) ordered.sort((a, b) => {
    const left = s(a["Due date"]), right = s(b["Due date"]);
    if (!left || !right) return Number(!!right) - Number(!!left);
    return left.localeCompare(right) * (sort === "first" ? 1 : -1);
  });
  const canSubmit = (r:AuditorRow) => !r.auditClosed && (thread.role !== "viewer" || r.ownerCanSubmit === true);
  const current = ordered.find(row => row.id === selected);
  function drawHref(kind:string) {
    const params = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
    const engagement = params.get("engagement");
    return "?" + new URLSearchParams({"f.Draw":kind,...(engagement ? {engagement} : {})}) + "#records";
  }
  const waiting = ordered.filter(row => ["Open", "Returned"].includes(requestStatus(row)));
  return <section className="grid min-w-0 gap-3" data-auditor-request-list="">
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="grid gap-1">
        <h2 className="!m-0">Evidence requests</h2>
        <p className="!m-0 text-sm text-muted-foreground">
          {rows.length ? rows.length + (rows.length === 1 ? " request" : " requests") + " across " + groups.length + (groups.length === 1 ? " audit" : " audits") + ". Select a title to open its thread."
            : "Requests from your auditors appear here with their sampled evidence."}
        </p>
      </div>
      {!!groups.length && <dl data-auditor-summary="" aria-label="Requests by draw mode" className="flex flex-wrap items-center gap-2 text-sm">
        <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1">
          <dt className="text-muted-foreground"><a href={drawHref("file")} title="Show requests for sealed files">Sealed evidence files</a></dt>
          <dd className="font-semibold tabular-nums" data-draw-total="file">{total.files.open} open · {total.files.responded} responded</dd>
        </div>
        <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1">
          <dt className="text-muted-foreground"><a href={drawHref("receipt")} title="Show requests for mapping receipts">Mapping receipts</a></dt>
          <dd className="font-semibold tabular-nums" data-draw-total="receipt">{total.receipts.open} open · {total.receipts.responded} responded</dd>
        </div>
      </dl>}
      {onCreate && !!rows.length && !onCreateOpenChange && <button type="button" onClick={create}
        className="ml-auto !w-auto !rounded-md !border !border-primary !bg-primary !px-3 !py-1.5 !text-sm !font-semibold !text-primary-foreground">New request</button>}
    </header>
    <RecordTable rows={ordered} label="Request" status={requestStatus} statusFilter={statusFilter}
      urlKey="auditor" exportName="auditor-requests" savedViews
      searchText={row => [row.group.title, row["Evidence request"]].join(" ")}
      due={row => row["Due date"]}
      filters={[{label:"Draw", plural:"draw modes", values:row => [drawKind(row)]}, { label: "Deadline", plural: "deadlines", values: row => [dueStatus(row)] }]}
      toolbar={<label className="!m-0 inline-flex items-center gap-2 text-xs font-semibold text-muted-foreground">Sort requests<select value={sort} onChange={e => setSort(e.target.value)}
        className="!w-auto rounded-full border border-border bg-card !py-1 !pl-3 !pr-8 text-xs font-semibold text-foreground">
        <option value="">Audit order</option><option value="first">Earliest due</option><option value="last">Latest due</option>
      </select></label>}
      empty={onCreate ? <EmptyState icon={ClipboardList} message="Request evidence for an audit to start the review." action="New request" onAction={create}/> :
        <EmptyState icon={ClipboardList} message="No evidence requests in this view."/>}
      defaultExpanded={row => waiting.length <= 5 && waiting.includes(row)}
      renderTitle={row => <div id={s(row.id)} data-auditor-request={s(row.id)} data-draw={drawKind(row)} className="record-title grid gap-1">
        <button type="button" aria-haspopup="dialog" className="!m-0 !w-auto !bg-transparent !p-0 !border-0 !text-sm !font-semibold !text-foreground text-left hover:underline"
          onClick={() => setSelected(s(row.id))}>{s(row.title) || s(row["Evidence request"]) || "Evidence request"}</button>
        {dueStatus(row) === "Overdue" && <span className="w-fit rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">Overdue</span>}
        <span className="line-clamp-1 text-xs text-muted-foreground">
          <span data-audit-group={row.group.audit}>{row.group.title}</span> · {row.form === "attestation" && drawKind(row) === "file" ? "Written attestation" : DRAW_LABELS[drawKind(row)]}
        </span>
      </div>}
      detail={row => <RequestThread row={row} openRequest={() => setSelected(s(row.id))} {...thread} onRespond={canSubmit(row) ? thread.onRespond : undefined}/>}/>
    {current && <AuditorPortal role={thread.role} onReview={thread.onReview} key={selected} row={current} auditTitle={current.group.title}
      href={drawKind(current) === "file" ? thread.fileHref?.(current) : thread.receiptHref?.(current)}
      onRespond={canSubmit(current) && (waiting.includes(current) || (current.Status === "Responded" && ["admin","editor"].includes(thread.role || ""))) ? thread.onRespond : undefined} onClose={() => setSelected(undefined)}/>}
    {groups.length > 1 && <ul aria-label="Requests by audit" className="!m-0 grid list-none gap-0.5 !p-0 text-xs text-muted-foreground">
      {groups.map(g => <li key={g.audit}>
        {g.title} · {g.files.length} sealed {g.files.length === 1 ? "file" : "files"} · {g.receipts.length} mapping {g.receipts.length === 1 ? "receipt" : "receipts"}
      </li>)}
    </ul>}
    {open && onCreate && <RecordSheet title="New request" onSave={onCreate} onClose={() => setOpen(false)}>
      <label>Title<input name="title" required/></label>
      <label>Audit<select name="Audit" required defaultValue={Object.keys(auditTitles).length === 1 ? Object.keys(auditTitles)[0] : ""}>
        <option value="">Select an audit</option>
        {Object.entries(auditTitles).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
      </select></label>
      <label>Auditor email<input type="email" name="Auditor email" required/></label>
      <p>Use the auditor email assigned to this engagement in Audit Manager.</p>
      <label>Evidence request<textarea name="Evidence request" required/></label>
      <label>Due date<input type="date" name="Due date"/></label>
      <label>Sample<input name="Sample"/></label>
      <label>Method<input name="Method"/></label>
      <input type="hidden" name="Status" value="Open"/>
    </RecordSheet>}
  </section>;
}

export default AuditorRequestList;
