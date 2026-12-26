import { useRef, useState } from "react";
import { drawKind, type AuditorRow } from "@/lib/auditor-portal/requests";

export interface DiscussionProps {
  role?: string;
  onReview?: (id:string, action:string, body:Record<string,string>) => Promise<void>;
}

type Comment = {author:string; role:string; at:string; message:string; action:string};

export function Discussion({row, role, onReview, draft, onDraft}: DiscussionProps & {
  row:AuditorRow; draft?:string; onDraft?:(value:string) => void;
}) {
  const [error, setError] = useState("");
  const [notice,setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState("");
  const message = draft ?? local;
  const setMessage = onDraft ?? setLocal;
  const editor = useRef<HTMLTextAreaElement>(null);
  if (!onReview) return null;
  const review = !row.auditClosed && row.Status === "Responded" && (role === "admin" || role === "auditor");
  const submit = async (action:string) => {
    if (busy) return;
    setNotice("");
    if (!message.trim() && !(action === "accept" && role === "auditor")) {
      setError(action === "comment" ? "Enter a comment." : "Enter a review reason.");
      editor.current?.focus();
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onReview(String(row.id), action, action === "comment" ? {message} : {reason:message});
      setMessage("");
      if (!onDraft || action === "comment")
        setNotice(action === "comment" ? "Comment added." : action === "return" ? "Request returned for revision." : "Evidence accepted.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save. Reload the request.");
    } finally { setBusy(false); }
  };
  return <section className="col-span-full grid gap-2 border-t pt-3 text-sm">
    <h3>Discussion</h3>
    {!!row.auditClosed && <p>Audit closed. Discussion is read-only.</p>}
    {row.Status === "Responded" && !!row.resubmittedAt && <p>Resubmitted {String(row.resubmittedAt)}</p>}
    {(row.comments as Comment[] || []).map((c,i) => <article key={i} className="rounded-lg bg-surface p-3 [overflow-wrap:anywhere]">
      <strong>{c.action === "return" && "Returned by "}{c.author}</strong> ({c.role}) - {new Date(c.at).toLocaleString()}
      <p className="whitespace-pre-wrap">{c.message}</p>
    </article>)}
    {notice && <p role="status">{notice}</p>}
    {!row.auditClosed && <>
    <p>Everyone on this request can read comments.{review && " Give a reason to return a response."}{review && role === "admin" && " Include a reason when accepting evidence."}</p>
    <label>{review ? "Comment or review reason" : "Comment"}
      <textarea ref={editor} className="mt-1 block min-h-20 w-full rounded-lg border border-input bg-card p-2" disabled={busy} value={message} maxLength={4000} onChange={e => setMessage(e.target.value)}/>
    </label>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} onClick={() => void submit("comment")}>Add comment</button>
      {review && <>
        <button type="button" disabled={busy} onClick={() => void submit("return")}>Return with reason</button>
        {drawKind(row) === "file" && row.form !== "receipt" && row.canAccept !== false && !!(row.file || row.objectId) &&
          <button type="button" className="bg-primary text-primary-foreground" disabled={busy || (role === "auditor" && !!message.trim())} onClick={() => void submit("accept")}>Accept evidence</button>}
      </>}
    </div>
    {review && role === "auditor" && !!message.trim() && <p>Post or clear your comment before accepting.</p>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
