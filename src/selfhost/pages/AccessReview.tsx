import { useState } from "react";
import { api } from "../api";
import Surface from "@/components/primitives/Surface";

type Counts = { approved:number; revoked:number; exceptions:number; pending:number };
type Signature = { reviewer:string; statement:string; at:string; counts:Counts };
type Review = { members:string[]; revision:string; counts:Counts; canAttest:boolean; attestation?:Signature };
export type AccessEntry = {
  id:string; System:string; Account:string; Reviewer:string; Decision:string; campaign?:string; Exception?:string;
  review?:Review; revision?:string; canVerify?:boolean;
  reconciliation?:{verifiedBy:string; at:string; note:string};
};

export function AccessReview({rows, refresh}:{rows:AccessEntry[]; refresh:()=>Promise<void>}) {
  const [feedback,setFeedback] = useState<{key:string; error?:boolean; text:string}>();
  const [busy,setBusy] = useState(false);
  if (!rows.some(r => r.review || r.Decision === "Rejected")) return null;
  const accounts = new Map(rows.map(r => [r.id,r]));
  function form(row:AccessEntry, attest:boolean) {
    const field = attest ? "statement" : "note";
    const key = field+row.id;
    return <form className="grid gap-2" onSubmit={async e => {
      e.preventDefault();
      const value = new FormData(e.currentTarget).get(field);
      if (!String(value || "").trim()) {
        setFeedback({key,error:true,text:attest ? "Enter your attestation statement." : "Describe how you checked removal."});
        return;
      }
      setBusy(true);
      setFeedback(undefined);
      try {
        await api("access/" + encodeURIComponent(row.id) + (attest ? "/attest" : "/verify"),
          {[field]:value, revision:attest ? row.review?.revision : row.revision ?? null});
        setFeedback({key,text:attest ? "Attestation recorded." : "Removal verified."});
        try { await refresh(); }
        catch { setFeedback({key,error:true,text:"Saved. Reload to see the updated review."}); }
      } catch { setFeedback({key,error:true,text:"Could not save. Reload and check the current decisions and reviewer."}); }
      finally { setBusy(false); }
    }}>
      <label>{attest ? "Attestation statement" : "How did you verify removal?"}
        <textarea name={field} maxLength={4000} required/>
      </label>
      <button disabled={busy}>{attest ? "Attest to these decisions" : "Confirm removal verified"}</button>
    </form>;
  }
  const result = (key:string) => feedback?.key === key && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>;
  if (!rows.length) return null;
  return <Surface className="grid gap-3">
    <h2>Attestation and reconciliation</h2>
    <details><summary>Signature and removal rules</summary><p>Assign the reviewer's sign-in email. An approved account with an exception note counts as an exception.
      Changing the accounts, system, reviewer, decisions or exceptions requires a new signature.
      A revocation decision still needs separate confirmation of removal.</p></details>
    {rows.map(r => {
      if (!r.review) return null;
      const {attestation, counts, canAttest} = r.review;
      return <details key={r.id} className="border-t pt-2">
        <summary className="cursor-pointer font-medium">{r.System || "No system"} - {r.Reviewer || "Unassigned"} {r.campaign} - {attestation ? "Attested" : "Unsigned"}</summary>
        <p>{counts.approved} approved, {counts.revoked} marked for revocation, {counts.exceptions} exceptions, {counts.pending} pending</p>
        <ul className="mb-3 text-sm">
          {r.review.members.map(id => {
            const member = accounts.get(id);
            return member && <li key={id}>{member.Account || "Missing account"} - {member.Decision}
              {member.Exception && " - " + member.Exception}</li>;
          })}
        </ul>
        {attestation ? <>
          <p>Signed by <strong>{attestation.reviewer}</strong> on <time dateTime={attestation.at}>{new Date(attestation.at).toLocaleString()}</time></p>
          <p className="whitespace-pre-wrap break-words">{attestation.statement}</p>
        </> : canAttest ? form(r,true) : <p>{counts.pending ? "Decide every account before signing." :
          "An assigned editor or administrator can sign after all accounts are named. You cannot sign for your own account."}</p>}
        {result("statement"+r.id)}
      </details>;
    })}
    {rows.filter(r => r.Decision === "Rejected").map(r => <details key={"verify"+r.id} className="border-t pt-2">
      <summary className="cursor-pointer">{r.Account} - {r.System} - {r.reconciliation ? "Removal verified" : "Awaiting verification"}</summary>
      {r.reconciliation ? <>
        <p>Removal verified by <strong>{r.reconciliation.verifiedBy}</strong> on <time dateTime={r.reconciliation.at}>{new Date(r.reconciliation.at).toLocaleString()}</time></p>
        <p className="whitespace-pre-wrap break-words">{r.reconciliation.note}</p>
      </> :
        r.canVerify ? form(r,false) : <p>Ask the assigned editor or an administrator to verify removal for a named account. You cannot verify your own removal.</p>}
      {result("note"+r.id)}
    </details>)}
  </Surface>;
}
