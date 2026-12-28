import { Questionnaire, type Round } from "./Questionnaire";
import { api, sample } from "../api";
import { VendorWorkspace } from "../uplift/vendors/VendorWorkspace";
type Row = Record<string,string>;

/** Vendor list status. A past review date wins, so overdue reviews stand out and filter together. */
export function vendorStatus(r:Row, today=new Date().toISOString().slice(0,10)): string {
  if (r["Review date"] && r["Review date"].slice(0,10) < today) return "Review overdue";
  return r.Decision || r["Questionnaire status"] || "Pending";
}

/** Days past the review date, or 0 when it is not overdue. */
export function reviewDaysOverdue(r:Row, today=new Date().toISOString().slice(0,10)): number {
  const due = Date.parse((r["Review date"]||"").slice(0,10)+"T00:00:00Z"), now = Date.parse(today+"T00:00:00Z");
  return Number.isFinite(due) && due < now ? Math.round((now-due)/86400000) : 0;
}

export function Vendors({r,evidence,writable}:{r:Row;evidence:Row[];writable:boolean}) {
  const late = reviewDaysOverdue(r);
  return <>
    {late>0 && <details open className="admin-panel"><summary><strong>Review overdue by {late} {late===1?"day":"days"}.</strong></summary>Send the next questionnaire round and record a decision.</details>}
    {r.Tier && <p>Default review interval {r.Tier==="Critical"?180:r.Tier==="Low"?730:365} days</p>}
    <Questionnaire key={r.id+r.updated} vendor={sample ? undefined : {id:r.id,updated:r.updated}} rounds={(r.rounds || []) as unknown as Round[]} evidence={evidence} writable={writable}
      save={body => api("vendors/" + r.id + "/questionnaire", {...body, updated:r.updated})} />
    {!sample && r.id && <VendorWorkspace id={r.id} writable={writable}/>}
  </>;
}
