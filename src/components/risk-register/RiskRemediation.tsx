import { useMemo, useState } from "react";
import { ListChecks, Plus } from "lucide-react";
import { RecordSheet } from "@/components/ui/sheet";
import Surface from "@/components/primitives/Surface";
import { StatusChip } from "@/selfhost/components/StatusChip";
import { formatDay } from "@/lib/format";
import { queueCounts, remediationQueue, todayIso, verificationOf, type RemediationRow, type Row } from "@/selfhost/uplift/risk-register/register";
import { reloadRegister, riskPost } from "@/selfhost/uplift/risk-register/client";

const BUTTON = "!inline-flex !w-auto items-center gap-1.5 !rounded-md !border !border-border !bg-card !px-2.5 !py-1 !text-xs !font-semibold !text-foreground hover:!border-border-strong";

type Dialog = { kind: "close" | "verify" | "reject"; action: Row } | { kind: "add" } | null;

function useRemediationDialogs(onChanged: () => void, risk?: Row) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const done = () => { setDialog(null); onChanged(); };
  const element = !dialog ? null : dialog.kind === "add" && risk ? <RecordSheet title="Add remediation action" submitLabel="Add action" onClose={() => setDialog(null)}
    description={<p>Each action has its own owner and deadline. Someone other than the person who closes it verifies the result.</p>}
    onSave={async d => {
      await riskPost("risks/" + encodeURIComponent(risk.id) + "/actions", {
        title: d.get("title"), Owner: d.get("Owner"), "Due date": d.get("Due date"), Verification: d.get("Verification"),
      });
      done();
    }}>
    <label>Action<input name="title" required maxLength={300}/></label>
    <label>Owner<input name="Owner" maxLength={300} defaultValue={risk["Treatment owner"] || risk.Owner || ""}/></label>
    <label>Deadline<input type="date" name="Due date" defaultValue={risk["Remediation due date"] || ""}/></label>
    <label>How will completion be verified?<textarea name="Verification" maxLength={2000} placeholder="For example a passing control test or a configuration export"/></label>
  </RecordSheet> : dialog.kind !== "add" ? <RecordSheet onClose={() => setDialog(null)}
    title={dialog.kind === "close" ? "Close remediation action" : dialog.kind === "verify" ? "Verify remediation" : "Reject and reopen"}
    submitLabel={dialog.kind === "close" ? "Close action" : dialog.kind === "verify" ? "Mark verified" : "Reopen action"}
    description={<p><b className="font-semibold">{dialog.action.title}</b>
      {dialog.action.Verification ? <><br/>Verification: {dialog.action.Verification}</> : null}
      {dialog.kind !== "close" && dialog.action.closureNote ? <><br/>Closure note: {dialog.action.closureNote}</> : null}</p>}
    onSave={async d => {
      const id = encodeURIComponent(dialog.action.id);
      if (dialog.kind === "close") await riskPost("remediation/" + id + "/close", { note: d.get("note") });
      else await riskPost("remediation/" + id + "/verify", { outcome: dialog.kind === "verify" ? "verified" : "rejected", note: d.get("note") });
      done();
    }}>
    <label>{dialog.kind === "close" ? "What was done?" : dialog.kind === "verify" ? "What did you check?" : "What is still missing?"}
      <textarea name="note" required maxLength={2000}/></label>
  </RecordSheet> : null;
  return { setDialog, element };
}

function RowActions({ row, writable, open }: { row: RemediationRow; writable: boolean; open: (d: Dialog) => void }) {
  if (!writable) return null;
  if (row.state === "Open" || row.state === "Overdue")
    return <button type="button" className={BUTTON} onClick={() => open({ kind: "close", action: row.action })}>Close</button>;
  if (row.state === "Awaiting verification") return <span className="inline-flex gap-1.5">
    <button type="button" className={BUTTON} onClick={() => open({ kind: "verify", action: row.action })}>Verify</button>
    <button type="button" className={BUTTON} onClick={() => open({ kind: "reject", action: row.action })}>Reject</button>
  </span>;
  return null;
}

function Closure({ action }: { action: Row }) {
  const parts = [
    action.closedAt && "Closed " + formatDay(action.closedAt) + (action.closedBy ? " by " + action.closedBy : ""),
    action.verifiedAt && "verified " + formatDay(action.verifiedAt) + (action.verifiedBy ? " by " + action.verifiedBy : ""),
  ].filter(Boolean);
  return parts.length ? <span className="text-xs text-muted-foreground">{parts.join(", ")}</span> : null;
}

/** Remediation actions for one risk, in the risk drawer. */
export function RiskRemediation({ risk, actions, writable, onChanged = reloadRegister }: {
  risk: Row; actions: Row[]; writable: boolean; onChanged?: () => void;
}) {
  const rows = useMemo(() => remediationQueue(actions.filter(a => a.risk === risk.id), [risk]), [actions, risk]);
  const { setDialog, element } = useRemediationDialogs(onChanged, risk);
  return <section aria-label="Remediation" data-risk-remediation={rows.length} className="grid gap-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="!m-0 inline-flex items-center gap-1.5 !text-sm !font-semibold"><ListChecks size={14} aria-hidden="true"/>Remediation</h3>
      {writable && !risk.closedAt && <button type="button" className={BUTTON} onClick={() => setDialog({ kind: "add" })}><Plus size={12} aria-hidden="true"/>Add action</button>}
    </div>
    {rows.length ? <ul className="!m-0 grid list-none gap-2 !p-0">
      {rows.map(row => <li key={row.id} data-remediation-row={row.state} className="grid gap-1 rounded-md border border-border p-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <a href={"/actions#" + encodeURIComponent(row.id)} className="text-sm font-medium">{row.title}</a>
          <span className="inline-flex items-center gap-2"><StatusChip label={row.state}/><RowActions row={row} writable={writable && !risk.closedAt} open={setDialog}/></span>
        </div>
        <span className="text-xs text-muted-foreground">{row.owner || "Unassigned"} · {row.due ? "due " + formatDay(row.due) : "no deadline"}
          {risk.treatmentAction === row.id ? " · Current plan" : ""}</span>
        {row.action.Verification && <span className="text-xs">Verification: {row.action.Verification}</span>}
        <Closure action={row.action}/>
      </li>)}
    </ul> : <p className="!m-0 text-sm text-muted-foreground">{risk.Response === "Mitigate" ? "No remediation actions yet." : "Add an action to track work on this risk."}</p>}
    {element}
  </section>;
}

const FILTERS = ["All open", "Overdue", "Awaiting verification", "Verified", "All"] as const;
type Filter = typeof FILTERS[number];
const keep = (filter: Filter, row: RemediationRow) =>
  filter === "All" ? true : filter === "All open" ? row.state === "Open" || row.state === "Overdue" : row.state === filter;

/**
 * Consolidated remediation queue: every action with its owner, deadline, source,
 * verification and closure. Risk actions link back to the risk drawer.
 */
export function RemediationQueue({ actions, risks, writable, openRisk, onChanged = reloadRegister }: {
  actions: Row[]; risks: Row[]; writable: boolean; openRisk: (id: string) => void; onChanged?: () => void;
}) {
  const [filter, setFilter] = useState<Filter>("All open");
  const [scope, setScope] = useState<"risk" | "all">("risk");
  const today = todayIso();
  const scoped = useMemo(() => actions.filter(a => scope === "all" || a.risk), [actions, scope]);
  const rows = useMemo(() => remediationQueue(scoped, risks, today), [scoped, risks, today]);
  const counts = queueCounts(rows);
  const shown = rows.filter(r => keep(filter, r));
  const { setDialog, element } = useRemediationDialogs(onChanged);
  if (!actions.length) return null;
  return <Surface as="section" aria-label="Remediation queue" className="grid gap-3" data-remediation-queue={rows.length}>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="grid gap-1">
        <h2 className="!m-0">Remediation queue</h2>
        <p className="!m-0 text-sm text-muted-foreground">{counts.open} open, {counts.overdue} overdue, {counts.awaiting} awaiting verification, {counts.verified} verified.</p>
      </div>
      <label className="!flex !flex-row items-center gap-2 text-sm">Show
        <select value={scope} onChange={e => setScope(e.target.value as "risk" | "all")} className="!w-auto rounded-md border border-input p-1.5">
          <option value="risk">Risk treatment only</option>
          <option value="all">Every source</option>
        </select>
      </label>
    </div>
    <div role="group" aria-label="Filter remediation" className="flex flex-wrap gap-1.5">
      {FILTERS.map(f => <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
        className={"!w-auto !rounded-full !border !px-3 !py-1 !text-xs !font-semibold " + (filter === f ? "!border-primary !bg-primary !text-primary-foreground" : "!border-border !bg-card !text-foreground")}>
        {f} ({rows.filter(r => keep(f, r)).length})
      </button>)}
    </div>
    {shown.length ? <div className="overflow-x-auto" role="region" aria-label="Remediation actions" tabIndex={0}>
      <table className="w-full text-sm">
        <thead><tr>
          <th scope="col" className="text-left">Action</th><th scope="col" className="text-left">Owner</th><th scope="col" className="text-left">Deadline</th>
          <th scope="col" className="text-left">Source</th><th scope="col" className="text-left">Verification</th><th scope="col" className="text-left">Closure</th>
          {writable && <th scope="col"><span className="sr-only">Actions</span></th>}
        </tr></thead>
        <tbody>{shown.map(row => <tr key={row.id} data-remediation-row={row.state}>
          <td><a href={"/actions#" + encodeURIComponent(row.id)} className="font-medium">{row.title}</a>
            {row.risk && <><br/><button type="button" onClick={() => openRisk(row.risk!.id)}
              className="!inline !w-auto !border-0 !bg-transparent !p-0 text-xs !text-primary underline underline-offset-2">{row.risk.title}</button></>}</td>
          <td>{row.owner || <span className="text-muted-foreground">Unassigned</span>}</td>
          <td className="whitespace-nowrap tabular-nums">{row.due ? formatDay(row.due) : <span className="text-muted-foreground">Not set</span>}</td>
          <td>{row.source}</td>
          <td><StatusChip label={verificationOf(row.action, today)}/>{row.action.Verification && <><br/><span className="text-xs text-muted-foreground">{row.action.Verification}</span></>}</td>
          <td><Closure action={row.action}/>{row.action.closureNote && <><br/><span className="text-xs">{row.action.closureNote}</span></>}</td>
          {writable && <td className="text-right"><RowActions row={row} writable={writable && !row.risk?.closedAt} open={setDialog}/></td>}
        </tr>)}</tbody>
      </table>
    </div> : <p role="status" className="!m-0 text-sm text-muted-foreground">No actions match this filter.</p>}
    {element}
  </Surface>;
}

export default RiskRemediation;
