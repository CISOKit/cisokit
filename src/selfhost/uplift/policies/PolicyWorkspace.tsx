/**
 * Policy lifecycle workspace: stage board, the signed-in person's
 * acknowledgements, a searchable register and the policy drawer.
 * Data comes from GET /api/policies/workspace. Success only shows after the
 * server records the change, then the view reloads from the server.
 */
import { useCallback, useEffect, useState } from "react";
import { FileText, Plus } from "lucide-react";
import Surface from "@/components/primitives/Surface";
import { badgeVariants } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/DataTable";
import { Drawer, useDrawerParam } from "@/components/ui/drawer";
import { EmptyState, RowButton } from "@/components/ui/empty-state";
import { formatDay } from "@/lib/format";
import { Markdown } from "./PolicyMarkdown";
import { PolicyExceptions } from "./PolicyExceptions";
import { PolicyDrawer } from "./PolicyDrawer";
import {
  policyApi, PolicyProblem, shortDigest, stageBadge, stageCounts,
  type PolicySummary, type PublishedVersion, type Workspace,
} from "./client";

const day = (value?: string) => (value ? formatDay(value) : "Not set");

/** Shows the exact published text and records an acknowledgement bound to its digest. */
function AcknowledgeReader({ policy, onClose, onDone, depth = 0 }: {
  policy: { id: string; title: string; version: number }; onClose: () => void; onDone: (message: string) => Promise<void>; depth?: number;
}) {
  const [version, setVersion] = useState<PublishedVersion | null>();
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    policyApi<PublishedVersion[]>("policies/" + policy.id + "/versions")
      .then(rows => { if (live) setVersion(rows.find(v => v.inForce) ?? null); })
      .catch(cause => { if (live) { setError(cause); setVersion(null); } });
    return () => { live = false; };
  }, [policy.id]);
  const acknowledge = async () => {
    if (!version) return;
    setBusy(true);
    setError(null);
    try {
      const result = await policyApi<{ already?: boolean; at: string }>("policies/" + policy.id + "/acknowledge", { version: version.version, digest: version.digest });
      await onDone(result.already ? "You had already acknowledged version " + version.version + "."
        : "Acknowledgement of version " + version.version + " recorded on " + day(result.at) + ".");
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  };
  const problem = error instanceof PolicyProblem ? error : null;
  return <Drawer open size="lg" depth={depth} title={"Read " + (version?.title || policy.title)} onClose={onClose} className="policy-reader"
    description={version ? "Version " + version.version + ", published " + day(version.publishedAt) + ". SHA-256 " + shortDigest(version.digest) : undefined}
    footer={version && <>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="!w-auto" checked={read} onChange={e => setRead(e.target.checked)} />
        I have read version {version.version} of this policy
      </label>
      <button type="button" disabled={!read || busy} onClick={() => void acknowledge()}
        className="!w-auto !rounded-md !border !border-primary !bg-primary !px-4 !py-2 !text-sm !font-semibold !text-primary-foreground">
        {busy ? "Recording..." : "Acknowledge version " + version.version}
      </button>
    </>}>
    {version === undefined && <p role="status">Loading the published text...</p>}
    {version === null && !error && <p>This policy has no published version to acknowledge.</p>}
    {version && <Markdown text={version["Policy text"]} />}
    {error !== null && <p role="alert" className="mt-3 text-sm">{problem?.message || "Could not record the acknowledgement. Try again."}
      {problem?.fix && <> <a href={problem.fix.href}>{problem.fix.label}</a></>}</p>}
  </Drawer>;
}

export function PolicyWorkspace({ role, onChanged }: { role: string | null; onChanged?: () => void }) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [failed, setFailed] = useState(false);
  const [stage, setStage] = useState("");
  const [notice, setNotice] = useState("");
  const [section, setSection] = useState<"overview" | "versions" | "acknowledgements">("overview");
  const [creating, setCreating] = useState(false);
  const [reading, setReading] = useState<{ id: string; title: string; version: number } | null>(null);
  const [selected, openPolicy, closePolicy] = useDrawerParam("policy");
  const writer = role === "admin" || role === "editor";

  const load = useCallback(async () => {
    try {
      setWorkspace(await policyApi<Workspace>("policies/workspace"));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const changed = async (message: string) => {
    await load();
    setNotice(message);
    onChanged?.();
  };

  if (failed && !workspace) return <Surface as="section" aria-label="Policy lifecycle"><p role="alert">Could not load the policy lifecycle. Reload to try again.</p></Surface>;
  if (!workspace) return <Surface as="section" aria-label="Policy lifecycle"><p role="status">Loading the policy lifecycle...</p></Surface>;

  const policies = workspace.policies;
  const current = selected ? policies.find(p => p.id === selected) ?? null : null;
  const shown = stage ? policies.filter(p => p.stage === stage) : policies;
  const open = (id: string, tab: typeof section = "overview") => { setSection(tab); setCreating(false); openPolicy(id); };
  const columns = [
    { label: "Policy", sortValue: (p: PolicySummary) => p.title, render: (p: PolicySummary) =>
      <button type="button" className="!w-auto !border-0 !bg-transparent !p-0 text-left font-medium text-primary underline-offset-2 hover:underline"
        onClick={() => open(p.id)} data-open-policy={p.id}>{p.title}</button> },
    { label: "Stage", facet: true, sortValue: (p: PolicySummary) => p.stage, render: (p: PolicySummary) => <button type="button" className="compliance-action" onClick={() => open(p.id)}><span className={badgeVariants({variant:stageBadge(p.stage)})}>{p.stage}</span></button> },
    { label: "Type", facet: true, sortValue: (p: PolicySummary) => p["Policy type"] || "Not classified", render: (p: PolicySummary) => p["Policy type"] || <span className="text-muted-foreground">Not classified</span> },
    { label: "Classification", facet: true, sortValue: (p: PolicySummary) => p.Classification || "Not classified", render: (p: PolicySummary) => p.Classification || <span className="text-muted-foreground">Not set</span> },
    { label: "Owner", sortValue: (p: PolicySummary) => p.Owner || "", render: (p: PolicySummary) => p.Owner || <span className="text-muted-foreground">Not assigned</span> },
    { label: "In force", className: "tabular-nums", sortValue: (p: PolicySummary) => p.published?.version ?? 0,
      render: (p: PolicySummary) => p.published ? <button type="button" className="compliance-action" onClick={() => open(p.id, "versions")}>v{p.published.version}, {day(p.published.publishedAt)}</button> : <span className="text-muted-foreground">Not published</span> },
    { label: "Acknowledged", className: "tabular-nums", sortValue: (p: PolicySummary) => p.campaign?.status === "Open" ? p.campaign.progress.percent : p.acknowledged,
      render: (p: PolicySummary) => p.published ? <button type="button" className="compliance-action" onClick={() => open(p.id, "acknowledgements")}>
        {p.campaign?.status === "Open"
        ? <span className={p.campaign.progress.overdue ? "text-destructive" : undefined}>{p.campaign.progress.acknowledged} of {p.campaign.progress.total}{p.campaign.progress.overdue ? ", overdue" : ""}</span>
        : p.acknowledged}</button> : <span className="text-muted-foreground">After publication</span> },
    { label: "Next review", className: "tabular-nums", sortValue: (p: PolicySummary) => p["Review date"] || "9999", render: (p: PolicySummary) => day(p["Review date"]) },
  ];

  return <Surface as="section" aria-label="Policy lifecycle" className="grid gap-4" data-policy-workspace="">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="!m-0">Policy lifecycle</h2>
        <p className="!m-0 text-sm text-muted-foreground">Draft, review, independent approval, publication, acknowledgement and renewal. Published versions never change.</p>
      </div>
      {writer && <button type="button" onClick={() => { closePolicy(); setCreating(true); }}
        className="!inline-flex !w-auto items-center gap-1.5 !rounded-md !border !border-primary !bg-primary !px-3 !py-1.5 !text-sm !font-semibold !text-primary-foreground">
        <Plus size={16} aria-hidden="true" />Draft a policy</button>}
    </div>
    <PolicyExceptions admin={role === "admin"}/>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by stage">
      <button type="button" aria-pressed={!stage} onClick={() => setStage("")}
        className={"!w-auto !rounded-full !border !px-3 !py-1 !text-xs !font-semibold " + (!stage ? "!border-primary !bg-primary !text-primary-foreground" : "!border-border !bg-card")}>
        All {policies.length}</button>
      {stageCounts(policies).map(([name, count]) => <button key={name} type="button" aria-pressed={stage === name} data-stage={name}
        onClick={() => setStage(stage === name ? "" : name)}
        className={"!w-auto !rounded-full !border !px-3 !py-1 !text-xs !font-semibold " + (stage === name ? "!border-primary !bg-primary !text-primary-foreground" : "!border-border !bg-card")}>
        {name} {count}</button>)}
    </div>
    {notice && <p role="status" className="!m-0 text-sm">{notice}</p>}
    {workspace.mine.length > 0 && <section aria-label="Your acknowledgements" className="grid gap-2 rounded-lg border border-info/40 bg-info/5 p-3" data-policy-mine="">
      <details className="compliance-list" open><summary>Waiting for your acknowledgement ({workspace.mine.length})</summary>
      <ul className="!m-0 grid list-none gap-2 !p-0">
        {workspace.mine.map(m => <li key={m.policy} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span><b>{m.title}</b> v{m.version}{m.dueDate ? ", due " + day(m.dueDate) : ""}{m.dueDate && m.dueDate < workspace.today ? " (overdue)" : ""}</span>
          <RowButton primary onClick={() => setReading({ id: m.policy, title: m.title, version: m.version })}>Read and acknowledge</RowButton>
        </li>)}
      </ul></details>
    </section>}
    {policies.length === 0
      ? <EmptyState icon={FileText} message={writer ? "No policies yet. Draft one in Markdown, then send it for review." : "No policies yet."}
          action={writer ? "Draft a policy" : undefined} onAction={writer ? () => setCreating(true) : undefined} />
      : <DataTable rows={shown} columns={columns} label="Policies by lifecycle stage" rowKey={p => p.id} />}
    {(current || creating) && <PolicyDrawer initialTab={section} key={creating ? "new" : current?.id} policy={creating ? null : current} creating={creating}
      workspace={workspace} role={role}
      onClose={() => { setSection("overview"); setCreating(false); closePolicy(); }}
      onChanged={changed}
      onRead={p => p.published && setReading({ id: p.id, title: p.published.title, version: p.published.version })}
      onCreated={(id, message) => { setCreating(false); void changed(message).then(() => openPolicy(id)); }} />}
    {selected && !current && !creating && <p role="alert" className="!m-0 text-sm">That policy was not found. It may have been removed.</p>}
    {reading && <AcknowledgeReader policy={reading} depth={current || creating ? 1 : 0} onClose={() => setReading(null)}
      onDone={async message => { setReading(null); await changed(message); }} />}
  </Surface>;
}
