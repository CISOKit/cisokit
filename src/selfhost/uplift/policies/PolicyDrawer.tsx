/**
 * One policy from draft to renewal: owner and approver, classification,
 * Markdown authoring with preview, independent approval, immutable versions
 * and acknowledgement campaigns. Every button calls a server route and the
 * view only changes after the server confirms.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Drawer } from "@/components/ui/drawer";
import { badgeVariants } from "@/components/ui/badge";
import { RowButton } from "@/components/ui/empty-state";
import { formatDay } from "@/lib/format";
import { csvDocument, downloadCsv } from "@/lib/csv-cell";
import { choices } from "../../../../selfhost/model.mjs";
import { suggestPolicyType } from "../../../../selfhost/libraries.mjs";
import { DISCLAIMER } from "../../components/HostingPrompt";
import { lineDiff } from "../../diff";
import { Markdown } from "./PolicyMarkdown";
import { outline } from "./markdown-model";
import {
  nextActions, policyApi, PolicyProblem, shortDigest, stageBadge,
  type PolicySummary, type PublishedVersion, type Workspace,
} from "./client";

type Tab = "overview" | "edit" | "versions" | "acknowledgements";
const day = (value?: string) => (value ? formatDay(value) : "Not set");
const TEXT_LIMIT = 16000;

function Problem({ error }: { error: unknown }) {
  if (!error) return null;
  const problem = error instanceof PolicyProblem ? error : null;
  return <p role="alert" className="!m-0 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
    {problem?.message || "The request failed. Try again."}
    {problem?.fix && <> <a href={problem.fix.href}>{problem.fix.label}</a></>}
  </p>;
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="grid gap-1 text-sm font-medium">
    {label}
    {children}
    {hint && <span className="text-xs font-normal text-muted-foreground">{hint}</span>}
  </label>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid gap-0.5">
    <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
    <dd className="!m-0 text-sm font-medium">{children}</dd>
  </div>;
}

/** Owner and approver at a glance, so the review chain is visible before any action. */
function Accountability({ policy, count }: { policy: PolicySummary; count: number }) {
  return <dl className="!m-0 grid gap-3 rounded-lg border border-border bg-surface p-3 sm:grid-cols-3" data-policy-accountability="">
    <Fact label="Owner">{policy.Owner || <span className="text-muted-foreground">Not assigned</span>}</Fact>
    <Fact label="Named approver">{policy.Approver || <span className="text-muted-foreground">Any administrator</span>}</Fact>
    <Fact label="Approvals required"><details className="compliance-list">
      <summary>{count} {count === 1 ? "approval" : "approvals"}, never the author</summary>
      {policy.approvals?.length ? policy.approvals.map(a => <p key={a.actor}>{a.actor} on {day(a.at)}</p>) : "No approvals recorded for this version."}
    </details></Fact>
  </dl>;
}

type Draft = Record<"title" | "Owner" | "Approver" | "Classification" | "Policy type" | "Review frequency" | "Review date" | "Policy text" | "changeNote", string>;
const draftOf = (p?: PolicySummary | null): Draft => ({
  title: p?.title || "", Owner: p?.Owner || "", Approver: p?.Approver || "", Classification: p?.Classification || "",
  "Policy type": p?.["Policy type"] || "", "Review frequency": p?.["Review frequency"] || "", "Review date": p?.["Review date"] || "",
  "Policy text": p?.["Policy text"] || "", changeNote: "",
});

function Editor({ policy, workspace, onSaved }: { policy: PolicySummary | null; workspace: Workspace; onSaved: (id: string, message: string) => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(policy));
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof Draft) => (event: { target: { value: string } }) => setDraft(d => ({ ...d, [key]: event.target.value }));
  const published = policy?.["Review state"] === "Approved";
  const contentChanged = !!policy && (draft.title !== (policy.title || "") || draft["Policy text"] !== (policy["Policy text"] || ""));
  const suggestion = !draft["Policy type"] ? suggestPolicyType(draft.title) : "";
  const sections = useMemo(() => outline(draft["Policy text"]), [draft["Policy text"]]);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = policy
        ? await policyApi<{ id: string; version: number }>("policies/" + policy.id + "/draft", { ...draft, revision: policy.revision ?? "" })
        : await policyApi<{ id: string; version: number }>("policies", draft);
      onSaved(result.id, !policy ? "Draft saved as version 1." : published && contentChanged
        ? "Version " + result.version + " started as a draft. The published version stays in force." : "Draft saved.");
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  };
  return <form className="grid gap-4" data-policy-editor="" onSubmit={event => { event.preventDefault(); void save(); }}>
    {published && <p className="!m-0 rounded-md border border-info/40 bg-info/5 px-3 py-2 text-sm" role="note">
      Version {policy?.version} is published. Changing the name or text starts version {(Number(policy?.version) || 1) + 1} as a draft.
      Version {policy?.version} and its acknowledgements stay in force until the new version is approved.
      Owner, classification and review details update without a new version.
    </p>}
    <Field label="Policy name"><input name="title" required maxLength={300} value={draft.title} onChange={set("title")} /></Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Owner" hint="The person or role accountable for this policy."><input name="Owner" maxLength={254} value={draft.Owner} onChange={set("Owner")} /></Field>
      <Field label="Named approver email" hint="Optional. When set, this administrator must be among the approvals.">
        <input name="Approver" type="email" maxLength={254} value={draft.Approver} onChange={set("Approver")} />
      </Field>
      <Field label="Classification">
        <select name="Classification" value={draft.Classification} onChange={set("Classification")}>
          <option value="">Not classified</option>
          {choices.Classification.map(c => <option key={c}>{c}</option>)}
        </select>
      </Field>
      <Field label="Policy type" hint={suggestion ? undefined : "Links the policy to the baseline requirements it supports."}>
        <select name="Policy type" value={draft["Policy type"]} onChange={set("Policy type")}>
          <option value="">Choose a type</option>
          {choices["Policy type"].map(c => <option key={c}>{c}</option>)}
        </select>
        {suggestion && <button type="button" className="!w-auto justify-self-start !border-0 !bg-transparent !p-0 text-xs font-normal text-primary underline"
          onClick={() => setDraft(d => ({ ...d, "Policy type": suggestion }))}>Use suggested type: {suggestion}</button>}
      </Field>
      <Field label="Review frequency" hint="Sets the next review date when a version is published or renewed.">
        <select name="Review frequency" value={draft["Review frequency"]} onChange={set("Review frequency")}>
          <option value="">No schedule</option>
          {choices["Review frequency"].map(c => <option key={c}>{c}</option>)}
        </select>
      </Field>
      <Field label="Next review date"><input name="Review date" type="date" value={draft["Review date"]} onChange={set("Review date")} /></Field>
    </div>
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium" id="policy-text-label">Policy text (Markdown)</span>
        <div role="tablist" aria-label="Editor view" className="flex gap-1">
          {(["write", "preview"] as const).map(m => <button key={m} type="button" role="tab" aria-selected={mode === m}
            className={"!w-auto !rounded-md !border !px-3 !py-1 !text-xs !font-semibold " + (mode === m ? "!border-primary !bg-primary !text-primary-foreground" : "!border-border !bg-card")}
            onClick={() => setMode(m)}>{m === "write" ? "Write" : "Preview"}</button>)}
        </div>
      </div>
      {mode === "write"
        ? <textarea name="Policy text" aria-labelledby="policy-text-label" rows={16} maxLength={TEXT_LIMIT} className="font-mono text-sm"
          value={draft["Policy text"]} onChange={set("Policy text")} />
        : <div className="min-h-48 rounded-md border border-border bg-card p-4" data-policy-preview=""><Markdown text={draft["Policy text"]} /></div>}
      <p className="!m-0 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
        <span>Use # for headings, - for lists, **bold** and [links](https://example.org). HTML is shown as plain text.</span>
        <span className="tabular-nums">{draft["Policy text"].length} of {TEXT_LIMIT} characters</span>
      </p>
      {sections.length > 0 && <p className="!m-0 text-xs text-muted-foreground">Sections: {sections.join(", ")}</p>}
    </div>
    {policy && <Field label="Change note" hint="Optional. Recorded with the version so reviewers see why it changed.">
      <input name="changeNote" maxLength={2000} value={draft.changeNote} onChange={set("changeNote")} />
    </Field>}
    <Problem error={error} />
    <div className="flex justify-end gap-2">
      <button type="submit" disabled={busy} className="!w-auto !rounded-md !border !border-primary !bg-primary !px-4 !py-2 !text-sm !font-semibold !text-primary-foreground">
        {busy ? "Saving..." : policy ? "Save draft" : "Create draft"}
      </button>
    </div>
    {workspace.approvalCount > 1 && <p className="!m-0 text-xs text-muted-foreground">This workspace requires {workspace.approvalCount} independent approvals.</p>}
  </form>;
}

/** A labelled note box with a confirm button, for approve, return and renew. */
function NoteAction({ label, prompt, required, dateLabel, onSubmit, primary }: {
  label: string; prompt: string; required?: boolean; dateLabel?: string; primary?: boolean;
  onSubmit: (note: string, date: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return <RowButton primary={primary} onClick={() => setOpen(true)}>{label}</RowButton>;
  return <form className="grid w-full gap-2 rounded-md border border-border p-3" onSubmit={async event => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try { await onSubmit(note.trim(), date); setOpen(false); setNote(""); }
    catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }}>
    <Field label={prompt}><textarea rows={3} maxLength={2000} required={required} value={note} onChange={e => setNote(e.target.value)} /></Field>
    {dateLabel && <Field label={dateLabel} hint="Leave empty to use the review frequency."><input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>}
    <Problem error={error} />
    <div className="flex justify-end gap-2">
      <RowButton onClick={() => setOpen(false)}>Cancel</RowButton>
      <button type="submit" disabled={busy || (required && !note.trim())}
        className="!w-auto !rounded-md !border !border-primary !bg-primary !px-3 !py-1.5 !text-xs !font-semibold !text-primary-foreground">{busy ? "Saving..." : label}</button>
    </div>
  </form>;
}

function Overview({ policy, workspace, role, act, onEdit, onRead }: {
  policy: PolicySummary; workspace: Workspace; role: string | null;
  act: (path: string, body: object) => Promise<void>; onEdit: () => void; onRead: () => void;
}) {
  const can = nextActions(policy, role, workspace.actor);
  const [error, setError] = useState<unknown>(null);
  const type = workspace.types.find(t => t.type === policy["Policy type"]);
  const revision = { revision: policy.revision ?? "" };
  const mine = workspace.acknowledgedByMe.find(a => a.policy === policy.id && a.version === policy.published?.version);
  const run = (path: string, body: object = {}) => act(path, { ...revision, ...body }).catch(setError);
  return <div className="grid gap-4">
    <Accountability policy={policy} count={workspace.approvalCount} />
    <dl className="!m-0 grid gap-3 sm:grid-cols-3">
      <Fact label="Working version">v{policy.version || 1}, {policy["Review state"] || "Draft"}</Fact>
      <Fact label="In force">{policy.published ? "v" + policy.published.version + " since " + day(policy.published.publishedAt) : "Not yet published"}</Fact>
      <Fact label="Next review">{day(policy["Review date"])}{policy["Review frequency"] ? " (" + policy["Review frequency"].toLowerCase() + ")" : ""}</Fact>
      <Fact label="Classification">{policy.Classification || "Not classified"}</Fact>
      <Fact label="Policy type">{policy["Policy type"] || "Not classified"}</Fact>
      <Fact label="Last renewal">{policy.lastReviewedAt ? day(policy.lastReviewedAt) + " by " + policy.lastReviewedBy : "None recorded"}</Fact>
    </dl>
    {type && type.requirements.length > 0 && <details className="compliance-list" data-policy-requirements=""><summary>
      Supports {type.requirements.length} baseline {type.requirements.length === 1 ? "requirement" : "requirements"}</summary>
      <ul>{type.requirements.map(r => <li key={r.title}>{r.title}</li>)}</ul>
    </details>}
    {!policy["Policy type"] && <p className="!m-0 rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
      Choose a policy type in Edit to link this policy to the requirements it supports.
    </p>}
    {policy.returnNote && policy["Review state"] === "Draft" && <p className="!m-0 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-sm" role="note">
      Returned by {policy.returnedBy}: {policy.returnNote}
    </p>}
    {(policy.approvals || []).length > 0 && <div className="grid gap-1 text-sm">
      <b>Approvals for v{policy.version}</b>
      {(policy.approvals || []).map(a => <span key={a.actor}>{a.actor} on {day(a.at)}{a.note ? ": " + a.note : ""}</span>)}
    </div>}
    <Problem error={error} />
    <div className="flex flex-wrap gap-2" data-policy-actions="">
      {can.edit && <RowButton onClick={onEdit}>{policy["Review state"] === "Approved" ? "Start a revision" : "Edit draft"}</RowButton>}
      {can.submit && <RowButton primary onClick={() => void run("policies/" + policy.id + "/submit")}>Send for review</RowButton>}
      {can.approve && !can.approveBlocked && <NoteAction primary label={"Approve v" + policy.version} prompt="Approval note (optional)"
        onSubmit={note => act("policies/" + policy.id + "/approve", { ...revision, note })} />}
      {can.approveBlocked && <span className="text-xs text-muted-foreground">{can.approveBlocked}</span>}
      {can.returnToDraft && <NoteAction label="Return to draft" prompt="What needs to change?" required
        onSubmit={note => act("policies/" + policy.id + "/return", { ...revision, note })} />}
      {can.renew && <NoteAction label="Record renewal" prompt="What did this review confirm?" required dateLabel="Next review date"
        onSubmit={(note, date) => act("policies/" + policy.id + "/renew", { ...revision, note, ...(date && { nextReview: date }) })} />}
      {policy.published && !mine && role !== "auditor" && role !== "guest" &&
        <RowButton onClick={onRead}>Read and acknowledge v{policy.published.version}</RowButton>}
      {mine && <span className="text-sm text-muted-foreground">You acknowledged v{policy.published?.version} on {day(mine.at)}.</span>}
    </div>
    {role === "editor" && policy["Review state"] === "In review" && <p className="!m-0 text-xs text-muted-foreground">An administrator other than the author approves each version.</p>}
    {(policy.renewals || []).length > 0 && <details>
      <summary>Renewal history ({policy.renewals?.length})</summary>
      <ul className="!m-0 grid gap-1 pl-5 text-sm">
        {[...(policy.renewals || [])].reverse().map(r => <li key={r.at}>{day(r.at)} by {r.by}, v{r.version}. Next review {day(r.next)}. {r.note}</li>)}
      </ul>
    </details>}
  </div>;
}

function Changes({ before, after }: { before: string; after: string }) {
  const diff = lineDiff(before || "", after || "");
  if (!diff) return <p className="text-sm">Too long to compare here. Open the full text instead.</p>;
  if (!diff.some(d => d.op !== "same")) return <p className="text-sm text-muted-foreground">The text is unchanged.</p>;
  return <div className="grid gap-0.5 rounded-md border border-border p-2 font-mono text-xs" data-policy-diff="">
    {diff.filter(d => d.op !== "same").map((d, i) => <div key={i}>{d.op === "added" ? <>Added: <ins>{d.text}</ins></> : <>Removed: <del>{d.text}</del></>}</div>)}
  </div>;
}

function Versions({ policy, refresh }: { policy: PolicySummary; refresh: number }) {
  const [expanded, expand] = useState<number>();
  const [versions, setVersions] = useState<PublishedVersion[]>();
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    setVersions(undefined);
    policyApi<PublishedVersion[]>("policies/" + policy.id + "/versions")
      .then(rows => { if (live) setVersions(rows); }).catch(cause => { if (live) setError(cause); });
    return () => { live = false; };
  }, [policy.id, refresh]);
  if (error) return <Problem error={error} />;
  if (!versions) return <p role="status">Loading published versions...</p>;
  const inForce = versions.find(v => v.inForce);
  return <div className="grid gap-4">
    {policy.published && policy["Review state"] !== "Approved" && inForce && <section className="grid gap-2">
      <h3 className="!m-0 text-sm font-semibold">Draft v{policy.version} compared with published v{inForce.version}</h3>
      <Changes before={inForce["Policy text"]} after={policy["Policy text"] || ""} />
    </section>}
    {!versions.length && <p>No published versions yet. A version is published when its approvals are complete.</p>}
    {versions.map((v, i) => {
      const prior = versions[i + 1];
      return <section key={v.version} className="grid gap-2 rounded-lg border border-border p-3" data-policy-version={v.version}>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="!m-0 text-sm font-semibold">Version {v.version}</h3>
          {(v.inForce || v.virtual) && <button type="button" className="compliance-action" aria-expanded={expanded === v.version}
            onClick={() => expand(expanded === v.version ? undefined : v.version)}>
            {v.inForce && <span className={badgeVariants({variant:"success"})}>In force</span>}
            {v.virtual && <span className={badgeVariants({variant:"muted"})}>Recorded on next change</span>}
          </button>}
          <span className="text-xs text-muted-foreground">Published {day(v.publishedAt)}{v.publishedBy ? " by " + v.publishedBy : ""}</span>
        </div>
        <p className="!m-0 text-xs text-muted-foreground">
          Written by {v.editedBy || "unknown"}. {v.approvals.length ? "Approved by " + v.approvals.map(a => a.actor).join(" and ") + "." : ""}
          {" "}{v.acknowledged} {v.acknowledged === 1 ? "acknowledgement" : "acknowledgements"}. SHA-256 <code title={v.digest}>{shortDigest(v.digest)}</code>
        </p>
        {v.changeNote && <p className="!m-0 text-sm">Change note: {v.changeNote}</p>}
        <details open={expanded === v.version} onToggle={e => { if (e.currentTarget.open) expand(v.version); else expand(value => value === v.version ? undefined : value); }}><summary>Published text</summary><div className="pt-2"><Markdown text={v["Policy text"]} /></div></details>
        {prior && <details><summary>Changes from version {prior.version}</summary><div className="pt-2"><Changes before={prior["Policy text"]} after={v["Policy text"]} /></div></details>}
        <a className="compliance-download text-sm" href={"/api/policies/" + encodeURIComponent(policy.id) + "/versions/" + v.version + "/markdown"} download>Download Markdown</a>
      </section>;
    })}
  </div>;
}

function Campaigns({ policy, workspace, role, act, onRead }: {
  policy: PolicySummary; workspace: Workspace; role: string | null; act: (path: string, body: object) => Promise<void>; onRead: () => void;
}) {
  const can = nextActions(policy, role, workspace.actor);
  const [audience, setAudience] = useState<"everyone" | "team">("everyone");
  const [team, setTeam] = useState(workspace.teams[0] || "");
  const [due, setDue] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [copied, setCopied] = useState("");
  const campaign = policy.campaign;
  const pending = campaign?.status === "Open" ? campaign.progress.pending : [];
  if (!policy.published) return <p>Acknowledgements open once a version is published.</p>;
  const csv = () => campaign && downloadCsv(csvDocument([
    ["Policy", policy.published?.title || policy.title, "Version " + campaign.version, "Due " + campaign.dueDate],
    ["Name", "Email", "Team", "Status"],
    ...campaign.recipients.map(r => [r.name, r.email, r.team, pending.some(p => p.email === r.email) ? "Pending" : "Acknowledged"]),
    [],
    ["Notice", DISCLAIMER],
  ]), "policy-acknowledgement-campaign");
  const emails = pending.map(p => p.email);
  return <div className="grid gap-4" data-policy-campaign="">
    <p className="!m-0 text-sm">Version {policy.published.version} in force. {policy.acknowledged} {policy.acknowledged === 1 ? "person has" : "people have"} acknowledged it.
      {" "}<button type="button" className="!w-auto !border-0 !bg-transparent !p-0 text-primary underline" onClick={onRead}>Read the published text</button></p>
    {campaign && <section className="grid gap-2 rounded-lg border border-border p-3">
      <details className="compliance-list">
        <summary>
          <span className="flex flex-wrap items-center gap-2">
            <strong>{campaign.status === "Open" ? "Open campaign" : "Last campaign"}: v{campaign.version}</strong>
            <span className={badgeVariants({variant: campaign.status === "Open" ? (campaign.progress.overdue ? "destructive" : "info") : "muted"})}>
              {campaign.status === "Open" && campaign.progress.overdue ? "Overdue" : campaign.status}</span>
            <span className="text-xs text-muted-foreground">{campaign.audience === "team" ? "Team " + campaign.team : "Everyone"}, due {day(campaign.dueDate)}, started by {campaign.createdBy}</span>
          </span>
          <span className="my-2 block h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Acknowledged" aria-valuemin={0} aria-valuemax={100} aria-valuenow={campaign.progress.percent}>
            <span className="block h-full bg-primary" style={{ width: campaign.progress.percent + "%" }} />
          </span>
          <span className="!m-0 text-sm tabular-nums" data-campaign-progress={campaign.progress.acknowledged + "/" + campaign.progress.total}>
            {campaign.status === "Open" ? campaign.progress.acknowledged : campaign.summary?.acknowledged ?? campaign.progress.acknowledged} of {campaign.progress.total} acknowledged
            {campaign.status === "Open" ? ", " + pending.length + " pending" : campaign.closedAt ? ". Closed " + day(campaign.closedAt) + (campaign.closedBy ? " by " + campaign.closedBy : "") : ""}.
          </span>
        </summary>
        <ul className="max-h-56 divide-y divide-border overflow-auto text-sm">
          {campaign.recipients.map(person => <li key={person.email} className="flex justify-between gap-2 py-2">
            <span>{person.name || person.email}{person.team && " / " + person.team}</span>
            {campaign.status === "Open" && <span>{pending.some(p => p.email === person.email) ? "Pending" : "Acknowledged"}</span>}
          </li>)}
        </ul>
        {!campaign.recipients.length && <p>No recipients listed.</p>}
      </details>
      {pending.length > 0 && <details>
        <summary>Pending ({pending.length})</summary>
        <ul className="!m-0 grid max-h-56 gap-1 overflow-y-auto pl-5 text-sm">
          {pending.map(p => <li key={p.email}>{p.name}{p.team ? ", " + p.team : ""} <span className="text-xs text-muted-foreground">{p.email}</span></li>)}
        </ul>
      </details>}
      <div className="flex flex-wrap items-center gap-2">
        {emails.length > 0 && <RowButton onClick={() => void navigator.clipboard?.writeText(emails.join(", "))
          .then(() => setCopied("Copied " + emails.length + (emails.length === 1 ? " email." : " emails.")))
          .catch(() => setCopied("Copy is blocked here. Use the CSV instead."))}>Copy pending emails</RowButton>}
        <RowButton onClick={csv}>Download CSV</RowButton>
        {can.closeCampaign && <RowButton onClick={() => void act("policies/" + policy.id + "/campaigns/" + campaign.id + "/close", {}).catch(setError)}>Close campaign</RowButton>}
        {copied && <span role="status" className="text-xs text-muted-foreground">{copied}</span>}
      </div>
    </section>}
    {can.campaign && <form className="grid gap-3 rounded-lg border border-dashed border-border p-3" onSubmit={event => {
      event.preventDefault();
      setError(null);
      void act("policies/" + policy.id + "/campaigns", { audience, team: audience === "team" ? team : "", dueDate: due }).catch(setError);
    }}>
      <h3 className="!m-0 text-sm font-semibold">Ask people to acknowledge v{policy.published.version}</h3>
      <p className="!m-0 text-xs text-muted-foreground">Recipients come from active People with an email ({workspace.activePeople} now). Each person signs in and acknowledges the exact published text.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Audience">
          <select value={audience} onChange={e => setAudience(e.target.value as "everyone" | "team")}>
            <option value="everyone">Everyone active</option>
            {workspace.teams.length > 0 && <option value="team">One team</option>}
          </select>
        </Field>
        {audience === "team" && <Field label="Team">
          <select value={team} onChange={e => setTeam(e.target.value)}>{workspace.teams.map(t => <option key={t}>{t}</option>)}</select>
        </Field>}
        <Field label="Due date"><input type="date" required min={workspace.today} value={due} onChange={e => setDue(e.target.value)} /></Field>
      </div>
      <div className="flex justify-end"><button type="submit" className="!w-auto !rounded-md !border !border-primary !bg-primary !px-3 !py-1.5 !text-xs !font-semibold !text-primary-foreground">Start campaign</button></div>
    </form>}
    <Problem error={error} />
  </div>;
}

export function PolicyDrawer({ initialTab = "overview", policy, workspace, role, creating, onClose, onChanged, onRead, onCreated }: {
  initialTab?: Exclude<Tab, "edit">; policy: PolicySummary | null; workspace: Workspace; role: string | null; creating?: boolean;
  onClose: () => void; onChanged: (message: string) => Promise<void>; onRead: (policy: PolicySummary) => void; onCreated: (id: string, message: string) => void;
}) {
  const [tab, setTab] = useState<Tab>(creating ? "edit" : initialTab);
  const [refresh, setRefresh] = useState(0);
  const writer = role === "admin" || role === "editor";
  const act = async (path: string, body: object) => {
    const result = await policyApi<{ message?: string }>(path, body);
    setRefresh(n => n + 1);
    await onChanged(result.message || "Saved.");
  };
  const tabs: [Tab, string][] = creating ? [["edit", "Edit"]] : [["overview", "Overview"], ...(writer ? [["edit", "Edit"] as [Tab, string]] : []),
    ["versions", "Versions"], ["acknowledgements", "Acknowledgements"]];
  const title = creating ? "Draft a policy" : policy?.title || "Policy";
  return <Drawer open title={title} onClose={onClose} size="lg" className="policy-drawer"
    description={policy && !creating ? <div className="flex flex-wrap items-center gap-2">
      <details className="compliance-list">
        <summary><span className={badgeVariants({variant:stageBadge(policy.stage)})}>{policy.stage}</span></summary>
        <p>Working version {policy.version || 1} / {policy["Review state"] || "Draft"}</p>
        <p>{policy.approvals?.length ?? 0} recorded approvals. {workspace.approvalCount} required.</p>
      </details>
      <button type="button" className="compliance-action" onClick={() => setTab("versions")}>v{policy.version || 1}{policy.published ? ", v" + policy.published.version + " in force" : ""}</button>
    </div> : "Write in Markdown. A draft becomes a published version only after independent approval."}>
    <div className="grid gap-4">
      {tabs.length > 1 && <div role="tablist" aria-label="Policy sections" className="flex flex-wrap gap-1 border-b border-border pb-2">
        {tabs.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key}
          className={"!w-auto !rounded-md !border !px-3 !py-1 !text-sm " + (tab === key ? "!border-primary !bg-primary !text-primary-foreground" : "!border-transparent !bg-transparent")}
          onClick={() => setTab(key)}>{label}</button>)}
      </div>}
      {tab === "overview" && policy && <Overview policy={policy} workspace={workspace} role={role} act={act} onEdit={() => setTab("edit")} onRead={() => onRead(policy)} />}
      {tab === "edit" && writer && <Editor key={policy?.revision ?? "new"} policy={creating ? null : policy} workspace={workspace}
        onSaved={(id, message) => {
          if (creating) return onCreated(id, message);
          setRefresh(n => n + 1);
          setTab("overview");
          void onChanged(message);
        }} />}
      {tab === "versions" && policy && <Versions policy={policy} refresh={refresh} />}
      {tab === "acknowledgements" && policy && <Campaigns policy={policy} workspace={workspace} role={role} act={act} onRead={() => onRead(policy)} />}
    </div>
  </Drawer>;
}
