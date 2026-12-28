import { useEffect, useState } from "react";
import { api, RequestError } from "../../api";
import type { Round } from "../../pages/Questionnaire";

type Link = {expires:string|null;url?:string};
export function SupplierLink({id,updated,disabled}:{id:string;updated:string;disabled:boolean}) {
  const [link,setLink] = useState<Link>();
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const path = "vendors/"+id+"/supplier-link";
  useEffect(() => {
    let live = true;
    api<Link>(path,{updated,action:"status"}).then(data => { if (live) setLink(data); })
      .catch(() => { if (live) setError("Reload the vendor to check supplier access."); });
    return () => { live=false; };
  },[path,updated]);
  async function change(action:string) {
    setBusy(true);
    setError("");
    try { setLink(await api<Link>(path,{updated,action,message})); }
    catch(e) { setError(e instanceof RequestError && e.status === 503 ?
      "Configure a secure public origin to share links." : "Unable to change access. Refresh the vendor and try again."); }
    finally { setBusy(false); }
  }
  return <details className="admin-panel my-3">
    <summary>Share with supplier{link?.expires ? " / link issued" : ""}</summary>
    <fieldset className="grid gap-2" disabled={busy || !link}>
      <p>Anyone with this link can submit once within seven days. They see only your message and questions awaiting acceptance. Their answers replace pending replies and clear associated evidence. Saving vendor changes closes access.</p>
      <label>Message for supplier<textarea maxLength={2000} value={message} onChange={e=>setMessage(e.target.value)}/></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={disabled} onClick={()=>change("issue")}>{link?.expires ? "Replace link" : "Create supplier link"}</button>
        {link?.expires && <button type="button" onClick={()=>change("revoke")}>Revoke link</button>}
      </div>
      {link?.expires && <p>Expires {new Date(link.expires).toLocaleString()}</p>}
      {link?.url && <label>Copy and share securely now. This link is shown once.
        <input readOnly value={link.url} onFocus={e=>e.currentTarget.select()}/></label>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </details>;
}

type Request = {message:string;expires:string;questions:string[]};
export function SupplierResponse({token}:{token:string}) {
  const [request,setRequest] = useState<Request>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [done,setDone] = useState(false);
  const path = "public/supplier-response";
  const unavailable = "This link is unavailable. Ask the requester for a new link.";
  useEffect(()=>{
    api<Request>(path,{token,action:"read"}).then(setRequest).catch(()=>setError(unavailable));
  },[token]);
  return <main className="mx-auto grid max-w-3xl gap-5 px-4 py-8 text-foreground sm:px-8">
    <header className="grid gap-1 border-b border-border pb-4">
      <p className="text-sm font-semibold text-muted-foreground">CISOKit</p>
      <h1 className="text-2xl font-semibold">Supplier questionnaire</h1>
    </header>
    {!request && error && <p role="alert">{error}</p>}
    {done ? <p role="status">Answers submitted for review. You can close this page.</p> :
      request ? <form onSubmit={async e=>{
        e.preventDefault();
        const answers = new FormData(e.currentTarget).getAll("answer").map(a=>String(a).trim());
        if (answers.some(a=>!a)) return setError("Answer every question before submitting.");
        setBusy(true);
        setError("");
        try { await api(path,{token,action:"submit",answers}); setDone(true); }
        catch(err) { setError(err instanceof RequestError && err.status===404 ? unavailable : "Submission could not be confirmed. Check your connection and retry."); }
        finally { setBusy(false); }
      }}>
        <fieldset disabled={busy} className="grid min-w-0 gap-6 rounded-xl border border-border bg-card p-4">
          <legend className="mb-3 font-semibold">{request.questions.length===1 ? "One question requires a response" : "Answer all "+request.questions.length+" questions"}</legend>
          {request.message && <p className="whitespace-pre-wrap break-words rounded-lg bg-muted p-4">{request.message}</p>}
          <p className="text-sm text-muted-foreground">Submit once before {new Date(request.expires).toLocaleString()}. Avoid passwords and confidential personal details.</p>
          {request.questions.map((q,i)=><label key={i} className="grid min-w-0 gap-2 font-medium">{i+1}. {q}
            <textarea className="w-full rounded-md border border-input bg-background p-3 font-normal focus-visible:ring-2 focus-visible:ring-ring" rows={4} name="answer" required maxLength={16000}/>
          </label>)}
          {error && <p role="alert">{error}</p>}
          <button className="rounded-md bg-primary px-4 py-3 font-semibold text-primary-foreground hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" type="submit">{busy ? "Submitting answers..." : "Submit answers"}</button>
        </fieldset>
      </form> : !error && <p role="status">Loading questions...</p>}
  </main>;
}

export function Submissions({round}:{round:Round}) {
  return <>{round.submissions?.map(s=><details className="admin-panel" key={s.at}>
    <summary>Supplier response / {new Date(s.at).toLocaleString()}</summary>
    <p className="whitespace-pre-wrap break-words">{s.message}</p>
    {s.responses.map(r=><div key={r.question}><strong>{r.question}</strong><p className="whitespace-pre-wrap break-words">{r.answer}</p></div>)}
  </details>)}</>;
}
