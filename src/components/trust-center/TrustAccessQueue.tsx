import { EmailChoice } from "@/selfhost/components/Email";
import { useState, type MouseEvent } from "react";
import { Inbox } from "lucide-react";
import { EmptyState, RecordTable } from "@/components/ui/empty-state";
import { RecordSheet, type SaveRecord } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { formatDay } from "@/lib/format";
import {
  ACCESS_DURATIONS,
  daysLeft,
  eligibleStatements,
  grantState,
  isAwaitingDecision,
  matchBadges,
  splitQueue,
  trustGrants,
  type AccessDuration,
  type TrustRow,
} from "@/lib/trust-center/access";

export interface ApproveOptions {
  sendEmail?: boolean;
  days: AccessDuration;
  documents: string[];
  revisions?: Record<string,string>;
}

export interface TrustAccessQueueProps {
  requests: TrustRow[];
  onCreate?: SaveRecord;
  onRevokeRequest?: (id: string) => void;
  /** Trust Center statements. Only NDA approved ones the requester may read are offered. */
  statements: TrustRow[];
  /** Guest invites. Used for the active access list and Revoke. */
  invites?: TrustRow[];
  onDecide: (id: string, decision: "approve" | "decline", options?: ApproveOptions) => void;
  onRevoke?: (inviteId: string) => void;
  /** Id of the request or invite currently being saved. Its buttons are disabled. */
  busy?: string;
  now?: number;
  /** Controlled create sheet, so the page header can open it. */
  createOpen?: boolean;
  onCreateOpenChange?: (open: boolean) => void;
}

const s = (v: unknown) => (typeof v === "string" ? v : "");

/** A count with its label as one quiet chip, so header totals never need pipe separators. */
function CountChip({ n, label, tone }: { n: number; label: string; tone?: "warning" | "success" }) {
  const color = tone === "warning" ? "border-warning/30 bg-warning-soft text-warning"
    : tone === "success" ? "border-success/30 bg-success-soft text-success" : "border-border bg-muted text-muted-foreground";
  const href = label === "active" ? "?grants=active#grants" : "?f.Queue=" + label + "#records";
  return <a href={href} title={label === "active" ? "View active access grants" : "Show " + label + " requests"}
    className={"inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs " + color}>
    <span className="font-semibold tabular-nums">{n}</span>{label}
  </a>;
}

function RequestActions({
  request,
  statements,
  onDecide,
  busy,
}: {
  request: TrustRow;
  statements: TrustRow[];
  onDecide: TrustAccessQueueProps["onDecide"];
  busy?: string;
}) {
  const id = s(request.id);
  const eligible = eligibleStatements(statements, request.Email);
  const disabled = busy === id;
  const [sendEmail,setSendEmail] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const count = eligible.filter(st => selected.includes(s(st.id))).length;
  const approve = (days: AccessDuration) => (event: MouseEvent<HTMLButtonElement>) => {
    const form = event.currentTarget.form;
    const documents = form
      ? new FormData(form).getAll("documents").filter((d): d is string => typeof d === "string")
      : [];
    const revisions = Object.fromEntries(eligible.filter(st => documents.includes(s(st.id)) && st.revision).map(st => [s(st.id), s(st.revision)]));
    onDecide(id, "approve", { days, documents, revisions, ...(sendEmail && {sendEmail}) });
  };
  return (
    <form data-trust-request={id} className="min-w-40 space-y-2" onSubmit={e => e.preventDefault()}>
      <details open className="text-right">
        <summary className="cursor-pointer text-xs text-muted-foreground">Review scope ({count} selected)</summary>
        {s(request.Reason) && <p><b>Reason</b> {s(request.Reason)}</p>}
        {s(request.requested) && <p><b>Requested documents</b> {s(request.requested)}</p>}
        <fieldset>
          <legend>Documents to share</legend>
          {!eligible.length && <p>No eligible statements. Assign a reader in the Trust Center first.</p>}
          {eligible.map((st) => (
            <label key={s(st.id)}>
              <input name="documents" type="checkbox" value={s(st.id)} checked={selected.includes(s(st.id))}
                onChange={event => {
                  const { checked, value } = event.currentTarget;
                  setSelected(ids => checked ? [...ids, value] : ids.filter(id => id !== value));
                }}/>
              {s(st.title)}{s(st.Statement) && <small className="block whitespace-pre-wrap">{s(st.Statement)}</small>}
            </label>
          ))}
        </fieldset>
      </details>
      <EmailChoice label="Email access link on approval" checked={sendEmail} onChange={setSendEmail}/>
      {/* Approve is the primary decision: the first duration is solid navy, Deny stays secondary. */}
      <div className="flex flex-wrap items-center justify-end gap-2 [&>button]:!w-auto [&>button]:whitespace-nowrap [&>button]:!rounded-md [&>button]:!border [&>button]:!px-3 [&>button]:!py-1.5 [&>button]:!text-xs [&>button]:!font-semibold [&>button]:!border-border-strong [&>button]:!bg-card [&>button]:!text-foreground [&>button:disabled]:cursor-not-allowed [&>button:first-child]:!border-primary [&>button:first-child]:!bg-primary [&>button:first-child]:!text-primary-foreground [&>button:first-child:disabled]:!opacity-100">
          {ACCESS_DURATIONS.map((days) => (
            <button key={days} type="button" disabled={disabled || !count} onClick={approve(days)}>
              Approve for {days} days
            </button>
          ))}
          <button type="button" disabled={disabled} onClick={() => onDecide(id, "decline")}>
            Deny
          </button>
      </div>
      {!count && <span role="note" className="block text-right text-xs text-muted-foreground">
        Select documents after verifying the recipient.
      </span>}
    </form>
  );
}

/**
 * Admin queue for Trust Center access: pending requests with allowlist and
 * CRM badges, one click approval for 30 or 90 days with document scope,
 * Deny, and Revoke for active access.
 */
export function TrustAccessQueue({
  requests,
  onCreate,
  onRevokeRequest,
  statements,
  invites = [],
  onDecide,
  onRevoke,
  busy,
  now = Date.now(),
  createOpen,
  onCreateOpenChange,
}: TrustAccessQueueProps) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = createOpen ?? ownOpen;
  const setOpen = onCreateOpenChange ?? setOwnOpen;
  const create = () => setOpen(true);
  const { queue, decided } = splitQueue(requests);
  const grants = trustGrants(invites, now);
  const activeOnly = typeof location !== "undefined" && new URLSearchParams(location.search).get("grants") === "active";
  const active = grants.filter((g) => grantState(g, now) === "Active");
  return (
    <section id="access-requests" aria-label="Trust Center access" data-trust-queue="">
      <header className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="!m-0">Access requests</h2>
        <p role="status" className="!m-0 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground" aria-label={queue.length + " waiting, " + active.length + " active, " + decided.length + " decided"}>
          <CountChip n={queue.length} label="waiting" tone={queue.length ? "warning" : undefined}/>
          <CountChip n={active.length} label="active" tone={active.length ? "success" : undefined}/>
          <CountChip n={decided.length} label="decided"/>
        </p>
        {onCreate && !!requests.length && <button type="button" className="btn-secondary ml-auto !py-1.5 !text-sm" onClick={create}>Log a request</button>}
      </header>
      <RecordTable label="Requester" rows={[...queue, ...decided]}
        filters={[{label:"Queue",plural:"requests",values:r => [isAwaitingDecision(r) ? "waiting" : "decided"]}]}
        status={r => s(r.Status) || "Pending review"}
        searchText={r => [r.company, r.requester, r.name, r.Reason].join(" ")}
        empty={<EmptyState icon={Inbox} message="Requests from the public Trust Center will appear here." action={onCreate ? "Log a request" : undefined} onAction={create}/>}
        renderTitle={r => <div className="space-y-1">
          <div className="font-medium">{s(r.requester) || s(r.name) || s(r.title) || s(r.company)}</div>
          <div>{s(r.Email)}</div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Verification">
            {matchBadges(r).map(b => <Badge key={b.label} variant={b.tone} size="sm">{b.label}</Badge>)}
            {r.match !== "domain" && <span className="text-xs">No approved domain match</span>}
          </div>
        </div>}
        actions={r => <TrustDecision request={r} {...{ statements, onDecide, busy, onRevokeRequest, now }}/>}/>
      {open && onCreate && <RecordSheet title="Log a request" onSave={onCreate} onClose={() => setOpen(false)}>
        <label>Company<input name="title" required/></label>
        <label>Work email<input name="Email" type="email" required/></label>
        <label>Reason<textarea name="Reason"/></label>
        <input name="Status" type="hidden" value="Pending"/>
      </RecordSheet>}
      {(grants.length > 0 || activeOnly) && (
        <>
          <h3 id="grants">Granted access</h3>
          {activeOnly && <p>{active.length} active grants. <a href={grants.length ? "?#grants" : "?#access-requests"}>Show all grants</a></p>}
          <ul>
            {(activeOnly ? active : grants).map((g) => {
              const state = grantState(g, now);
              const id = s(g.id);
              return (
                <li key={id} data-grant={state}>
                  {s(g.email)} · {state}
                  {state === "Active" && `, ${daysLeft(g, now)} days left, until ${formatDay(s(g.expires))}`}
                  {state === "Active" && Array.isArray(g.currentTitles)
                    ? <span className="block">{g.currentTitles.length
                      ? "Current documents — " + g.currentTitles.join(", ")
                      : "No current documents. Review a new request to restore access."}</span>
                    : Array.isArray(g.documents) && ` · ${g.documents.length} documents`}
                  {state === "Active" && onRevoke && (
                    <>
                      {" "}
                      <button type="button" disabled={busy === id} onClick={() => onRevoke(id)}>
                        Revoke access
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

export default TrustAccessQueue;

export function TrustDecision({ request: r, statements, onDecide, busy, onRevokeRequest, now = Date.now() }:
  Pick<TrustAccessQueueProps, "statements" | "onDecide" | "busy" | "onRevokeRequest" | "now"> & { request: TrustRow }) {
  if (["Pending", "Preapproved"].includes(s(r.Status))) {
    return <RequestActions request={r} statements={statements} onDecide={onDecide} busy={busy}/>;
  }
  if (r.Status !== "Approved" || !s(r.expires)) return <>Reviewed</>;
  return <>
    <p>{Date.parse(s(r.expires)) > now ? "Expires" : "Expired"} {formatDay(s(r.expires))}</p>
    {Array.isArray(r.documents) && r.documents.map(id =>
      <p key={String(id)}>{s(statements.find(st => st.id === id)?.title) || "Statement unavailable"}</p>)}
    {onRevokeRequest && Date.parse(s(r.expires)) > now &&
      <button type="button" disabled={busy === r.id} onClick={() => onRevokeRequest(s(r.id))}>Revoke approved request</button>}
  </>;
}
