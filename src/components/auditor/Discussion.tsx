import { EmailChoice } from "@/selfhost/components/Email";
import { useState } from "react";
import type { AuditorRow } from "@/lib/auditor-portal/requests";

export interface DiscussionProps {
  role?: string;
  onReview?: (id:string, action:string, body:Record<string,string|boolean>) => Promise<void>;
}

type Comment = {author:string; role:string; at:string; message:string; action:string};

export function Discussion({row, role, onReview}: DiscussionProps & {row:AuditorRow}) {
  const [sendEmail,setSendEmail] = useState(false);
  const [error, setError] = useState("");
  const [notice,setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (!onReview) return null;
  const review = !row.auditClosed && row.Status === "Responded" && (role === "admin" || role === "auditor");
  const submit = async (action:string) => {
    if (busy) return;
    setNotice("");
    if (!message.trim() && !(action === "accept" && role === "auditor")) {
      setError(action === "comment" ? "Enter a comment." : "Enter a review reason.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onReview(String(row.id), action, action === "comment" ? {message} : {reason:message,...(action==="return" && sendEmail && {sendEmail})});
      setSendEmail(false);
      setMessage("");
      setNotice(action === "comment" ? "Comment added." : action === "return" ? "Request returned for revision." : "Evidence accepted.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save. Reload the request.");
    } finally { setBusy(false); }
  };
  return <section className="col-span-full grid gap-3 border-t pt-3 text-sm">
    <h3>Discussion</h3>
    {!!row.auditClosed && <p>Audit closed. Discussion is read-only.</p>}
    {row.Status === "Responded" && !!row.resubmittedAt && <p>Resubmitted {String(row.resubmittedAt)}</p>}
    {(row.comments as Comment[] || []).map((c,i) => <article key={i} className="rounded-lg bg-surface p-3 [overflow-wrap:anywhere]">
      <strong>{c.action === "return" && "Returned by "}{c.author}</strong> ({c.role}) - {new Date(c.at).toLocaleString()}
      <p className="whitespace-pre-wrap">{c.message}</p>
    </article>)}
    {notice && <p role="status">{notice}</p>}
    {!row.auditClosed && <>
    <p>Comments are visible to everyone with access to this request. Adding a comment leaves the status unchanged.</p>
    {review && <p>To return the response, explain what needs to change.{role === "admin" && " Include a reason when accepting evidence."}</p>}
    <label>{review ? "Comment or review reason" : "Comment"}
      <textarea disabled={busy} value={message} maxLength={4000} onChange={e => setMessage(e.target.value)}/>
    </label>
    {review && role==="admin" && <EmailChoice label="Email the owner or requester on return" checked={sendEmail} onChange={setSendEmail}/>}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} onClick={() => void submit("comment")}>Add comment</button>
      {review && <>
        <button type="button" disabled={busy} onClick={() => void submit("return")}>Return with reason</button>
        {row.mode !== "requests" && row.form !== "receipt" && !!(row.file || row.objectId) &&
          <button type="button" disabled={busy} onClick={() => void submit("accept")}>Accept evidence</button>}
      </>}
    </div>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
