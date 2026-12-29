import { useEffect, useState } from "react";
import Surface from "@/components/primitives/Surface";
import { DataTable } from "@/components/ui/DataTable";
import { StatusChip } from "../../components/StatusChip";

type Settings = { enabled: boolean; cadenceHours: number; useAI: boolean; lastRunAt: string | null;
  nextRunAt: string | null; pendingReason: string | null };
type Result = { requirementId: string; title: string; status: "covered" | "partial" | "gap"; policyId: string | null;
  pendingDraftId?: string; checkedAt?: string; policyTitle: string | null; passage: string | null; method: string };
type Suggestion = { id: string; requirementId: string; summary: string; proposedText: string; source: string };
type Target = { id: string; title: string; revision: string; state: string };
type Counts = Record<Result["status"], number>;
type Monitor = { settings: Settings; advisory: string; policies: Target[]; suggestions: Suggestion[];
  trend: { finishedAt: string; counts: Counts }[];
  latest: null | { id: string; checked: number; results: Result[]; counts: Counts; method: string; trigger: string;
    aiPending: boolean; aiReason?: string; total: number; requirementLimit: number;
    drift: { newGaps: string[]; resolvedGaps: string[]; regressions: string[] } } };

const date = (time: string | null) => time ? new Date(time).toLocaleString() : "None";
const policyLink = (id: string) => "/policies?policy=" + encodeURIComponent(id);
const secondary = "!w-auto !bg-card !text-foreground !border !border-border hover:!border-primary";

async function request<T>(path = "", body?: object): Promise<T> {
  const response = await fetch("/api/policy-monitoring" + path, body ? {
    method: path === "/settings" ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : {});
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(response.status === 423 ? "Protected data is locked." : response.status === 429 ?
      "Run limit reached. Try again in a minute." : problem?.message || "Could not complete the request. Refresh and try again.");
  }
  return response.json();
}

function Trend({ trend }: { trend: Monitor["trend"] }) {
  const gaps = trend.map(t => t.counts.gap);
  const peak = Math.max(1, ...gaps);
  const points = gaps.map((value, index) => [5 + index * 180 / Math.max(1, gaps.length - 1), 42 - 36 * value / peak]);
  return <div className="flex flex-wrap items-center gap-4">
    <svg width="190" height="48" viewBox="0 0 190 48" aria-hidden="true" className="text-primary">
      <polyline points={points.map(p => p.join(",")).join(" ")} stroke="currentColor" strokeWidth="2" fill="none" />
      {points.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3" fill="currentColor">
        <title>{date(trend[i].finishedAt)} ({gaps[i]} gaps)</title>
      </circle>)}
    </svg>
    <div><strong>Gaps by run</strong><div className="text-sm text-muted-foreground">Oldest first · {gaps.join(" → ")}</div></div>
  </div>;
}

type Submit = (path: string, body: object, message: string) => void;

function Proposal({ item, policies, writable, busy, submit }: {
  item: Suggestion; policies: Target[]; writable: boolean; busy: boolean; submit: Submit;
}) {
  const [selected, setSelected] = useState("");
  const token = (p: Target) => p.id + ":" + p.revision;
  const target = policies.find(p => token(p) === selected);
  const path = "/suggestions/" + item.id;
  return <details className="min-w-48 max-w-xl">
    <summary className="cursor-pointer font-semibold">Review suggestion ({item.source === "ai" ? "AI" : "baseline"})</summary>
    <p>{item.summary}</p>
    <Surface variant="inset" padding="sm" className="whitespace-pre-wrap break-words">{item.proposedText}</Surface>
    {writable && <div className="mt-3 grid gap-2">
      <label>Draft destination
        <select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">New policy draft</option>
          {selected && !target && <option disabled value={selected}>Policy changed. Select it again.</option>}
          {policies.map(p => <option key={p.id} value={token(p)}>{p.title} ({p.state})</option>)}
        </select>
      </label>
      <span className="text-xs text-muted-foreground">Review this wording before adding it. Published versions stay in force.</span>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || (!!selected && !target)} onClick={() => submit(path + "/accept",
          target ? { policyId: target.id, revision: target.revision } : {}, "Added to a draft.")}>Add to draft</button>
        <button type="button" className={secondary} disabled={busy}
          onClick={() => submit(path + "/dismiss", {}, "Suggestion dismissed for this run.")}>Dismiss</button>
      </div>
    </div>}
  </details>;
}

export function PolicyMonitoring({ admin, writable }: { admin: boolean; writable: boolean }) {
  const [data, setData] = useState<Monitor>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState("");
  const [refresh, setRefresh] = useState(0);
  const pending = !!(data?.settings.pendingReason || data?.latest?.aiPending);
  useEffect(() => {
    if (busy) return;
    let active = true;
    const load = () => request<Monitor>().then(value => {
      if (active) setData(value);
    }).catch(e => { if (active) { setError(e.message); setData(undefined); } });
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, pending ? 15000 : 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, [pending, busy, refresh]);

  const submit: Submit = async (path, body, message) => {
    setBusy(true); setError(""); setDraft(""); setNotice("");
    try {
      const saved = await request<{ acceptedDraftPolicyId?: string }>(path, body);
      setNotice(message); setDraft(saved.acceptedDraftPolicyId || "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the change.");
    } finally { setBusy(false); }
  };
  return <MonitoringPanel {...{ data, admin, writable, busy, error, notice, draft, submit }}
    refresh={() => { setError(""); setRefresh(value => value + 1); }} />;
}

type PanelProps = { data?: Monitor; admin: boolean; writable: boolean; busy: boolean; error: string;
  notice: string; draft: string; submit: Submit; refresh: () => void };

export function MonitoringPanel({ data, admin, writable, busy, error, notice, draft, submit, refresh }: PanelProps) {
  const settings = data?.settings;
  const latest = data?.latest;
  const byRequirement = new Map(data?.suggestions.map(item => [item.requirementId, item]));
  const titles = new Map(latest?.results.map(row => [row.requirementId, row.title]));
  return <div className="grid min-w-0 gap-4">
    <Surface className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Monitoring status</h2>
        <button type="button" className={secondary} disabled={busy} onClick={refresh}>Refresh</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice} {draft && <a href={policyLink(draft)}>Open draft</a>}</p>}
      {!settings && !error && <p role="status">Loading policy monitoring...</p>}
      {settings && <>
        <div className="flex flex-wrap items-center gap-3">
          <StatusChip label={settings.enabled ? "Active" : "Off"} />
          <strong>Every {settings.cadenceHours} hours</strong>
          {settings.pendingReason && <StatusChip label={"Pending · " + settings.pendingReason} />}
          {admin && settings.enabled && <button type="button" disabled={busy || settings.pendingReason === "manual"}
            onClick={() => submit("/run", {}, "Run queued for the worker.")}>Run now</button>}
        </div>
        <dl className="grid gap-3 text-sm md:grid-cols-3">
          <div><dt>Last run</dt><dd>{date(settings.lastRunAt)} {latest && "(" + latest.trigger + ")"}</dd></div>
          <div><dt>Next run</dt><dd>{date(settings.nextRunAt)}</dd></div>
          <div><dt>Last method</dt><dd>{latest ? latest.method === "baseline" ? "Baseline" : "Baseline and AI" : "None"}</dd></div>
        </dl>
        {latest?.aiPending && <p role="status">AI review pending. Results may change.</p>}
        {latest?.aiReason && <p>{latest.aiReason}</p>}
        <p><strong>{data?.advisory}</strong>. Each run checks up to 300 requirements. Catalog entries come first, followed by new, changed and least recently checked entries.
          The baseline compares terms in each title and code with current published policy passages.</p>
        {admin && <form key={[settings.enabled, settings.cadenceHours, settings.useAI].join("-")}
          className="grid gap-3 border-t pt-3" onSubmit={e => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            submit("/settings", { enabled: fields.has("enabled"), cadenceHours: Number(fields.get("cadence")),
              useAI: fields.has("ai") }, "Monitoring settings saved.");
          }}>
          <div className="flex flex-wrap items-center gap-4">
            <label><input type="checkbox" name="enabled" defaultChecked={settings.enabled} /> Enable monitoring</label>
            <label>Cadence <select name="cadence" className="!w-auto" defaultValue={settings.cadenceHours}>
              {[24, 72, 168].map(n => <option key={n} value={n}>{n} hours</option>)}
            </select></label>
            <label><input type="checkbox" name="ai" defaultChecked={settings.useAI} /> Use AI for gaps and partial matches</label>
            <button type="submit" disabled={busy}>Save settings</button>
          </div>
          <span className="text-sm text-muted-foreground">AI also requires content access and a configured provider.
            Each request sends one requirement and up to three redacted policy passages. New settings apply to future runs.</span>
        </form>}
        {!latest && <p>{settings.enabled ? "Waiting for the first worker run." : "An administrator can enable scheduled checks here."}</p>}
      </>}
    </Surface>
    {data && latest && <>
      <Surface className="grid gap-3">
        <h2>Latest known coverage</h2>
        <div className="flex flex-wrap gap-2">
          <StatusChip label={latest.counts.covered + " covered"} />
          <StatusChip label={latest.counts.partial + " partial"} />
          <StatusChip label={latest.counts.gap + " gap" + (latest.counts.gap === 1 ? "" : "s")} tone={latest.counts.gap ? "danger" : "success"} />
        </div>
        <p>Gaps by run and changes below use baseline results only. Counts include the last known result for each checked requirement.</p>
        <Trend trend={data.trend} />
        {data.trend.length < 2 ? <p>Changes appear after the second run.</p> :
          <div className="grid gap-3 md:grid-cols-3">
            {(["newGaps", "resolvedGaps", "regressions"] as const).map((key, i) =>
              <details key={key}><summary className="cursor-pointer">{["New gaps", "Resolved gaps", "Regressions"][i]} ({latest.drift[key].length})</summary>
                <ul>{latest.drift[key].map(id => <li key={id}>{titles.get(id) || id}</li>)}</ul>
              </details>)}
          </div>}
      </Surface>
      <Surface className="grid min-w-0 gap-3">
        <h2>Requirement coverage</h2>
        <p>Checked {latest.checked} of {latest.total} requirements this run. {data.suggestions.length} open suggestions.</p>
        {latest.results.length > latest.checked && <p>Earlier results may be out of date. Suggestions are available for the current batch only.</p>}
        <DataTable label="Policy coverage" rows={latest.results} rowKey={row => row.requirementId} columns={[
          { label: "Requirement", sortValue: r => r.title + " " + r.requirementId, render: r =>
            <><strong>{r.title}</strong><div className="break-all text-xs text-muted-foreground">{r.requirementId}</div></> },
          { label: "Status", facet: true, sortValue: r => r.status, render: r =>
            <><StatusChip label={r.status} /><div className="text-xs">{r.method === "ai" ? "AI" : "Baseline"}</div>
              {r.checkedAt && <div className="text-xs">Checked {date(r.checkedAt)}</div>}</> },
          { label: "Policy passage or suggestion", sortValue: r => [r.policyTitle, r.passage, byRequirement.get(r.requirementId)?.summary].join(" "),
            className: "whitespace-normal break-words", render: r => {
              const item = byRequirement.get(r.requirementId);
              if (r.checkedAt && r.checkedAt !== settings?.lastRunAt && !r.policyId) return "Earlier gap. Awaiting recheck.";
              if (r.pendingDraftId) return <a href={policyLink(r.pendingDraftId)}>Draft pending</a>;
              return r.policyId ? <><a href={policyLink(r.policyId)}>{r.policyTitle}</a><p>{r.passage}</p></> :
                item ? <Proposal key={item.id} item={item} policies={data.policies} writable={writable} busy={busy} submit={submit} /> :
                "No matching passage. Suggestion reviewed.";
            } },
        ]} />
      </Surface>
    </>}
  </div>;
}
