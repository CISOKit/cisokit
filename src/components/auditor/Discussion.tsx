/**
 * Shared request discussion and review decisions for staff and auditors.
 * The portal owns per-request drafts so navigation preserves unsent text.
 */
import { formatDateTime } from "@/lib/format";
import { useEffect, useId, useRef, useState } from "react";
import { drawKind, type AuditorRow } from "@/lib/auditor-portal/requests";
import { EmailChoice } from "@/selfhost/components/Email";

export interface DiscussionProps {
  role?: string;
  onReview?: (id:string, action:string, body:Record<string,string|boolean>) => Promise<void>;
}

type Comment = {author:string; role:string; at:string; message:string; action:string};

export function Discussion({row, role, onReview, draft, onDraft}: DiscussionProps & {
  row:AuditorRow; draft?:string; onDraft?:(value:string) => void;
}) {
  const [sendEmail,setSendEmail] = useState(false);
  const [error, setError] = useState("");
  const [notice,setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState("");
  const message = draft ?? local;
  const setMessage = onDraft ?? setLocal;
  const errorId = useId();
  const editor = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const comments = row.comments as Comment[] || [];
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [comments.length, row.id]);
  if (!onReview) return null;
  const review = !row.auditClosed && row.Status === "Responded" && (role === "admin" || role === "auditor");
  const canAccept = drawKind(row) === "file" && row.form !== "receipt" && row.canAccept !== false && !!(row.file || row.objectId);
  const submit = async (action:string) => {
    if (busy) return;
    setNotice("");
    if (!message.trim() && !(action === "accept" && role === "auditor")) {
      setError(action === "comment" ? "Enter a comment." : action === "return" ? "Enter a reason before returning this request." : "Enter a reason before accepting.");
      editor.current?.focus();
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onReview(String(row.id), action, action === "comment" ? {message} : {reason:message,...(action === "accept" && !!row.attachmentRevision && {attachmentRevision:String(row.attachmentRevision)}),...(action==="return" && sendEmail && {sendEmail})});
      setSendEmail(false);
      setMessage("");
      if (!onDraft || action === "comment")
        setNotice(action === "comment" ? "Comment added." : action === "return" ? "Request returned for revision." : "Evidence accepted.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save. Reload the request.");
    } finally { setBusy(false); }
  };
  return <section className="col-span-full grid gap-2 border-t pt-3 text-sm">
    <h3 className="font-semibold">Discussion</h3>
    {!!row.auditClosed && <p>Audit closed. Discussion is read-only.</p>}
    {row.Status === "Responded" && !!row.resubmittedAt && <p>Resubmitted {formatDateTime(String(row.resubmittedAt))}</p>}
    {!!comments.length && <div ref={thread} role="region" aria-label="Shared comments" tabIndex={0} className="grid max-h-60 gap-2 overflow-y-auto p-1">
    {comments.map((c,i) => <article key={i} className="rounded-lg bg-surface p-3 [overflow-wrap:anywhere]">
      <strong>{c.action === "return" && "Returned by "}{c.author}</strong> ({c.role}) - {formatDateTime(c.at)}
      <p className="whitespace-pre-wrap">{c.message}</p>
    </article>)}
    </div>}
    <p role="status" className="empty:sr-only">{busy ? "Saving..." : notice}</p>
    {!row.auditClosed && <>
    <p>Everyone on this request can read comments.{review && " Give a reason to return a response."}{review && role === "admin" && " Include a reason when accepting evidence."}</p>
    {review && !canAccept && role === "auditor" && <p>Acceptance requires an eligible file from another uploader. You can return this response for revision.</p>}
    <label>{review ? "Comment or review reason" : "Comment"}
      <textarea ref={editor} aria-invalid={!!error} aria-describedby={error ? errorId : undefined} className="mt-1 block min-h-20 w-full rounded-lg border border-input bg-card p-2" disabled={busy} value={message} maxLength={4000} onChange={e => { setError(""); setNotice(""); setMessage(e.target.value); }}/>
    </label>
    {review && role==="admin" && <EmailChoice label="Email the owner or requester on return" checked={sendEmail} onChange={setSendEmail}/>}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} onClick={() => void submit("comment")}>Add comment</button>
      {review && <>
        <button type="button" disabled={busy} onClick={() => void submit("return")}>Return with reason</button>
        {canAccept &&
          <button type="button" className="bg-primary text-primary-foreground" disabled={busy || (role === "auditor" && !!message.trim())} onClick={() => void submit("accept")}>Accept evidence</button>}
      </>}
    </div>
    {review && role === "auditor" && !!message.trim() && <p>Post or clear your comment before accepting.</p>}
    </>}
    {error && <p id={errorId} role="alert">{error}</p>}
  </section>;
}
