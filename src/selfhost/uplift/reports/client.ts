/**
 * Browser calls and shapes for board snapshots. The server decides every value and
 * every permission; these helpers only send the choices a user makes and surface
 * the server's plain language error message when a request is refused.
 */
import { METRICS, formatDelta, formatMetric, parsePeriod } from "../../../../selfhost/uplift/reports/periods.mjs";

export { METRICS, formatDelta, formatMetric, parsePeriod };

export type Period = { key: string; type: "month" | "quarter"; label: string; start: string; end: string };
export type Decision = {
  id: string; type: string; severity: "high" | "medium"; title: string; ask: string; context: string;
  options: string[]; recommendation: string; owner: string; dueDate: string; href: string;
};
export type RiskRow = { id: string; title: string; owner: string; band: string | null; response: string };
export type Content = {
  version: 1; period: Period; capturedAt: string; capturedBy: string; company?: string; asOf: string; summary: string;
  metrics: Record<string, number | null>;
  frameworks: { id: string; title: string; value: number | null; total: number; Covered: number; Partial: number; Gap: number }[];
  bands: Record<string, number>; risks: RiskRow[];
  priorities: { title: string; impact: string; owner: string; deadline: string; action: string }[];
  decisions: Decision[];
};
export type MetricMove = { key: string; label: string; unit: string; from?: number | null; to: number | null; delta?: number | null; direction: string };
type RiskMove = { id: string; title: string; band: string | null; from?: string | null };
export type Movement = {
  previous: { key: string; label: string } | null;
  metrics: MetricMove[];
  risks: { added: RiskMove[]; resolved: RiskMove[]; escalated: RiskMove[]; improved: RiskMove[] } | null;
  decisions: { repeated: string[]; cleared: { id: string; title: string }[] } | null;
};
export type IndexItem = {
  id: string; period: Period; capturedAt: string; capturedBy: string; digest: string; decisions: number;
  headline: { readiness?: number | null; severeRisks?: number | null; overdueActions?: number | null };
};
export type SnapshotPage = {
  items: IndexItem[]; total: number; nextCursor: string | null; today: string; canSeal: boolean;
  periods: (Period & { id: string; sealed?: boolean })[];
};
export type Draft = { id: string; sealed: boolean; content: Content; candidates: Decision[]; movement: Movement };
export type Outcome = { outcome: string; note: string; actor: string; at: string; revisions: number };
export type Opened = {
  integrity: "verified" | "mismatch"; summary: { id: string; period: Period; capturedAt: string; capturedBy: string; digest: string };
  content: Content; movement: Movement; outcomes: Record<string, Outcome>; previousId: string | null; canRecord: boolean;
};
export type CustomDecision = { title: string; ask: string; context: string; options: string; recommendation: string; owner: string; dueDate: string };
export type SealBody = {
  period: string; summary: string; include: string[]; recommendations: Record<string, string>;
  custom: { title: string; ask: string; context: string; options: string[]; recommendation: string; owner: string; dueDate: string }[];
};

export class ReportError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

async function call<T>(path: string, body?: unknown, fetcher: Fetcher = fetch): Promise<T> {
  const response = await fetcher("/api/" + path, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as { code?: string; message?: string } | null;
    const fallback = response.status === 403 ? "Your role cannot do this." : response.status === 404 ? "This snapshot was not found." : "The request failed. Try again.";
    throw new ReportError(response.status, problem?.message || fallback, problem?.code);
  }
  return response.json() as Promise<T>;
}

export const listSnapshots = (cursor?: string | null, type = "", fetcher?: Fetcher) =>
  call<SnapshotPage>("board-snapshots?" + new URLSearchParams({ limit: "10", ...(cursor ? { cursor } : {}), ...(type ? { type } : {}) }), undefined, fetcher);
export const loadDraft = (period: string, fetcher?: Fetcher) => call<Draft>("board-snapshots/draft?period=" + encodeURIComponent(period), undefined, fetcher);
export const openSnapshot = (id: string, fetcher?: Fetcher) => call<Opened>("board-snapshots/" + encodeURIComponent(id), undefined, fetcher);
export const sealSnapshot = (body: SealBody, fetcher?: Fetcher) => call<{ id: string; digest: string }>("board-snapshots", body, fetcher);
export const recordOutcome = (id: string, decision: string, outcome: string, note: string, fetcher?: Fetcher) =>
  call<{ outcome: string; at: string }>("board-snapshots/" + encodeURIComponent(id) + "/decisions/" + encodeURIComponent(decision) + "/outcome", { outcome, note }, fetcher);

export const exportUrl = (id: string, format: "report" | "slides" | "markdown" | "json", download = false) =>
  "/api/board-snapshots/" + encodeURIComponent(id) + "/export?format=" + format + (download ? "&download=1" : "");

/** Turns the custom decision form rows into the request shape. Blank rows are dropped. */
export function customRows(rows: CustomDecision[]): SealBody["custom"] {
  return rows.filter(r => r.title.trim() || r.ask.trim()).map(r => ({
    title: r.title.trim(), ask: r.ask.trim(), context: r.context.trim(), owner: r.owner.trim(), dueDate: r.dueDate,
    options: r.options.split(",").map(o => o.trim()).filter(Boolean), recommendation: r.recommendation.trim(),
  }));
}

/** The seal request built from the draft form state. */
export function sealBody(period: string, summary: string, candidates: Decision[], include: Set<string>,
  recommendations: Record<string, string>, custom: CustomDecision[]): SealBody {
  const kept = candidates.filter(c => include.has(c.id)).map(c => c.id);
  return { period, summary: summary.trim(), include: kept,
    recommendations: Object.fromEntries(kept.filter(id => recommendations[id]).map(id => [id, recommendations[id]])),
    custom: customRows(custom) };
}

/** Plain language for a movement row, used by the table and its accessible label. */
export function moveText(row: MetricMove, hasPrevious: boolean): string {
  if (!hasPrevious) return "First snapshot";
  const delta = formatDelta(row);
  const tone = ({ better: "better", worse: "worse", flat: "steady" } as Record<string, string>)[row.direction];
  return tone && row.delta ? delta + ", " + tone : delta;
}

export const metricLabel = (key: string, value: number | null | undefined) => {
  const metric = METRICS.find(m => m.key === key);
  return metric ? formatMetric(metric, value ?? null) : String(value ?? "No data");
};
