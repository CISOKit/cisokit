/**
 * Browse the filtered queue and inspect the selected request.
 * Decisions advance within the current search and status filter.
 */
import { useEffect, useRef, useState } from "react";
import { Discussion, type DiscussionProps } from "@/components/auditor/Discussion";
import { formatDateTime, formatDay } from "@/lib/format";
import type { AuditorRow } from "@/lib/auditor-portal/requests";
import { adjacent, evidenceType, navigationKey, nextReview, statusOf } from "@/lib/auditor-portal/review";
import type { AuditorShellProps } from "./AuditorShell";

interface Props extends DiscussionProps {
  rows: AuditorRow[];
  audit: AuditorShellProps["audit"];
  initialId?: string;
  busy: boolean;
  setBusy: (busy:boolean) => void;
  reset: () => void;
  hasRequests: boolean;
  emptyMessage: string;
}

function Attachment({id, kind, revision}: {id:string; kind:string; revision:string}) {
  const href = "/api/auditor/"+encodeURIComponent(id)+"/file" + (revision ? "?revision="+encodeURIComponent(revision) : "");
  const [preview, show] = useState("");
  const [loading, setLoading] = useState(false);
  async function read() {
    setLoading(true);
    try {
      const response = await fetch(href, {redirect:"error"});
      if (!response.ok) {
        show(response.status === 409 ? "File integrity check failed. Contact the audit lead." : "Preview unavailable. Reload to check access.");
        return;
      }
      const bytes = await response.arrayBuffer();
      const text = new TextDecoder("utf-8",{fatal:true}).decode(bytes.slice(0,16384), {stream:bytes.byteLength > 16384});
      show(text.includes("\0") ? "Binary file. Download to inspect it." :
        (text || "Empty file.") + (bytes.byteLength > 16384 ? "\nPreview truncated. Download for the full file." : ""));
    } catch (error) {
      show(error instanceof TypeError ? "Preview unavailable. Download to inspect the file." : "Could not load the preview.");
    } finally { setLoading(false); }
  }
  return <div className="flex min-w-0 flex-wrap items-center gap-2">
    <a className="font-semibold underline" href={href}>Download {kind.toLowerCase()}</a>
    <button disabled={loading} aria-expanded={!!preview} onClick={() => preview ? show("") : void read()}>
      {loading ? "Loading preview..." : preview ? "Hide preview" : "Preview as text"}
    </button>
    {preview && <pre tabIndex={0} aria-label="Text preview" className="max-h-64 w-full overflow-auto whitespace-pre-wrap rounded-lg bg-surface p-3 text-xs">{preview}</pre>}
  </div>;
}

function Integrity({digest}: {digest:string}) {
  const [notice, setNotice] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(digest);
      setNotice("Copied");
    } catch { setNotice("Select the hash to copy it manually."); }
  }
  return <div className="grid gap-1 rounded-lg bg-surface p-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <strong tabIndex={0} title="Compare this fingerprint with the downloaded file to check for changes">SHA-256</strong>
      {digest && globalThis.navigator?.clipboard && <button onClick={copy}>Copy hash</button>}
      <span role="status">{notice}</span>
    </div>
    {digest ? <code className="select-all break-all">{digest}</code> : "No hash recorded."}
  </div>;
}

export function AuditorRequestList({ rows, audit, initialId, onReview, busy, setBusy, reset, hasRequests, emptyMessage }: Props) {
  const [selected, select] = useState(initialId);
  const [notice, announce] = useState("");
  const [drafts, setDrafts] = useState<Record<string,string>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  const focusAfterChange = useRef(!!initialId && rows.some(r => r.id === initialId));
  const index = Math.max(0, rows.findIndex(row => row.id === selected));
  const row = rows[index];
  const id = String(row?.id);
  function move(item?: AuditorRow) {
    if (!item || busy) return;
    announce("");
    select(String(item.id));
    focusAfterChange.current = item !== row;
    if (item === row) heading.current?.focus();
  }
  useEffect(() => {
    if (focusAfterChange.current) {
      const button = active.current;
      const list = button?.parentElement;
      if (button && list) {
        const offset = button.getBoundingClientRect().top - list.getBoundingClientRect().top;
        if (offset < 0 || offset + button.offsetHeight > list.clientHeight) list.scrollTop += offset;
      }
      heading.current?.focus();
      focusAfterChange.current = false;
    }
  });
  useEffect(() => {
    function navigate(event:KeyboardEvent) {
      const delta = navigationKey(event);
      if (!delta || busy || !row) return;
      const next = adjacent(rows,index,delta);
      if (!next || window.getSelection()?.type === "Range") return;
      event.preventDefault();
      move(next);
    }
    window.addEventListener("keydown",navigate);
    return () => window.removeEventListener("keydown",navigate);
  });
  const review: DiscussionProps["onReview"] = async (requestId, action, body) => {
    if (!onReview || busy) return;
    setBusy(true);
    announce("");
    try {
      await onReview(requestId,action,body);
      if (action === "comment") return;
      const next = nextReview(rows,index);
      select(next ? String(next.id) : id);
      announce(action === "accept" ? "Evidence accepted." : "Request returned for revision.");
      focusAfterChange.current = true;
    } finally { setBusy(false); }
  };
  const kind = row && evidenceType(row);
  const title = (item:AuditorRow) => String(item.title || item["Evidence request"] || "Evidence request");
  return <div className="min-w-0">
    <p role="status" aria-atomic="true" className="text-sm font-medium">{notice}</p>
    {!row ? <div className="grid justify-items-start gap-3 rounded-xl border bg-card p-5">
      <h2 ref={heading} tabIndex={-1}>{emptyMessage}</h2>
      {hasRequests && <button onClick={reset}>Show all requests</button>}
    </div> : <div className="grid min-w-0 items-start gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <nav aria-label="Evidence requests" className="grid max-h-44 min-w-0 gap-1 overflow-y-auto p-1 md:sticky md:top-3 md:max-h-[80vh]">
        {rows.map(item => <button key={String(item.id)} aria-current={row === item ? "true" : undefined}
          ref={row === item ? active : undefined}
          disabled={busy} onClick={() => move(item)} data-auditor-request={String(item.id)}
          className="grid min-w-0 gap-1 text-left text-sm aria-current:border-primary aria-current:bg-surface">
          <strong>{title(item)}</strong>
          <span className="text-xs text-muted-foreground">{statusOf(item)} · {evidenceType(item)}{item["Due date"] ? " · Due " + formatDay(String(item["Due date"])) : ""}</span>
        </button>)}
      </nav>
      <article aria-busy={busy} className="grid min-w-0 gap-3 rounded-xl border bg-card p-3 text-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <button disabled={busy || !index} aria-keyshortcuts="ArrowLeft" title="Left arrow" onClick={() => move(adjacent(rows,index,-1))}>Previous</button>
          <span aria-live="polite" aria-atomic="true">{index + 1} of {rows.length}</span>
          <button disabled={busy || index === rows.length-1} aria-keyshortcuts="ArrowRight" title="Right arrow" onClick={() => move(adjacent(rows,index,1))}>Next</button>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-1">
          <h2 ref={heading} tabIndex={-1} className="scroll-mt-20 text-xl font-semibold">{title(row)}</h2>
          <p>{statusOf(row)} · {row["Due date"] ? "Due " + formatDay(String(row["Due date"])) : "No due date"}</p>
        </div>
        <dl className="grid gap-2">
          {Object.entries({Control:audit.control || "No control recorded", Requirements:audit.requirements?.join(", "),
            "Evidence request":row["Evidence request"], Sample:row.Sample, Method:row.Method,
            Version:row.version, Uploaded:row.uploadedAt && formatDateTime(String(row.uploadedAt)), Response:row.Response})
            .map(([label,value]) => value ? <div key={label} className="grid gap-1 lg:grid-cols-[9rem_minmax(0,1fr)]">
              <dt className="font-semibold">{label}</dt><dd className="whitespace-pre-wrap">{String(value)}</dd>
            </div> : null)}
        </dl>
        {row.file || row.objectId ? <Attachment key={id+String(row.attachmentRevision)} revision={String(row.attachmentRevision || "")} id={id} kind={kind}/> : <p>No file attached.</p>}
        {kind === "Mapping receipt" && <p>This receipt records a mapping. The evidence file is still missing.</p>}
        {!!(row.file || row.objectId) && <Integrity key={"hash-"+id+String(row.attachmentRevision)} digest={String(row.evidenceDigest || "")}/>}
        <Discussion key={"thread-"+id} row={row} role="auditor" onReview={onReview && review}
          draft={drafts[id] || ""} onDraft={value => setDrafts(old => ({...old,[id]:value}))}/>
      </article>
    </div>}
  </div>;
}
