import { useRef, useState } from "react";
import { api } from "../api";
import { formatDay } from "@/lib/format";
import { csvDocument, downloadCsv } from "@/lib/csv-cell";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DISCLAIMER } from "../components/HostingPrompt";
// Policy lifecycle workspace: authoring, approval, publication, campaigns and renewal.
export { PolicyWorkspace } from "../uplift/policies/PolicyWorkspace";
type Row = Record<string,string>;
const day = (value?: string | null) => (value ? formatDay(value) : "Not yet");
import { lineDiff } from "../diff";
function Changes({before,after}:{before:string;after:string}) {
  const diff = lineDiff(before || "",after || "");
  if (!diff) return <p>Too long to compare here. Review the full text below.</p>;
  return <>{diff.map(({op,text},i)=><div key={i}>{op==="added" ? <>Added: <ins>{text}</ins></> :
    op==="removed" ? <>Removed: <del>{text}</del></> : text}</div>)}</>;
}
export function PolicyAcknowledgements({ policy, rows, people }: { policy: Row; rows: Row[]; people?: Row[] }) {
  const current = rows.filter(row => row.policy === policy.id && String(row.version) === String(policy.version));
  const count = current.length;
  const actors = new Set(current.map(a=>a.actor?.toLowerCase()));
  return <><details className="compliance-list"><summary>Version {policy.version || 1}. {count} {count === 1 ? "acknowledgement" : "acknowledgements"} for this version.</summary>
    {count ? <ul>{current.map((a,i) => <li key={a.id || i}>{a.actor || "Unknown account"}</li>)}</ul> : <p>No acknowledgements recorded.</p>}
  </details>
    {people && policy["Review state"]==="Approved" && <details><summary>Acknowledgement status</summary>
      {["Acknowledged","Pending","Departed"].map(label=>{
        const group = people.filter(p=>(p.Status==="Left"?"Departed":actors.has(p.Email?.toLowerCase())?"Acknowledged":"Pending")===label);
        return <details key={label} className="compliance-list" open><summary>{label} ({group.length})</summary>{group.map(p=>p.title).join(", ") || "No matching people."}</details>;
      })}
    </details>}</>;
}

/** People who still need to acknowledge the current version. Departed people are left out. */
export function pendingPeople(policy: Row, rows: Row[], people: Row[] = []): Row[] {
  const actors = new Set(rows.filter(a => a.policy === policy.id && String(a.version) === String(policy.version))
    .map(a => a.actor?.toLowerCase()).filter(Boolean));
  return people.filter(p => p.Status !== "Left" && !actors.has(p.Email?.toLowerCase()))
    .sort((a, b) => (a.title || "").localeCompare(b.title || ""));
}

/**
 * Acknowledged count for the Policies list. With a people directory it opens the
 * pending list, with Copy emails and a CSV download.
 */
export function AcknowledgedCount({ policy, rows, people }: { policy: Row; rows: Row[]; people?: Row[] }) {
  const [copied, setCopied] = useState("");
  const count = rows.filter(a => a.policy === policy.id && String(a.version) === String(policy.version)).length;
  if (!people) return <Popover>
    <PopoverTrigger asChild><button type="button" className="compliance-action tabular-nums">{count}</button></PopoverTrigger>
    <PopoverContent><PolicyAcknowledgements policy={policy} rows={rows}/></PopoverContent>
  </Popover>;
  const pending = pendingPeople(policy, rows, people);
  const emails = pending.map(p => p.Email).filter(Boolean);
  const copy = () => navigator.clipboard?.writeText(emails.join(", "))
    .then(() => setCopied("Copied " + emails.length + (emails.length === 1 ? " email." : " emails.")))
    .catch(() => setCopied("Copy is blocked here. Use the CSV instead."));
  const csv = () => downloadCsv(csvDocument([
    ["Policy", policy.title, "Version " + (policy.version || 1)],
    ["Name", "Email", "Team", "Status"],
    ...pending.map(p => [p.title, p.Email, p.Team, "Pending"]),
    [],
    ["Notice", DISCLAIMER],
  ]), "policy-acknowledgements-pending");
  return <Popover>
    <PopoverTrigger asChild>
      <button type="button" data-ack-count={count} data-ack-pending={pending.length}
        title="See who still needs to acknowledge this policy" aria-label={count + " acknowledged, " + pending.length + " pending. Show who is pending"}
        className="!inline-flex !w-auto items-center gap-1.5 !rounded-full !border !border-border !bg-card !px-2.5 !py-0.5 !text-xs !font-semibold tabular-nums hover:!border-border-strong">
        {count}<span className="font-normal text-muted-foreground">{pending.length ? pending.length + " pending" : "all done"}</span>
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-80 p-0" data-ack-popover="">
      <div className="border-b border-border px-3 py-2">
        <p className="!m-0 text-sm font-semibold">{pending.length ? pending.length + " still to acknowledge" : "Everyone has acknowledged"}</p>
        <p className="!m-0 text-xs text-muted-foreground">Version {policy.version || 1}. {count} acknowledged.</p>
      </div>
      {pending.length > 0 && <ul className="!m-0 grid max-h-56 list-none gap-1 overflow-y-auto !p-3 text-sm">
        {pending.map(p => <li key={p.id || p.Email} className="flex items-baseline justify-between gap-2">
          <span className="truncate font-medium">{p.title || p.Email}</span>
          <span className="truncate text-xs text-muted-foreground">{p.Email}</span>
        </li>)}
      </ul>}
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
        <button type="button" onClick={() => void copy()} disabled={!emails.length}
          className="!w-auto !rounded-md !border !border-primary !bg-primary !px-2.5 !py-1 !text-xs !font-semibold !text-primary-foreground">Copy emails</button>
        <button type="button" onClick={csv} disabled={!pending.length}
          className="!w-auto !rounded-md !border !border-border !bg-card !px-2.5 !py-1 !text-xs !font-semibold">Download CSV</button>
        {copied && <span role="status" className="text-xs text-muted-foreground">{copied}</span>}
      </div>
    </PopoverContent>
  </Popover>;
}

export function PolicyHistory({ id }: { id: string }) {
  const request = useRef(0);
  const [versions, setVersions] = useState<Row[]>();
  const [failed, setFailed] = useState(false);
  return <details onToggle={event => {
    const current = ++request.current;
    if (event.currentTarget.open) {
      setVersions(undefined);
      setFailed(false);
      api<Row[]>("policies/" + id + "/history").then(rows => {
        if (current === request.current) setVersions(rows);
      }).catch(() => { if (current === request.current) setFailed(true); });
    }
  }}>
    <summary>Version history and approvals</summary>
    {failed && <p role="alert">Could not load policy history. Close and reopen to retry.</p>}
    {!failed && !versions && <p role="status">Loading policy history...</p>}
    {versions?.length === 0 && <p>No versions recorded yet.</p>}
    {versions?.map((row, index) => {
      const prior = versions[index + 1];
      return <section key={index}>
        <h4>{["Version " + row.version, row["Review state"], day(row.updated)].join(" · ")}</h4>
        <p>{row.title} {row.editedBy && "edited by " + row.editedBy}
          {row.approvedBy && ", approved by " + row.approvedBy}</p>
        {Array.isArray(row.approvals) && row.approvals.map(({actor, at}) => <p key={actor}>Approval by {actor} on {day(at)}</p>)}
        {prior && prior["Policy text"] !== row["Policy text"] ?
          <><p>Changes from version {prior.version}</p><Changes before={prior["Policy text"]} after={row["Policy text"]}/>
            <details><summary>Full text</summary><pre>{row["Policy text"]}</pre></details></> :
          !prior && <p>{row["Policy text"]}</p>}
      </section>;
    })}
  </details>;
}
