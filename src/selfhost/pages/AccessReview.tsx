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
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const accounts = new Map(rows.map(r => [r.id,r]));
  function form(row:AccessEntry, attest:boolean) {
    const field = attest ? "statement" : "note";
    return <form className="grid gap-2" onSubmit={async e => {
      e.preventDefault();
      const value = new FormData(e.currentTarget).get(field);
      setBusy(true);
      setError("");
      try {
        await api("access/" + encodeURIComponent(row.id) + (attest ? "/attest" : "/verify"),
          {[field]:value, revision:attest ? row.review?.revision : row.revision ?? null});
        await refresh();
      } catch { setError("Could not save. Reload and check the current decisions and reviewer."); }
      finally { setBusy(false); }
    }}>
      <label>{attest ? "Attestation statement" : "How did you verify removal?"}
        <textarea name={field} maxLength={4000} required/>
      </label>
      <button disabled={busy}>{attest ? "Attest to these decisions" : "Confirm removal verified"}</button>
    </form>;
  }
  if (!rows.length) return null;
  return <Surface className="grid gap-3">
    <h2>Attestation and reconciliation</h2>
    <p>Assign the reviewer's sign-in email. An approved account with an exception note counts as an exception. Changes to decisions require a new attestation.</p>
    {error && <p role="alert">{error}</p>}
    {rows.map(r => {
      if (!r.review) return null;
      const {attestation, counts, canAttest} = r.review;
      return <details key={r.id} className="border-t pt-2">
        <summary className="cursor-pointer font-medium">{r.System || "No system"} - {r.Reviewer || "Unassigned"} {r.campaign} - {attestation ? "Attested" : "Unsigned"}</summary>
        <p>{counts.approved} approved, {counts.revoked} revoked, {counts.exceptions} exceptions, {counts.pending} pending</p>
        <ul className="mb-3 text-sm">
          {r.review.members.map(id => {
            const member = accounts.get(id);
            return member && <li key={id}>{member.Account || "Missing account"} - {member.Decision}
              {member.Exception && " - " + member.Exception}</li>;
          })}
        </ul>
        {attestation ? <p>{attestation.statement} - {attestation.reviewer} - {new Date(attestation.at).toLocaleString()}</p> :
          canAttest && form(r,true)}
      </details>;
    })}
    {rows.filter(r => r.Decision === "Rejected").map(r => <details key={"verify"+r.id} className="border-t pt-2">
      <summary className="cursor-pointer">{r.Account} - {r.System} - {r.reconciliation ? "Removal verified" : "Awaiting verification"}</summary>
      {r.reconciliation ? <p>{r.reconciliation.note} - {r.reconciliation.verifiedBy} - {new Date(r.reconciliation.at).toLocaleString()}</p> :
        r.canVerify && form(r,false)}
    </details>)}
  </Surface>;
}
