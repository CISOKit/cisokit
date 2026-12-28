import { vendorRecordHref } from "../vendors/client";
import { useEffect, useState } from "react";
import Surface from "@/components/primitives/Surface";
import { api } from "../../api";
import type { Round } from "../../pages/Questionnaire";

type Vendor = Record<string,string>;
const day = 86400000;
const iso = (ms:number) => new Date(ms).toISOString().slice(0,10);
export function reassessment(v:Vendor, now:number) {
  const rounds = (v.rounds || []) as unknown as Round[];
  const round = rounds.at(-1);
  const findings = (v.findings || []) as unknown as {status:string;severity:string}[];
  const urgent = findings.some(f=>["Open","Remediating"].includes(f.status) && ["High","Critical"].includes(f.severity));
  const interval = v.Tier === "Critical" ? 180 : v.Tier === "Low" ? 730 : 365;
  const last = Date.parse(v.reviewedAt);
  const cadence = Number.isFinite(last) ? iso(last+interval*day) : "";
  const due = [v["Review date"]?.slice(0,10),cadence].filter(Boolean).sort()[0];
  const active = !!round && v["Questionnaire status"] !== "Reviewed";
  const reasons = [
    urgent && "High or critical finding",
    due && due <= iso(now+30*day) && (due < iso(now) ? "Overdue" : "Due within 30 days"),
    !due && !active && "No review scheduled",
    active && (round.items.some(item=>item.status==="Follow up") ? "Follow-up needed" : "Round in progress"),
  ].filter(Boolean);
  return {vendor:v,due,active,urgent,reasons};
}

export function ReassessmentQueue({vendors,writable}:{vendors:Vendor[];writable:boolean}) {
  const [now,setNow] = useState(Date.now);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [update,setUpdate] = useState("");
  useEffect(()=>{
    let live = true, checking = false;
    const versions = new Map(vendors.map(v=>[v.id,v.updated]));
    setUpdate("");
    async function check() {
      setNow(Date.now());
      if (document.hidden || checking) return;
      checking = true;
      try {
        const current = await api<{id:string;updated:string}[]>("vendors/reassessment-versions");
        const changed = current.length !== versions.size || current.some(v=>versions.get(v.id)!==v.updated);
        if (live) setUpdate(changed ? "Vendor records changed. Save any edits and refresh to review the latest activity." : "");
      } catch {
        if (live) setUpdate("Could not check for new vendor activity. Check your connection.");
      } finally { checking = false; }
    }
    const timer = setInterval(check,60000);
    document.addEventListener("visibilitychange",check);
    return ()=>{live=false;clearInterval(timer);document.removeEventListener("visibilitychange",check);};
  },[vendors]);
  const queue = vendors.map(v=>reassessment(v,now)).filter(entry=>entry.reasons.length)
    .sort((a,b)=>Number(b.urgent)-Number(a.urgent) || (a.due || "9999").localeCompare(b.due || "9999"));
  if (!vendors.length && !update) return null;
  return <Surface as="section" className="grid gap-3">
    <details open className="admin-panel"><summary><h2 className="inline">Supplier reassessment ({queue.length})</h2></summary>
    {update && <p role="status">{update} <button type="button" onClick={()=>location.reload()}>Refresh page</button></p>}
    <p>Reviews use the earlier of the recorded date and the tier interval after the last review. Open high or critical findings bring a supplier back here immediately. Open vendor details below to share or review an active round.</p>
    {!queue.length && <p>No reviews due in the next 30 days.</p>}
    {error && <p role="alert">{error}</p>}
    {queue.map(({vendor:v,due,active,reasons})=><div key={v.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
      <div><strong><a href={vendorRecordHref(v.id)}>{v.title}</a></strong> / {v.Owner || "Unassigned"} {due && " / "+due}
        {active && " / "+v["Questionnaire status"]}
        <p>{reasons.join(" / ")}</p></div>
      {!active && writable && <button type="button" disabled={busy} onClick={async ()=>{
        setBusy(true);
        try {
          await api("vendors/"+v.id+"/questionnaire",{action:"open",updated:v.updated});
          location.reload();
        } catch { setError("Could not start a round. Refresh and check the vendor."); setBusy(false); }
      }}>Start review for {v.title}</button>}
    </div>)}
    </details>
  </Surface>;
}
