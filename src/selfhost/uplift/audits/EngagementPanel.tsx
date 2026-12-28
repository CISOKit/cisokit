/**
 * Audit engagement workspace: scope and milestones, a request board by
 * stage, deadlines, bottlenecks, sampled versions, discussions and verified
 * closure. The server decides access; this panel hides what a role cannot use.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Surface from "@/components/primitives/Surface";
import { formatDateTime } from "@/lib/format";
import { StatusChip } from "../../components/StatusChip";
import { FilterChip, FilterNotice, reveal } from "../risk-register/Drill";
import {
  MILESTONE_FIELDS, EngagementError, countdown, engagementRequest, filterCards, milestoneCountdown, versionLabel,
  type Blocker, type Board, type Card,
} from "./client";

type Control = Record<string, string>;
// Other audit actions on this page announce record changes. The board reloads on each.
const CHANGED = "cisokit:records-changed";
const short = (sha?: string | null) => (sha ? sha.slice(0, 12) : "");

/** Board filters behind the summary chips. Each keeps the cards in that state. */
export type Focus = "" | "overdue" | "dueSoon" | "review" | "revision" | "accepted";
export const FOCUS_LABEL: Record<Exclude<Focus, "">, string> = {
  overdue: "overdue requests", dueSoon: "requests due soon", review: "requests awaiting review",
  revision: "returned requests", accepted: "accepted requests",
};
export function matchesFocus(card: Card, focus: Focus): boolean {
  if (!focus) return true;
  if (focus === "overdue") return card.overdue;
  if (focus === "dueSoon") return card.dueSoon;
  return card.stage === focus;
}

function Notice({ error, notice }: { error: string; notice: string }) {
  return <>{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}</>;
}

function useAction(reload: () => void) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [blockers, setBlockers] = useState<Blocker[]>([]);
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return false;
    setBusy(true); setError(""); setNotice(""); setBlockers([]);
    try {
      await work();
      setNotice(done);
      reload();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
      if (e instanceof EngagementError) setBlockers(e.blockers);
      return false;
    } finally { setBusy(false); }
  };
  return { error, notice, blockers, busy, run };
}

function MilestoneStrip({ board }: { board: Board }) {
  const { points, missing, next } = board.deadlines.milestones;
  return <section aria-label="Audit milestones" className="grid gap-2">
    <h5 className="font-semibold">Milestones</h5>
    {next && <p><strong>Next: {next.label}</strong> on {next.date} ({milestoneCountdown(next).toLowerCase()})</p>}
    {points.length ? <ol className="flex flex-wrap gap-2">
      {points.map(p => <li key={p.key} className="drill-card !px-3 !py-2 text-sm" data-state={p.state}
        aria-current={next?.key === p.key ? "step" : undefined}>
        <span className="block font-medium">{p.label}</span>
        <span className="block">{p.date}</span>
        <span className="block text-muted-foreground">{milestoneCountdown(p)}</span>
      </li>)}
    </ol> : <p>No milestone dates yet.</p>}
    {!!missing.length && <p className="text-sm text-muted-foreground">Not scheduled: {missing.join(", ")}.</p>}
  </section>;
}

function Bottlenecks({ board, owner, setOwner }: { board: Board; owner: string; setOwner: (owner: string) => void }) {
  if (!board.bottlenecks.length) return <section aria-label="Bottlenecks"><h5 className="font-semibold">Bottlenecks</h5><p>No owner is holding up this engagement.</p></section>;
  return <section aria-label="Bottlenecks" className="grid gap-2">
    <h5 className="font-semibold">Bottlenecks</h5>
    <ul className="grid gap-1">{board.bottlenecks.slice(0, 6).map(b => <li key={b.owner} className="flex flex-wrap items-center gap-2">
      <FilterChip label={b.owner + " · " + b.open + " active"} pressed={owner === b.owner} controls={"board-" + board.audit.id}
        name={owner === b.owner ? "Show every owner. Showing requests for " + b.owner : "Show the " + b.open + " active requests for " + b.owner}
        onToggle={() => { setOwner(owner === b.owner ? "" : b.owner); reveal("#board-" + CSS.escape(board.audit.id)); }}/>
      {b.reasons.map(r => <StatusChip key={r} label={r}/>)}
      {b.oldestIdle > 0 && <span className="text-sm text-muted-foreground">oldest idle {b.oldestIdle} days</span>}
    </li>)}</ul>
  </section>;
}

function Discussion({ card, closed, onSaved }: { card: Card; closed: boolean; onSaved: () => void }) {
  const [message, setMessage] = useState("");
  const { error, notice, busy, run } = useAction(onSaved);
  return <section className="grid gap-2" aria-label={"Discussion for " + card.title}>
    <h6 className="font-semibold">Discussion ({card.comments.length})</h6>
    {card.comments.length ? <ol className="grid max-h-60 gap-2 overflow-y-auto">
      {card.comments.map((c, i) => <li key={i} className="rounded bg-muted p-2 text-sm">
        <span className="block text-muted-foreground">{c.author} · {c.role} · {formatDateTime(c.at)}{c.action !== "comment" ? " · " + c.action : ""}</span>
        <span className="whitespace-pre-wrap">{c.message}</span>
      </li>)}
    </ol> : <p className="text-sm">No comments yet.</p>}
    {!closed && <form className="grid gap-2" onSubmit={e => {
      e.preventDefault();
      if (!message.trim()) return;
      void run(async () => {
        const response = await fetch("/api/auditor/" + encodeURIComponent(card.id) + "/comment", {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message }),
        });
        if (!response.ok) throw new EngagementError(response.status === 409 ? "This audit closed. Reload the page." : "Could not add the comment.");
        setMessage("");
      }, "Comment added.");
    }}>
      <label>Comment<textarea value={message} maxLength={4000} onChange={e => setMessage(e.target.value)}/></label>
      <button type="submit" disabled={busy || !message.trim()}>Add comment</button>
    </form>}
    <Notice error={error} notice={notice}/>
  </section>;
}

function RequestCard({ card, board, admin, controls, onSaved }: { card: Card; board: Board; admin: boolean; controls: Control[]; onSaved: () => void }) {
  const closed = !!board.audit.closedAt;
  const plan = useAction(onSaved);
  const withdraw = useAction(onSaved);
  const active = !["accepted", "withdrawn"].includes(card.stage) && !closed;
  const due = card.overdue ? "Overdue" : card.dueSoon ? "Due soon" : "";
  return <li className="rounded border bg-card p-2 text-sm" id={"request-" + card.id}>
    <details>
      <summary className="cursor-pointer">
        <span className="block font-medium">{card.title}</span>
        <span className="block text-muted-foreground">{card.owner || "Unassigned"}{card.controlTitle ? " · " + card.controlTitle : ""}</span>
        <span className="mt-1 flex flex-wrap gap-1">
          {due && <StatusChip label={due}/>}
          {card.returns > 0 && <StatusChip label={card.returns === 1 ? "Returned once" : "Returned " + card.returns + " times"}/>}
          {card.sampled?.newerVersion && <StatusChip label="Newer version in vault" tone="info"/>}
        </span>
        <span className="block">{card.stage === "accepted" || card.stage === "withdrawn" ? card.status : countdown(card.daysLeft)}</span>
      </summary>
      <div className="mt-2 grid gap-3">
        {card.request && <p className="whitespace-pre-wrap">{card.request}</p>}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt>Status</dt><dd>{card.status}</dd>
          <dt>Due</dt><dd>{card.due || "Not set"}</dd>
          <dt>Evidence</dt><dd>{versionLabel(card.sampled)}{card.receipt && " (mapping receipt only, evidence still missing)"}</dd>
          {card.sampled?.sha256 && <><dt>SHA-256</dt><dd><code title={card.sampled.sha256}>{short(card.sampled.sha256)}</code></dd></>}
          {card.sampled?.uploadedAt && <><dt>Captured</dt><dd>{formatDateTime(card.sampled.uploadedAt)}</dd></>}
          {card.sampled?.newerVersion && <><dt>Vault</dt><dd>Version {card.sampled.currentVersion} is newer. This request stays pinned to the sampled version.</dd></>}
          {card.accepted && <><dt>Accepted</dt><dd>{card.accepted.by} · {formatDateTime(card.accepted.at)}</dd></>}
          {card.withdrawn && <><dt>Withdrawn</dt><dd>{card.withdrawn.by} · {card.withdrawn.reason}</dd></>}
          {card.lastActivity && <><dt>Last activity</dt><dd>{formatDateTime(card.lastActivity)}</dd></>}
        </dl>
        {active && <a href={"/auditor?engagement=" + encodeURIComponent(card.id)}>
          {card.stage === "review" ? "Review the response in Auditor Portal" : "Attach evidence in Auditor Portal"}
        </a>}
        <Discussion card={card} closed={closed} onSaved={onSaved}/>
        {admin && active && <form className="grid gap-2" aria-label={"Assign " + card.title} onSubmit={e => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          void plan.run(() => engagementRequest(encodeURIComponent(board.audit.id) + "/requests/" + encodeURIComponent(card.id) + "/plan", {
            assignee: String(form.get("assignee") || ""), due: String(form.get("due") || ""), control: String(form.get("control") || card.control),
          }), "Request updated.");
        }}>
          <h6 className="font-semibold">Owner and deadline</h6>
          <label>Owner<input name="assignee" defaultValue={card.assignee} maxLength={200} placeholder={card.owner || "Control owner"}/></label>
          <label>Due date<input name="due" type="date" defaultValue={card.due}/></label>
          <label>Control<select name="control" defaultValue={card.control}>
            {board.engagement.scope.map(s => <option key={s.id} value={s.id}>{controls.find(c => c.id === s.id)?.title || s.title}</option>)}
          </select></label>
          <button type="submit" disabled={plan.busy}>Save owner and deadline</button>
          <Notice error={plan.error} notice={plan.notice}/>
        </form>}
        {admin && active && <form className="grid gap-2" aria-label={"Withdraw " + card.title} onSubmit={e => {
          e.preventDefault();
          const reason = String(new FormData(e.currentTarget).get("reason") || "");
          void withdraw.run(() => engagementRequest(encodeURIComponent(board.audit.id) + "/requests/" + encodeURIComponent(card.id) + "/withdraw", { reason }), "Request withdrawn.");
        }}>
          <label>Reason for withdrawal<input name="reason" required maxLength={2000}/></label>
          <button type="submit" disabled={withdraw.busy}>Withdraw request</button>
          <Notice error={withdraw.error} notice={withdraw.notice}/>
        </form>}
      </div>
    </details>
  </li>;
}

function RequestBoard({ board, admin, controls, onSaved, owner, setOwner, focus, setFocus }: {
  board: Board; admin: boolean; controls: Control[]; onSaved: () => void;
  owner: string; setOwner: (owner: string) => void; focus: Focus; setFocus: (focus: Focus) => void;
}) {
  const [query, setQuery] = useState("");
  const owners = useMemo(() => [...new Set(board.stages.flatMap(s => s.items.map(c => c.owner)).filter(Boolean))].sort(), [board]);
  const all = board.stages.flatMap(s => s.items);
  const shown = all.filter(c => matchesFocus(c, focus) && filterCards([c], query, owner).length).length;
  const filters = [focus && FOCUS_LABEL[focus], owner && "owner " + owner].filter(Boolean).join(", ");
  return <section aria-label="Request board" className="grid gap-2" id={"board-" + board.audit.id}>
    <div className="flex flex-wrap items-end gap-3">
      <h5 className="font-semibold">Request board</h5>
      <label>Search requests<input type="search" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <label>Owner<select value={owner} onChange={e => setOwner(e.target.value)}>
        <option value="">Every owner</option>{owners.map(o => <option key={o}>{o}</option>)}
      </select></label>
      <a className="drill-quiet" href={"/api/audits/" + encodeURIComponent(board.audit.id) + "/board.csv"} download>Download request CSV</a>
    </div>
    {filters && <FilterNotice shown={shown} total={all.length} label={filters} onClear={() => { setFocus(""); setOwner(""); }}/>}
    <div className="overflow-x-auto" role="region" aria-label="Request stages" tabIndex={0}>
      <div className="grid min-w-[56rem] grid-cols-5 gap-2">
        {board.stages.map(stage => {
          const items = filterCards(stage.items, query, owner).filter(c => matchesFocus(c, focus));
          return <section key={stage.key} aria-label={stage.label} className="rounded border bg-muted/40 p-2">
            <h6 className="mb-2 flex items-center justify-between font-semibold"><span>{stage.label}</span><span>{items.length}</span></h6>
            {items.length ? <ul className="grid gap-2">{items.map(card =>
              <RequestCard key={card.id} card={card} board={board} admin={admin} controls={controls} onSaved={onSaved}/>)}</ul>
              : <p className="text-sm text-muted-foreground">None</p>}
          </section>;
        })}
      </div>
    </div>
  </section>;
}

function PlanForm({ board, controls, onSaved }: { board: Board; controls: Control[]; onSaved: () => void }) {
  const { error, notice, busy, run } = useAction(onSaved);
  const e = board.engagement;
  const primary = e.scope.find(s => s.primary)?.id;
  return <details><summary>Edit scope and milestones</summary>
    <form className="grid gap-2" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      void run(() => engagementRequest(encodeURIComponent(board.audit.id) + "/engagement", {
        expectedRevision: e.revision,
        lead: String(form.get("lead") || ""), objectives: String(form.get("objectives") || ""),
        responseDays: Number(form.get("responseDays") || 14),
        controls: form.getAll("controls").map(String),
        milestones: Object.fromEntries(MILESTONE_FIELDS.map(([key]) => [key, String(form.get(key) || "")])),
      }), "Engagement plan saved.");
    }}>
      <label>Audit lead<input name="lead" defaultValue={e.lead} maxLength={200}/></label>
      <label>Objectives<textarea name="objectives" defaultValue={e.objectives} maxLength={4000}/></label>
      <label>Response window for new requests (days)<input name="responseDays" type="number" min={1} max={90} defaultValue={e.responseDays}/></label>
      {MILESTONE_FIELDS.map(([key, label]) => <label key={key}>{label}<input name={key} type="date" defaultValue={e.milestones[key] || ""}/></label>)}
      <fieldset className="grid gap-1"><legend>Controls in scope</legend>
        {controls.map(c => <label key={c.id} className="flex items-center gap-2">
          <input type="checkbox" name="controls" value={c.id} defaultChecked={c.id === primary || e.controls.includes(c.id)} disabled={c.id === primary}/>
          {c.title}{c.id === primary && " (primary control)"}
        </label>)}
      </fieldset>
      <button type="submit" disabled={busy}>Save engagement plan</button>
      <Notice error={error} notice={notice}/>
    </form>
  </details>;
}

function NewRequest({ board, onSaved }: { board: Board; onSaved: () => void }) {
  const { error, notice, busy, run } = useAction(onSaved);
  if (!board.audit.auditor) return <p>Enter the auditor email on this audit before adding requests.</p>;
  return <details><summary>Add a request</summary>
    <form className="grid gap-2" onSubmit={event => {
      event.preventDefault();
      const target = event.currentTarget;
      const form = new FormData(target);
      void run(() => engagementRequest(encodeURIComponent(board.audit.id) + "/requests", {
        title: String(form.get("title") || ""), request: String(form.get("request") || ""), control: String(form.get("control") || ""),
        due: String(form.get("due") || ""), assignee: String(form.get("assignee") || ""),
      }).then(() => target.reset()), "Request added.");
    }}>
      <label>Title<input name="title" required maxLength={300}/></label>
      <label>What the auditor needs<textarea name="request" required maxLength={4000}/></label>
      <label>Control<select name="control" defaultValue={board.engagement.scope.find(s => s.primary)?.id}>
        {board.engagement.scope.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
      </select></label>
      <label>Owner<input name="assignee" maxLength={200} placeholder="Control owner"/></label>
      <label>Due date<input name="due" type="date"/></label>
      <p className="text-sm text-muted-foreground">Leave the due date blank to use the {board.engagement.responseDays} day response window.</p>
      <button type="submit" disabled={busy}>Add request</button>
      <Notice error={error} notice={notice}/>
    </form>
  </details>;
}

function ClosurePanel({ board, admin, onSaved }: { board: Board; admin: boolean; onSaved: () => void }) {
  const { error, notice, blockers, busy, run } = useAction(onSaved);
  const { closure, audit, closable } = board;
  if (closure) return <section aria-label="Verified closure" className="grid gap-1">
    <h5 className="font-semibold">Verified closure</h5>
    <StatusChip label="Closed and verified" tone="success"/>
    <p>Closed by {closure.verifiedBy} on {formatDateTime(closure.verifiedAt)}. {closure.accepted} accepted, {closure.withdrawn} withdrawn, {closure.verifiedFiles} sealed {closure.verifiedFiles === 1 ? "file" : "files"} matched {closure.verifiedFiles === 1 ? "its" : "their"} recorded SHA-256.</p>
    <p className="whitespace-pre-wrap">{closure.statement}</p>
    <p>Closure record SHA-256 <code title={closure.sha256}>{short(closure.sha256)}</code>. The audit pack manifest carries the full record.</p>
  </section>;
  if (audit.closedAt) return <section aria-label="Closure"><h5 className="font-semibold">Closure</h5>
    <p>Closed {audit.closedBy ? "by " + audit.closedBy + " " : ""}on {formatDateTime(audit.closedAt)} without a verification record.</p></section>;
  const shown = blockers.length ? blockers : closable.blockers;
  return <section aria-label="Closure" className="grid gap-2">
    <h5 className="font-semibold">Closure</h5>
    {shown.length ? <><p>Close the engagement once every request is accepted or withdrawn.</p>
      <ul className="list-disc pl-5">{shown.map((b, i) => <li key={b.code + i}>{b.request ? <a href={"#request-" + b.request}>{b.message}</a> : b.message}</li>)}</ul></>
      : <p>Every request is accepted or withdrawn. Closing checks each accepted file against its recorded SHA-256 and locks the evidence.</p>}
    {admin && <form className="grid gap-2" onSubmit={event => {
      event.preventDefault();
      const statement = String(new FormData(event.currentTarget).get("statement") || "");
      void run(() => engagementRequest(encodeURIComponent(audit.id) + "/verified-close", { statement }), "Audit closed and verified.")
        .then(ok => { if (ok) location.reload(); });
    }}>
      <label>Closing statement<textarea name="statement" required maxLength={2000}/></label>
      <button type="submit" disabled={busy || !closable.ready}>Close with verification</button>
    </form>}
    <Notice error={error} notice={notice}/>
  </section>;
}

export function EngagementPanel({ auditId, admin, controls }: { auditId: string; admin: boolean; controls: Control[] }) {
  const [board, setBoard] = useState<Board | null>();
  const [version, setVersion] = useState(0);
  const [owner, setOwner] = useState("");
  const [focus, setFocus] = useState<Focus>("");
  const reload = useCallback(() => setVersion(v => v + 1), []);
  useEffect(() => {
    window.addEventListener(CHANGED, reload);
    return () => window.removeEventListener(CHANGED, reload);
  }, [reload]);
  useEffect(() => {
    let active = true;
    engagementRequest<Board>(encodeURIComponent(auditId) + "/board")
      .then(b => { if (active) setBoard(b); }, () => { if (active) setBoard(null); });
    return () => { active = false; };
  }, [auditId, version]);
  if (board === undefined) return <p role="status">Loading engagement...</p>;
  if (board === null) return <p role="alert">Engagement unavailable. <button type="button" className="drill-quiet" onClick={reload}>Retry</button></p>;
  const { counts } = board;
  const writable = admin && !board.audit.closedAt;
  const boardId = "board-" + board.audit.id;
  const pick = (next: Exclude<Focus, "">) => { setFocus(focus === next ? "" : next); reveal("#" + CSS.escape(boardId)); };
  const chip = (key: Exclude<Focus, "">, label: string, count: number, tone: "danger" | "warning" | "info" | "success") =>
    <FilterChip key={key} label={label} pressed={focus === key} disabled={!count && focus !== key} controls={boardId}
      tone={count ? tone : "neutral"} onToggle={() => pick(key)}
      name={focus === key ? "Show every request. Showing " + FOCUS_LABEL[key] : "Show " + count + " " + FOCUS_LABEL[key] + " on the board"}/>;
  return <Surface variant="outline" className="grid gap-4" aria-label="Audit engagement">
    <header className="grid gap-2">
      <h4 className="font-semibold">Engagement</h4>
      {(board.engagement.lead || board.engagement.objectives) && <p>{board.engagement.lead && <>Lead: {board.engagement.lead}. </>}{board.engagement.objectives}</p>}
      <p>Scope: {board.engagement.scope.map(s => s.title + (s.owner ? " (" + s.owner + ")" : "")).join(", ") || "No control selected"}</p>
      <div className="grid gap-1">
        <span>{counts.accepted} of {counts.total - counts.withdrawn} requests accepted ({board.progress}%)</span>
        <progress className="block w-full accent-primary" aria-label="Requests accepted" value={counts.accepted} max={Math.max(1, counts.total - counts.withdrawn)}/>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter the request board">
        {chip("overdue", counts.overdue + " Overdue", counts.overdue, "danger")}
        {chip("dueSoon", counts.dueSoon + " Due soon", counts.dueSoon, "warning")}
        {chip("review", counts.review + " awaiting review", counts.review, "info")}
        {chip("revision", counts.revision + " returned", counts.revision, "warning")}
        {chip("accepted", counts.accepted + " accepted", counts.accepted, "success")}
      </div>
    </header>
    <MilestoneStrip board={board}/>
    <Bottlenecks board={board} owner={owner} setOwner={setOwner}/>
    <RequestBoard board={board} admin={writable} controls={controls} onSaved={reload} owner={owner} setOwner={setOwner} focus={focus} setFocus={setFocus}/>
    {writable && <NewRequest board={board} onSaved={reload}/>}
    {writable && <PlanForm board={board} controls={controls} onSaved={reload}/>}
    <ClosurePanel board={board} admin={writable} onSaved={reload}/>
  </Surface>;
}
