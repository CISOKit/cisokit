import { useState } from "react";
import { api } from "../api";
import { ScheduledCollection } from "../uplift/scheduled-collection/ScheduledCollection";
import { MachineCredentials } from "../uplift/machine-credentials/MachineCredentials";
import { MetricDetails, MetricValue } from "../uplift/vendors/MetricDetails";
import Surface from "@/components/primitives/Surface";
import { RosterImport, type AccountFacts } from "../uplift/access-certification/RosterImport";

type Counts = { approved:number; revoked:number; exceptions:number; pending:number };
type Signature = { reviewer:string; statement:string; at:string; counts:Counts };
type Review = { members:string[]; revision:string; counts:Counts; canAttest:boolean; attestation?:Signature };
export type AccessEntry = {
  id:string; System:string; Account:string; Reviewer:string; Decision:string; campaign?:string; Exception?:string;
  review?:Review; revision?:string; canVerify?:boolean; campaignId?:string;
  roster?:AccountFacts & {days:number; requireMfa:boolean; directoryId?:string};
  reconciliation?:{verifiedBy:string; at:string; note:string};
};

export function AccessReview({rows, refresh, admin=false}:{rows:AccessEntry[]; refresh:()=>Promise<void>; admin?:boolean}) {
  const [feedback,setFeedback] = useState<{key:string; error?:boolean; text:string}>();
  const [busy,setBusy] = useState(false);
  if (!admin && !rows.some(r => r.review || r.Decision === "Rejected")) return null;
  const accounts = new Map(rows.map(r => [r.id,r]));
  const signed = new Set(rows.flatMap(r=>r.review?.attestation ? r.review.members : []));
  const removals = rows.filter(r=>r.Decision==="Rejected");
  const metrics: [string, AccessEntry[]][] = [
    ["Accounts signed", rows.filter(r => signed.has(r.id))],
    ["Pending decisions", rows.filter(r => r.Decision === "Pending")],
    ["Removals awaiting verification", removals.filter(r => !r.reconciliation)],
    ["Verified", removals.filter(r => r.reconciliation)],
  ];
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
  return <Surface className="grid min-w-0 gap-3">
    <h2>Attestation and reconciliation</h2>
    {admin && <ScheduledCollection refresh={refresh}/>}
    {admin && <MachineCredentials/>}
    {admin && <RosterImport refresh={refresh}/>}
    {rows.length > 0 && <div className="admin-metrics">{metrics.map(([label, entries]) =>
      <MetricDetails tile key={label} title={label}
        accessibleName={entries.length + (label === "Accounts signed" ? " of " + rows.length : "") + " " + label.toLowerCase()} trigger={<MetricValue label={label}
        value={label === "Accounts signed" ? entries.length + " of " + rows.length : entries.length}/>}>
        {entries.length ? <ul>{entries.map(r => <li key={r.id}>
          <strong>{r.Account || "Missing account"}</strong> · {r.System} · {r.Decision}
          <p>{r.campaign} · {r.Reviewer || "Unassigned"}</p>
          {r.reconciliation && <p>Verified by {r.reconciliation.verifiedBy} · {r.reconciliation.note}</p>}
        </li>)}</ul> : <p>No matching accounts.</p>}
      </MetricDetails>)}</div>}
    <details><summary>Signature and removal rules</summary><p>Assign the reviewer's sign-in email. An approved account with an exception note counts as an exception.
      Signing locks campaign decisions. Start another campaign for changes.
      Remove rejected accounts in the source system, then record what you checked. Verification closes linked removal tasks.</p></details>
    {rows.map(r => {
      if (!r.review) return null;
      const {attestation, counts, canAttest} = r.review;
      const members = r.review.members.flatMap(id=>accounts.get(id) ?? []).sort((a,b)=>(b.roster?.flags.length ?? 0)-(a.roster?.flags.length ?? 0));
      const verified = members.filter(m=>m.Decision==="Rejected" && m.reconciliation).length;
      return <details key={r.id} className="admin-panel">
        <summary className="cursor-pointer font-medium">{r.System || "No system"} - {r.Reviewer || "Unassigned"} {r.campaign} - {attestation ? "Attested" : "Unsigned"}</summary>
        <details open><summary>{counts.approved} approved, {counts.revoked} marked for revocation ({verified} verified), {counts.exceptions} exceptions, {counts.pending} pending</summary>
        {r.roster?.directoryId ? <p>SCIM directory snapshot</p> : r.roster && <p>Import checks · {r.roster.days} days of inactivity · MFA checks {r.roster.requireMfa?"on":"off"} · {members.filter(m=>m.roster?.flags.length).length} flagged</p>}
        <ul className="mb-3 text-sm">
          {members.map(member => {
            const facts=member.roster;
            return <li key={member.id} className="border-b py-2 break-words">{member.Account || "Missing account"} - {member.Decision}
              {member.Exception && " - " + member.Exception}
              {facts && <div>{[facts.name,facts.role,facts.department,"Last login "+(facts.login||"unknown"),"MFA "+(facts.mfa||"unknown")].filter(Boolean).join(" · ")}
                {!!facts.flags.length && <strong className="block">{facts.flags.join(" · ")}</strong>}</div>}
            </li>;
          })}
        </ul></details>
        {attestation ? <>
          <p>Signed by <strong>{attestation.reviewer}</strong> on <time dateTime={attestation.at}>{new Date(attestation.at).toLocaleString()}</time></p>
          <p className="whitespace-pre-wrap break-words">{attestation.statement}</p>
        </> : canAttest ? form(r,true) : <p>{counts.pending ? "Decide every account before signing." :
          "An assigned editor or administrator can sign after all accounts are named. You cannot sign for your own account."}</p>}
        {result("statement"+r.id)}
      </details>;
    })}
    {removals.map(r => <details key={"verify"+r.id} className="admin-panel">
      <summary className="cursor-pointer">{r.Account} - {r.System} {r.campaign} - {r.reconciliation ? "Removal verified" : "Awaiting verification"}</summary>
      {r.reconciliation ? <>
        <p>Removal verified by <strong>{r.reconciliation.verifiedBy}</strong> on <time dateTime={r.reconciliation.at}>{new Date(r.reconciliation.at).toLocaleString()}</time></p>
        <p className="whitespace-pre-wrap break-words">{r.reconciliation.note}</p>
      </> :
        r.campaignId && !signed.has(r.id) ? <p>Sign the review before verifying removal.</p> :
        r.roster?.directoryId ? <p>Awaiting an inactive SCIM record for this account. A missing record cannot verify removal.</p> :
        r.canVerify ? form(r,false) : <p>Ask the assigned editor or an administrator to verify removal for a named account. You cannot verify your own removal.</p>}
      {result("note"+r.id)}
    </details>)}
  </Surface>;
}
