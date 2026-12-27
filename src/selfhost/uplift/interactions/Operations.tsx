import { useState } from "react";
import { DataTable } from "@/components/ui/DataTable";
import { Drawer } from "@/components/ui/drawer";
import { ActionDialog } from "@/components/ui/ActionDialog";
import { RowButton } from "@/components/ui/empty-state";
import { StatusChip } from "@/selfhost/components/StatusChip";
import { formatDay } from "@/lib/format";

type Check = { id: string; label: string; collector: string; result: string; detail: string };
const sources = new Map(Object.entries({
  directory: "Directory", instance: "Instance", aws: "AWS account", idp: "Identity provider checks", github: "Code hosting",
}));
const checkName = (row: Check) => (sources.get(row.collector) ?? "Program") + ": " + row.label;

export function Checks({ checks }: { checks: Check[] }) {
  const [selected, select] = useState<string>();
  const current = checks.find(c => c.id === selected);
  return <>
    <DataTable label="Check results" rows={checks} rowKey={c => c.id} columns={[
      { label: "Check", sortValue: checkName, render: c => <RowButton onClick={() => select(c.id)}>{checkName(c)}</RowButton> },
      { label: "Result", facet: true, sortValue: c => c.result, render: c => <StatusChip label={c.result}/> },
      { label: "Detail", sortValue: c => c.detail, render: c => <div className="line-clamp-2">{c.detail}</div> },
    ]}/>
    {current && <Drawer open title={checkName(current)} onClose={() => select(undefined)}
      description={<StatusChip label={current.result}/>}>
      <p className="whitespace-pre-wrap break-words">{current.detail}</p>
    </Drawer>}
  </>;
}

type Invite = Record<string,string>;
export function Invitations({ rows, audit, revoke }: {
  rows: Invite[]; audit: (id: string) => string; revoke: (id: string) => Promise<void>;
}) {
  const [selected, select] = useState<Invite>();
  const now = Date.now();
  const status = (row: Invite) => row.revoked ? "Revoked" : Date.parse(row.expires) > now ? "Active" : "Expired";
  return <>
    <DataTable label="Issued invitations" rows={rows} rowKey={r => r.id} columns={[
      { label: "Recipient", sortValue: r => r.email, render: r => r.email },
      { label: "Audit", sortValue: r => audit(r.audit), render: r => audit(r.audit) },
      { label: "Status", facet: true, sortValue: status, render: r => <StatusChip label={status(r)}/> },
      { label: "Expires", sortValue: r => r.expires, render: r => formatDay(r.expires) },
      { label: "Actions", render: r => status(r) === "Active" &&
        <RowButton onClick={() => select(r)}>Revoke access<span className="sr-only"> for {r.email}</span></RowButton> },
    ]}/>
    {selected && <ActionDialog title="Revoke access" submit="Revoke access"
      description={<>End access for <strong>{selected.email}</strong> to {audit(selected.audit)}? They will need a new invitation to return.</>}
      onClose={() => select(undefined)} onApply={() => revoke(selected.id)}
      failure="Could not revoke access. Check the invitation and try again."/>}
  </>;
}

type Draw = {id:string; mode:string; size:number; population:number; seed:string; populationSha256:string;
  updated?:string; headers?:string[]; drawnRows?:string[][]};

export function SampleTimeline({ samples }: { samples: Draw[] }) {
  return <ol aria-label="Recorded samples" className="ml-2 space-y-4 border-l border-border pl-5">
    {[...samples].sort((a,b) => (b.updated || "").localeCompare(a.updated || "")).map(s =>
      <li key={s.id} className="relative min-w-0 break-words">
        <span aria-hidden="true" className="absolute -left-[1.6rem] top-2 size-3 rounded-full bg-primary"/>
        {s.updated && <time className="text-xs text-muted-foreground" dateTime={s.updated}>{formatDay(s.updated)}</time>}
        <p><strong>{s.mode}</strong> | {s.size} of {s.population} | Seed <code>{s.seed}</code></p>
        <p className="break-all">SHA-256 <code tabIndex={0} title="Fingerprint of the records available when the sample was drawn">{s.populationSha256}</code></p>
        {s.drawnRows && <details><summary>Drawn tickets</summary>
          <div className="max-h-80 overflow-auto">
            <DataTable<string[]> label="Drawn tickets" rows={s.drawnRows} columns={(s.headers ?? []).map((label, i) =>
              ({label, sortValue: row => row[i], render: row => row[i]}))}/>
          </div>
        </details>}
      </li>)}
  </ol>;
}
