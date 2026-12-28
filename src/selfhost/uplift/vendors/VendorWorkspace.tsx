/**
 * Vendor workspace in the record drawer: exposure, contract and renewals,
 * decisions, findings with escalation into the Risk Register, and the
 * assessment history. The server decides access; this panel only hides the
 * forms a role cannot use.
 */
import { useCallback, useEffect, useState } from "react";
import { formatDateTime } from "@/lib/format";
import { MetricDetails } from "./MetricDetails";
import { StatusChip } from "../../components/StatusChip";
import { levels } from "../../../../selfhost/model.mjs";
import {
  DATA_SENSITIVITY, DECISIONS, FINDING_SOURCES, FINDING_STATUSES, LIMITS, RENEWAL_OUTCOMES, REPLACEABILITY, SEVERITIES, SYSTEM_ACCESS,
} from "../../../../selfhost/uplift/vendors/exposure.mjs";
import {
  VendorError, contractSummary, deadlineLabel, riskHref, vendorRequest, type Finding, type Workspace,
} from "./client";

// Other actions on this page announce record changes. The workspace and list reload on each.
const CHANGED = "cisokit:records-changed";
const announce = () => window.dispatchEvent(new Event(CHANGED));
const field = (form: FormData, key: string) => String(form.get(key) ?? "");

function useAction(reload: () => Promise<void>) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fix, setFix] = useState<{ href: string; label: string }>();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return false;
    setBusy(true); setError(""); setNotice(""); setFix(undefined);
    try {
      await work();
      setNotice(done);
      await reload();
      announce();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
      if (e instanceof VendorError) setFix(e.fix);
      return false;
    } finally { setBusy(false); }
  };
  const message = <>{error && <p role="alert">{error}{fix && <> <a href={fix.href}>{fix.label}</a></>}</p>}{notice && <p role="status">{notice}</p>}</>;
  return { busy, run, message };
}

const Options = ({ list, blank }: { list: readonly string[]; blank?: string }) =>
  <>{blank !== undefined && <option value="">{blank}</option>}{list.map(v => <option key={v}>{v}</option>)}</>;

function ExposureSection({ ws, writable, post }: { ws: Workspace; writable: boolean; post: Post }) {
  const p = ws.exposure.profile;
  const { busy, run, message } = useAction(post.reload);
  return <section aria-label="Exposure" className="grid gap-2">
    <h5 className="font-semibold">Exposure</h5>
    <details open className="admin-panel"><summary>
      <StatusChip inline label={ws.exposure.level === "Not assessed" ? "Not assessed" : ws.exposure.level + " exposure"}/>
      {ws.exposure.points !== null && <span className="text-sm text-muted-foreground">{ws.exposure.points} points from recorded factors</span>}
    </summary>
    {ws.exposure.missing.length > 0 && <p className="text-sm">Record {ws.exposure.missing.join(" and ")} to place this vendor on the exposure matrix.</p>}
    {ws.exposure.drivers.length > 0 && <ul className="list-disc pl-5 text-sm">{ws.exposure.drivers.map(d => <li key={d.label}>{d.label} (+{d.points})</li>)}</ul>}
    <p className="text-xs text-muted-foreground">Illustrative sum of the factors below and the worst open finding. Adjust the tier to reflect business criticality.</p></details>
    {writable ? <form key={ws.revision ?? "new"} className="grid gap-2 sm:grid-cols-2" aria-label="Exposure profile" onSubmit={e => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void run(() => post("exposure", { profile: {
        dataSensitivity: field(f, "dataSensitivity"), systemAccess: field(f, "systemAccess"), replaceability: field(f, "replaceability"),
        fourthParties: f.get("fourthParties") === "on", services: field(f, "services"), dataLocation: field(f, "dataLocation"),
      } }), "Exposure saved.");
    }}>
      <label>Data sensitivity<select name="dataSensitivity" defaultValue={p?.dataSensitivity || ""}><Options list={DATA_SENSITIVITY} blank="Not recorded"/></select></label>
      <label>System access<select name="systemAccess" defaultValue={p?.systemAccess || ""}><Options list={SYSTEM_ACCESS} blank="Not recorded"/></select></label>
      <label>Replacement effort<select name="replaceability" defaultValue={p?.replaceability || ""}><Options list={REPLACEABILITY} blank="Not recorded"/></select></label>
      <label>Data location<input name="dataLocation" defaultValue={p?.dataLocation || ""} maxLength={LIMITS.short}/></label>
      <label className="sm:col-span-2">Services provided<textarea name="services" defaultValue={p?.services || ""} maxLength={LIMITS.text}/></label>
      <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" name="fourthParties" defaultChecked={!!p?.fourthParties}/> Relies on its own subprocessors</label>
      <button type="submit" disabled={busy} className="sm:col-span-2">Save exposure</button>
    </form> : p && <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      <dt>Data sensitivity</dt><dd>{p.dataSensitivity || "Not recorded"}</dd>
      <dt>System access</dt><dd>{p.systemAccess || "Not recorded"}</dd>
      <dt>Replacement effort</dt><dd>{p.replaceability || "Not recorded"}</dd>
      <dt>Data location</dt><dd>{p.dataLocation || "Not recorded"}</dd>
      {p.services && <><dt>Services</dt><dd className="whitespace-pre-wrap">{p.services}</dd></>}
    </dl>}
    {message}
  </section>;
}

function ContractSection({ ws, writable, post }: { ws: Workspace; writable: boolean; post: Post }) {
  const d = ws.contract.details;
  const save = useAction(post.reload);
  const renew = useAction(post.reload);
  const [outcome, setOutcome] = useState("Renewed");
  return <section aria-label="Contract and renewal" className="grid gap-2">
    <h5 className="font-semibold">Contract and renewal</h5>
    <details open className="admin-panel"><summary><StatusChip inline label={ws.contract.status}/>{ws.contract.pending && <StatusChip inline label={"Plan: " + ws.contract.pending}/>}</summary>
    <p className="text-sm">{contractSummary(ws.contract)}</p>
    {ws.contract.daysToNotice !== null && ws.contract.daysToNotice >= 0 && <p className="text-sm"><strong>Notice deadline {deadlineLabel(ws.contract.daysToNotice).toLowerCase()}.</strong></p>}</details>
    {writable ? <form key={ws.revision ?? "new"} className="grid gap-2 sm:grid-cols-2" aria-label="Contract details" onSubmit={e => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void save.run(() => post("contract", { contract: {
        start: field(f, "start"), end: field(f, "end"), autoRenews: f.get("autoRenews") === "on", noticeDays: field(f, "noticeDays"),
        annualValue: field(f, "annualValue"), owner: field(f, "owner"), reference: field(f, "reference"), terms: field(f, "terms"), exitPlan: field(f, "exitPlan"),
      } }), "Contract saved.");
    }}>
      <label>Start<input type="date" name="start" defaultValue={d?.start || ""}/></label>
      <label>End<input type="date" name="end" defaultValue={d?.end || ""}/></label>
      <label>Notice period in days<input type="number" min={0} max={LIMITS.noticeDays} step={1} name="noticeDays" defaultValue={d?.noticeDays ?? ""}/></label>
      <label>Annual value<input type="number" min={0} step="any" name="annualValue" defaultValue={d?.annualValue ?? ""}/></label>
      <label>Contract owner<input name="owner" defaultValue={d?.owner || ""} maxLength={LIMITS.short}/></label>
      <label>Contract reference<input name="reference" defaultValue={d?.reference || ""} maxLength={LIMITS.short}/></label>
      <label className="sm:col-span-2">Service levels and security terms<textarea name="terms" defaultValue={d?.terms || ""} maxLength={LIMITS.text}/></label>
      <label className="sm:col-span-2">Exit plan<textarea name="exitPlan" defaultValue={d?.exitPlan || ""} maxLength={LIMITS.text}/></label>
      <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" name="autoRenews" defaultChecked={!!d?.autoRenews}/> Renews automatically</label>
      <button type="submit" disabled={save.busy} className="sm:col-span-2">Save contract</button>
      {save.message}
    </form> : d && <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      {d.owner && <><dt>Owner</dt><dd>{d.owner}</dd></>}
      {d.reference && <><dt>Reference</dt><dd>{d.reference}</dd></>}
      {d.annualValue !== null && <><dt>Annual value</dt><dd>{d.annualValue.toLocaleString()}</dd></>}
      {d.terms && <><dt>Terms</dt><dd className="whitespace-pre-wrap">{d.terms}</dd></>}
      {d.exitPlan && <><dt>Exit plan</dt><dd className="whitespace-pre-wrap">{d.exitPlan}</dd></>}
    </dl>}
    {writable && d?.end && <form key={ws.revision ?? "new"} className="grid gap-2" aria-label="Record renewal" onSubmit={e => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void renew.run(() => post("renewal", { outcome, newEnd: outcome === "Renewed" ? field(f, "newEnd") : "", note: field(f, "note") }), "Renewal recorded.");
    }}>
      <h6 className="font-semibold">Record a renewal decision</h6>
      <label>Outcome<select value={outcome} onChange={e => setOutcome(e.target.value)}><Options list={RENEWAL_OUTCOMES}/></select></label>
      {outcome === "Renewed" && <label>New end date<input type="date" name="newEnd" required min={d.end}/></label>}
      <label>Note{outcome !== "Renewed" && " (required)"}<textarea name="note" maxLength={LIMITS.text} required={outcome !== "Renewed"}/></label>
      <button type="submit" disabled={renew.busy}>Record renewal</button>
      {renew.message}
    </form>}
    {ws.renewals.length > 0 && <ol className="grid gap-1 text-sm" aria-label="Renewal history">{ws.renewals.map(r => <li key={r.id}>
      <strong>{r.outcome}</strong>{r.newEnd ? ": " + r.previousEnd + " to " + r.newEnd : ""} · {r.by} · {formatDateTime(r.at)}{r.note && <span className="block whitespace-pre-wrap text-muted-foreground">{r.note}</span>}
    </li>)}</ol>}
  </section>;
}

function DecisionSection({ ws, writable, post }: { ws: Workspace; writable: boolean; post: Post }) {
  const { busy, run, message } = useAction(post.reload);
  const [decision, setDecision] = useState(DECISIONS[0]);
  const serious = ws.findings.filter(f => f.open && ["High", "Critical"].includes(f.severity)).length;
  return <section aria-label="Decisions" className="grid gap-2">
    <h5 className="font-semibold">Decisions</h5>
    <MetricDetails title="Decision history" trigger={<>Current decision: <strong>{ws.vendor.decision || "Pending"}</strong>{ws.vendor.reviewDate && <> · next review {ws.vendor.reviewDate}</>}</>}>
      {ws.decisions.length ? <ol>{ws.decisions.map(d => <li key={d.id}>{d.decision} · {formatDateTime(d.at)} · {d.by}<p>{d.rationale}</p>{d.conditions}</li>)}</ol> : <p>No decisions recorded yet.</p>}
    </MetricDetails>
    {writable && <form key={ws.revision ?? "new"} className="grid gap-2" aria-label="Record decision" onSubmit={e => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void run(() => post("decision", { decision, rationale: field(f, "rationale"), conditions: field(f, "conditions"), nextReview: field(f, "nextReview") }), "Decision recorded.");
    }}>
      {serious > 0 && <details className="admin-panel"><summary>{serious} high or critical {serious === 1 ? "finding is" : "findings are"} open. Approval needs written conditions.</summary><ul>{ws.findings.filter(f => f.open && ["High", "Critical"].includes(f.severity)).map(f => <li key={f.id}>{f.title} · {f.severity} · {f.status}</li>)}</ul></details>}
      <label>Decision<select value={decision} onChange={e => setDecision(e.target.value)}><Options list={DECISIONS}/></select></label>
      <label>Rationale<textarea name="rationale" required maxLength={LIMITS.text}/></label>
      {decision === "Approved with conditions" && <label>Conditions<textarea name="conditions" required maxLength={LIMITS.text}/></label>}
      <label>Next review<input type="date" name="nextReview"/></label>
      <button type="submit" disabled={busy}>Record decision</button>
      {message}
    </form>}
    {ws.decisions.length ? <ol className="grid gap-1 text-sm" aria-label="Decision log">{ws.decisions.map(d => <li key={d.id}>
      <details open><summary><StatusChip inline label={d.decision}/> {d.by} · {formatDateTime(d.at)}{d.round ? " · after round " + d.round : ""}</summary>
      <span className="block whitespace-pre-wrap">{d.rationale}</span>
      {d.conditions && <span className="block whitespace-pre-wrap text-muted-foreground">Conditions: {d.conditions}</span>}</details>
    </li>)}</ol> : <p className="text-sm text-muted-foreground">No decisions recorded yet.</p>}
  </section>;
}

function FindingItem({ finding, ws, writable, post }: { finding: Finding; ws: Workspace; writable: boolean; post: Post }) {
  const update = useAction(post.reload);
  const escalate = useAction(post.reload);
  return <li className="rounded border bg-card p-2 text-sm" id={"finding-" + finding.id}>
    <details>
      <summary className="cursor-pointer">
        <span className="font-medium">{finding.title}</span>{" "}
        <span className="inline-flex flex-wrap gap-1 align-middle">
          <StatusChip inline label={finding.severity}/><StatusChip inline label={finding.status}/>
          {finding.overdue && <StatusChip inline label="Overdue"/>}
          {finding.risk && !finding.risk.missing && <StatusChip inline label={finding.risk.closed ? "Risk closed" : "In Risk Register"} tone="info"/>}
        </span>
      </summary>
      <div className="mt-2 grid gap-2">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt>Source</dt><dd>{finding.source}</dd>
          <dt>Due</dt><dd>{finding.due || "Not set"}</dd>
          <dt>Raised</dt><dd>{finding.createdBy} · {formatDateTime(finding.createdAt)}</dd>
          {finding.risk && <><dt>Risk</dt><dd>{finding.risk.missing ? "The linked risk was deleted." : <a href={riskHref(finding.risk.id)}>{finding.risk.title}</a>}</dd></>}
        </dl>
        {finding.detail && <p className="whitespace-pre-wrap">{finding.detail}</p>}
        {finding.updates.length > 0 && <ol className="grid gap-1" aria-label="Finding history">{finding.updates.map((u, i) => <li key={i} className="text-muted-foreground">
          {u.from} to {u.to} · {u.by} · {formatDateTime(u.at)}{u.note && <span className="block whitespace-pre-wrap">{u.note}</span>}
        </li>)}</ol>}
        {writable && <form key={ws.revision ?? "new"} className="grid gap-2" aria-label={"Update " + finding.title} onSubmit={e => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void update.run(() => post("findings/" + encodeURIComponent(finding.id), { status: field(f, "status"), note: field(f, "note"), due: field(f, "due") }), "Finding updated.");
        }}>
          <label>Status<select name="status" defaultValue={finding.status}><Options list={FINDING_STATUSES}/></select></label>
          <label>Due date<input type="date" name="due" defaultValue={finding.due}/></label>
          <label>Note<textarea name="note" maxLength={LIMITS.text}/></label>
          <button type="submit" disabled={update.busy}>Update finding</button>
          {update.message}
        </form>}
        {writable && finding.open && (!finding.risk || finding.risk.missing) && <form key={ws.revision ?? "new"} className="grid gap-2" aria-label={"Escalate " + finding.title} onSubmit={e => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void escalate.run(() => post("findings/" + encodeURIComponent(finding.id) + "/escalate",
            { likelihood: field(f, "likelihood"), impact: field(f, "impact"), owner: field(f, "owner") }), "Risk created in the Risk Register.");
        }}>
          <h6 className="font-semibold">Escalate to the Risk Register</h6>
          <p className="text-muted-foreground">Leave likelihood and impact blank to start from the finding severity and the vendor tier or exposure. You can refine the scores in the register.</p>
          <label>Likelihood<select name="likelihood" defaultValue=""><Options list={levels} blank="From severity"/></select></label>
          <label>Impact<select name="impact" defaultValue=""><Options list={levels} blank="From tier and exposure"/></select></label>
          <label>Risk owner<input name="owner" maxLength={LIMITS.short} placeholder={ws.vendor.owner || "Vendor owner"}/></label>
          <button type="submit" disabled={escalate.busy}>Create risk</button>
          {escalate.message}
        </form>}
      </div>
    </details>
  </li>;
}

function FindingsSection({ ws, writable, post }: { ws: Workspace; writable: boolean; post: Post }) {
  const { busy, run, message } = useAction(post.reload);
  const open = ws.findings.filter(f => f.open).length;
  return <section aria-label="Findings" className="grid gap-2">
    <details open><summary><h5 className="inline font-semibold">Findings ({open} open)</h5></summary>
    {ws.findings.length ? <ul className="grid gap-2">{ws.findings.map(f => <FindingItem key={f.id} finding={f} ws={ws} writable={writable} post={post}/>)}</ul>
      : <p className="text-sm text-muted-foreground">No findings recorded.</p>}</details>
    {writable && <form key={ws.revision ?? "new"} className="grid gap-2 sm:grid-cols-2" aria-label="Add finding" onSubmit={e => {
      e.preventDefault();
      const form = e.currentTarget, f = new FormData(form);
      void run(() => post("findings", { title: field(f, "title"), severity: field(f, "severity"), source: field(f, "source"), detail: field(f, "detail"), due: field(f, "due") }),
        "Finding added.").then(ok => { if (ok) form.reset(); });
    }}>
      <h6 className="font-semibold sm:col-span-2">Add a finding</h6>
      <label className="sm:col-span-2">Title<input name="title" required maxLength={LIMITS.title}/></label>
      <label>Severity<select name="severity" defaultValue="Medium"><Options list={SEVERITIES}/></select></label>
      <label>Source<select name="source" defaultValue="Questionnaire"><Options list={FINDING_SOURCES}/></select></label>
      <label>Due date<input type="date" name="due"/></label>
      <label className="sm:col-span-2">Detail<textarea name="detail" maxLength={LIMITS.text}/></label>
      <button type="submit" disabled={busy} className="sm:col-span-2">Add finding</button>
      {message}
    </form>}
    {ws.risks.length > 0 && <div className="grid gap-1 text-sm">
      <h6 className="font-semibold">Linked risks</h6>
      <ul className="grid gap-1">{ws.risks.map(r => <li key={r.id}><a href={riskHref(r.id)}>{r.title}</a> · {r.likelihood} likelihood, {r.impact} impact{r.closed ? " · closed" : ""}</li>)}</ul>
    </div>}
  </section>;
}

function HistorySection({ ws }: { ws: Workspace }) {
  return <section aria-label="Assessment history" className="grid gap-2">
    <h5 className="font-semibold">Assessment history</h5>
    {ws.assessments.length ? <div className="overflow-x-auto" role="region" aria-label="Questionnaire rounds" tabIndex={0}>
      <table className="text-sm">
        <thead><tr><th scope="col">Round</th><th scope="col">Opened</th><th scope="col">Answered</th><th scope="col">Accepted</th><th scope="col">Follow up</th><th scope="col">Evidence</th><th scope="col">Decision</th></tr></thead>
        <tbody>{ws.assessments.map(a => <tr key={a.number}>
          <th scope="row"><MetricDetails title={"Round " + a.number} trigger={a.number}>
            <p>{a.answered} of {a.questions} answered · {a.accepted} accepted · {a.followUp} follow up · {a.withEvidence} with evidence</p>
            <p>Reviewers: {a.reviewers.join(", ") || "None recorded"}</p>
            {a.decisions.map((d, i) => <p key={i}>{d.decision} · {d.by} · {formatDateTime(d.at)}</p>)}
          </MetricDetails></th><td>{a.opened ? formatDateTime(a.opened) : "Unknown"}</td>
          <td>{a.answered} of {a.questions}</td><td>{a.accepted}</td><td>{a.followUp}</td><td>{a.withEvidence}</td>
          <td>{a.decisions.length ? a.decisions.map(d => d.decision).join(", ") : "None"}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="text-sm text-muted-foreground">No questionnaire rounds yet.</p>}
    {ws.timeline.length > 0 && <details>
      <summary className="cursor-pointer text-sm">Activity ({ws.timeline.length})</summary>
      <ol className="mt-1 grid gap-1 text-sm">{ws.timeline.map((t, i) => <li key={i}>{formatDateTime(t.when)} · {t.actor} · {t.action}{t.detail ? ": " + t.detail : ""}</li>)}</ol>
    </details>}
  </section>;
}

type Post = ((path: string, body: Record<string, unknown>) => Promise<unknown>) & { reload: () => Promise<void> };

export function VendorWorkspace({ id, writable }: { id: string; writable: boolean }) {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setWs(await vendorRequest<Workspace>(encodeURIComponent(id) + "/workspace")); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load vendor details."); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener(CHANGED, refresh);
    return () => window.removeEventListener(CHANGED, refresh);
  }, [load]);
  if (error) return <p role="alert">{error}</p>;
  if (!ws) return <p role="status">Loading vendor details.</p>;
  const post = Object.assign((path: string, body: Record<string, unknown>) =>
    vendorRequest(encodeURIComponent(id) + "/" + path, { ...body, revision: ws.revision }), { reload: load }) as Post;
  return <div className="grid gap-4" data-vendor-workspace={id}>
    {ws.deadlines.length > 0 && <ul className="flex flex-wrap gap-2 text-sm" aria-label="Upcoming deadlines">{ws.deadlines.map(d =>
      <li key={d.kind + d.date + d.detail} className="rounded border px-2 py-1" data-overdue={d.overdue || undefined}>
        <details><summary><strong>{d.kind}</strong> {d.date} · {deadlineLabel(d.daysLeft)}</summary>
          <p>{d.detail || (d.kind === "Vendor review" ? "Check the next review date under Decisions." : contractSummary(ws.contract))}</p>
        </details>
      </li>)}</ul>}
    <ExposureSection ws={ws} writable={writable} post={post}/>
    <ContractSection ws={ws} writable={writable} post={post}/>
    <FindingsSection ws={ws} writable={writable} post={post}/>
    <DecisionSection ws={ws} writable={writable} post={post}/>
    <HistorySection ws={ws}/>
  </div>;
}
