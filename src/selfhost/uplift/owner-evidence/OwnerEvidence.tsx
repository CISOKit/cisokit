/**
 * Owner evidence: last year's evidence beside this year's for every control,
 * grouped by control owner, with per-owner counts, a My controls filter, a CSV
 * export per owner and a "How to produce this again" guide.
 *
 * Staff can read. Administrators can generate a guide for any owner and editors
 * for their own owner group. The server enforces both independently.
 */
import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Download, FileText } from "lucide-react";
import Surface from "@/components/primitives/Surface";
import { StatusChip } from "../../components/StatusChip";
import { api, RequestError } from "../../api";

type Cell = { evidenceId: string; filename: string; date: string; status: string; link: string; version?: number; earlier?: boolean; archived?: boolean } | null;
type Row = { controlId: string; title: string; status: "renewed" | "changed" | "missing" | "new" | "none"; prior: Cell; current: Cell };
type Group = { id: string; owner: string; label: string; mine?: boolean; counts: Record<"renewed" | "changed" | "missing" | "new", number>; controls: Row[] };
type Period = { key: string; label: string; start: string; end: string; title?: string };
type View = { periods: { current: Period; prior: Period }; owners: Group[]; email: string; canGenerate: boolean; admin: boolean;
  ai: { enabled: boolean; provider: string | null }; advisory: string };
type GuideItem = { controlId: string; title: string; method: string; collectionMethod?: string; basedOn: { filename: string; date: string }; sourceSystem: string;
  steps: string[]; periodToCover: string; mustBeVisible: string[]; pitfalls: string[]; unknowns: string[] };
type Guide = { method: "deterministic" | "ai"; provider: string | null; basis: string; aiNote: string | null; generatedAt: string;
  items: GuideItem[]; current?: boolean; retryable?: boolean; retryAfter?: string | null; page?: number; pages?: number; missing?: number };

const BUTTON = "!inline-flex !w-auto items-center gap-1.5 !rounded-md !border !px-3 !py-1.5 !text-sm !font-semibold disabled:opacity-60";
const SECONDARY = BUTTON + " !border-border !bg-card !text-foreground hover:!border-border-strong";
export const STATUS_TEXT: Record<Row["status"], string> = { renewed: "Renewed", changed: "Changed", missing: "Missing this year",
  new: "New this year", none: "No evidence" };
const failure = (error: unknown) => error instanceof RequestError
  ? error.status === 403 ? "Your role cannot do this." : error.status === 423 ? "Protected data is locked. Ask an administrator to check the customer key."
    : error.status === 429 ? "Too many requests. Try again in a minute." : "The request failed. Try again."
  : "The request failed. Try again.";

/** Query string for the selected comparison. Audit ids come from the page URL only. */
export function comparisonQuery(search: string, extra: Record<string, string> = {}) {
  const from = new URLSearchParams(search), out = new URLSearchParams();
  for (const key of ["audit", "prior"]) { const v = from.get(key); if (v && /^[a-f0-9-]{36}$/.test(v)) out.set(key, v); }
  for (const [k, v] of Object.entries(extra)) if (v) out.set(k, v);
  const text = out.toString();
  return text ? "?" + text : "";
}

function EvidenceCell({ cell, empty }: { cell: Cell; empty: string }) {
  if (!cell) return <span className="text-muted-foreground">{empty}</span>;
  return <div className="grid gap-0.5">
    <a className="font-medium underline-offset-2 hover:underline break-all" href={cell.link}>{cell.filename}</a>
    <span className="text-xs text-muted-foreground tabular-nums">{cell.date}</span>
    {cell.earlier && <span className="text-xs text-muted-foreground">Earlier version{cell.version ? " " + cell.version : ""}, open the record history</span>}
    {cell.archived && <span className="text-xs text-muted-foreground">Archived record</span>}
    <span className="text-xs">{cell.status}</span>
  </div>;
}

function GuidePanel({ guide, advisory, onPage, busy }: { guide: Guide; advisory: string; onPage: (page: number) => void; busy: boolean }) {
  const page = guide.page ?? 0, pages = guide.pages ?? 1;
  const method = guide.method === "ai"
    ? "Drafted by your AI provider (" + (guide.provider || "configured") + ") from " + (guide.basis === "content" ? "file metadata and content" : "file metadata only")
    : "Built from file metadata without AI";
  return <div className="grid gap-3 rounded-md border border-border p-3" data-owner-guide={guide.method}>
    <p className="text-sm font-semibold">{advisory}</p>
    <p className="text-xs text-muted-foreground">{method}. Generated {guide.generatedAt.slice(0, 10)}.{guide.aiNote ? " " + guide.aiNote : ""}</p>
    {guide.current === false && <p role="status" className="text-xs">{guide.retryable ? "AI was not available when this guide was made. Ask again to retry." : "The evidence changed since this guide was made. Generate it again to refresh."}</p>}
    {guide.current !== false && guide.retryable && <p className="text-xs">AI was not available. You can retry after {(guide.retryAfter || "").slice(11, 16)} UTC.</p>}
    {pages > 1 && <div className="flex flex-wrap items-center gap-2 text-xs" data-guide-pages>
      <span>Page {page + 1} of {pages}, {guide.missing ?? guide.items.length} controls missing evidence</span>
      <button type="button" className={SECONDARY} disabled={busy || page === 0} onClick={() => onPage(page - 1)}>Previous page</button>
      <button type="button" className={SECONDARY} disabled={busy || page + 1 >= pages} onClick={() => onPage(page + 1)}>Next page</button>
    </div>}
    {!guide.items.length && <p className="text-sm">No controls are missing evidence this year, so there is nothing to reproduce.</p>}
    {guide.items.map(item => <article key={item.controlId} className="grid gap-1.5 text-sm">
      <h4 className="font-semibold">{item.title}</h4>
      <p className="text-xs text-muted-foreground">Based on {item.basedOn.filename} from {item.basedOn.date}</p>
      {item.collectionMethod && <p><span className="font-medium">Collected by:</span> {item.collectionMethod}</p>}
      <p><span className="font-medium">Source system:</span> {item.sourceSystem}</p>
      <p><span className="font-medium">Period to cover:</span> {item.periodToCover}</p>
      <div><p className="font-medium">Steps</p><ol className="list-decimal pl-5">{item.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></div>
      {!!item.mustBeVisible.length && <div><p className="font-medium">What must be visible</p><ul className="list-disc pl-5">{item.mustBeVisible.map((s, i) => <li key={i}>{s}</li>)}</ul></div>}
      {!!item.pitfalls.length && <div><p className="font-medium">Pitfalls</p><ul className="list-disc pl-5">{item.pitfalls.map((s, i) => <li key={i}>{s}</li>)}</ul></div>}
      {!!item.unknowns.length && <div><p className="font-medium">Unknown from the artifact</p><ul className="list-disc pl-5">{item.unknowns.map((s, i) => <li key={i}>{s}</li>)}</ul></div>}
    </article>)}
  </div>;
}

function OwnerSection({ group, view, mineOnly, index }: { group: Group; view: View; mineOnly: boolean; index: number }) {
  const headingId = "owner-evidence-group-" + index;
  const [open, setOpen] = useState(true);
  const [guide, setGuide] = useState<Guide | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const query = (extra: Record<string, string>) => comparisonQuery(location.search, extra);
  const mine = !!group.mine;
  const canGenerate = view.admin || (view.canGenerate && mine);
  const show = async (page = 0) => {
    setBusy(true); setNote("");
    try {
      const pageText = page ? String(page) : "";
      const read = await api<{ guide: Guide | null }>("owner-evidence/guide" + query({ owner: group.id, period: view.periods.current.key, page: pageText }));
      if (read.guide && read.guide.current !== false) setGuide(read.guide);
      else if (canGenerate) {
        const made = await api<{ guide: Guide }>("owner-evidence/guide", { owner: group.id, period: view.periods.current.key,
          ...(page ? { page } : {}), ...Object.fromEntries(new URLSearchParams(query({}).slice(1))) });
        setGuide(made.guide);
      } else if (read.guide) setGuide(read.guide);
      else setNote("No guide has been generated for this owner yet. An administrator or the owner can generate one.");
    } catch (error) { setNote(failure(error)); }
    finally { setBusy(false); }
  };
  const exportCsv = () => {
    const a = document.createElement("a");
    a.href = "/api/owner-evidence/export.csv" + query({ owner: group.id });
    a.rel = "noreferrer";
    document.body.appendChild(a); a.click(); a.remove();
  };
  const { counts } = group;
  return <Surface as="section" aria-labelledby={headingId} className="grid gap-3" data-owner={group.id}>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className="!inline-flex !w-auto items-center gap-1 !border-0 !bg-transparent !p-0 !text-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
        <h3 id={headingId} className="text-base font-semibold">{group.label}{mine && !mineOnly ? " (you)" : ""}</h3>
      </button>
      <span className="text-sm text-muted-foreground" data-owner-counts>
        {counts.renewed} renewed, {counts.changed} changed, {counts.missing} missing this year, {counts.new} new this year
      </span>
      <span className="ml-auto flex flex-wrap gap-2">
        <button type="button" className={SECONDARY} onClick={exportCsv}><Download size={14} aria-hidden />Export CSV</button>
        <button type="button" className={SECONDARY} disabled={busy} onClick={() => void show()}><FileText size={14} aria-hidden />How to produce this again</button>
      </span>
    </div>
    {note && <p role="status" className="text-sm">{note}</p>}
    {guide && <GuidePanel guide={guide} advisory={view.advisory} busy={busy} onPage={page => void show(page)} />}
    {open && <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{group.label} evidence, last year beside this year</caption>
        <thead><tr><th scope="col" className="text-left">Control</th><th scope="col" className="text-left">Status</th>
          <th scope="col" className="text-left">{view.periods.prior.label}</th><th scope="col" className="text-left">{view.periods.current.label}</th></tr></thead>
        <tbody>{group.controls.map(row => <tr key={row.controlId} data-status={row.status} className="align-top border-t border-border">
          <th scope="row" className="py-2 pr-3 text-left font-medium"><a className="hover:underline" href={"/controls#" + row.controlId}>{row.title}</a></th>
          <td className="py-2 pr-3"><StatusChip label={STATUS_TEXT[row.status]} tone={row.status === "renewed" ? "success" : row.status === "missing" ? "danger" : row.status === "none" ? "neutral" : "info"} /></td>
          <td className="py-2 pr-3"><EvidenceCell cell={row.prior} empty="No evidence last year" /></td>
          <td className="py-2"><EvidenceCell cell={row.current} empty="No evidence yet this year" /></td>
        </tr>)}</tbody>
      </table>
    </div>}
  </Surface>;
}

export function OwnerEvidence() {
  const [mine, setMine] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setError("");
    try { setView(await api<View>("owner-evidence" + comparisonQuery(location.search, mine ? { mine: "1" } : {}))); }
    catch (e) { setError(failure(e)); }
  }, [mine]);
  useEffect(() => { void load(); }, [load]);
  const totals = view?.owners.reduce((sum, g) => ({ renewed: sum.renewed + g.counts.renewed, changed: sum.changed + g.counts.changed,
    missing: sum.missing + g.counts.missing, new: sum.new + g.counts.new }), { renewed: 0, changed: 0, missing: 0, new: 0 });
  return <div className="grid gap-4" data-owner-evidence>
    <Surface as="section" aria-labelledby="owner-evidence-summary" className="grid gap-2">
      <h2 id="owner-evidence-summary" className="text-lg font-semibold">Evidence by owner</h2>
      {view && <p className="text-sm text-muted-foreground">
        {view.periods.prior.label} {view.periods.prior.start} to {view.periods.prior.end}, compared with {view.periods.current.label.toLowerCase()} {view.periods.current.start} to {view.periods.current.end}.
      </p>}
      {totals && <p className="text-sm" data-owner-totals>{totals.renewed} renewed, {totals.changed} changed, {totals.missing} missing this year, {totals.new} new this year.</p>}
      <label className="!inline-flex !w-auto items-center gap-2 text-sm">
        <input type="checkbox" className="!w-auto" checked={mine} onChange={e => setMine(e.target.checked)} />
        My controls
      </label>
      <p className="text-xs text-muted-foreground">Guides are {view?.ai.enabled ? "drafted by your configured AI provider when you ask, and fall back to metadata rules." : "built from file metadata because BYO AI is not configured."} {view?.advisory || "Advisory only: human review required"}.</p>
    </Surface>
    {error && <p role="alert" className="text-sm">{error}</p>}
    {!view && !error && <p role="status">Loading owner evidence...</p>}
    {view && !view.owners.length && <p role="status">{mine ? "No controls list you as the owner." : "No controls yet. Add controls and evidence to compare years."}</p>}
    {view?.owners.map((group, index) => <OwnerSection index={index} key={group.id + view.periods.current.key} group={group} view={view} mineOnly={mine} />)}
  </div>;
}
