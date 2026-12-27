type Row = Record<string, unknown>;

export type MeasureState = "ok" | "no-data";
export interface RecordRef {
  kind: string;
  id: string;
  title: string;
  owner: string;
  detail: string;
  /** YYYY-MM-DD when the record has a relevant date. */
  date: string;
  framework?: string;
}
export interface Bucket {
  count: number;
  records: RecordRef[];
  truncated: boolean;
}
export interface FrameworkBar {
  id: string;
  title: string;
  total: number;
  Covered: number;
  Partial: number;
  Gap: number;
  value: number | null;
  state: MeasureState;
}
export interface Readiness {
  state: MeasureState;
  source: "frameworks" | "baseline" | "none";
  value: number | null;
  total: number;
  frameworks: FrameworkBar[];
  segments: Record<"Covered" | "Partial" | "Gap", Bucket>;
}
export interface Operations {
  state: MeasureState;
  value: number | null;
  total: number;
  segments: Record<"current" | "retest" | "undated" | "failed" | "untested", Bucket>;
}
export interface MatrixCell {
  likelihood: string;
  impact: string;
  score: number;
  band: "Low" | "Medium" | "High" | "Critical";
  count: number;
  records: RecordRef[];
}
export interface Matrix {
  cells: MatrixCell[];
  unplaced: Bucket;
}
export interface RiskReview {
  state: MeasureState;
  total: number;
  due: number;
  segments: Record<"acceptance" | "missing" | "past", Bucket>;
}
export interface Exposure {
  state: MeasureState;
  total: number;
  value: number | null;
  assessed: number;
  inherent: Matrix;
  residual: Matrix;
  severe: Bucket;
  review: RiskReview;
}
export interface EvidenceHealth {
  state: MeasureState;
  total: number;
  value: number | null;
  segments: Record<"Fresh" | "Due soon" | "Stale" | "Missing", Bucket>;
  coverage: { state: MeasureState; total: number; value: number | null; covered: Bucket; missing: Bucket };
}
export interface Milestone {
  label: string;
  date: string;
  days: number;
  state: "past" | "today" | "upcoming";
  count?: number;
}
export type AuditTimeline =
  | { state: "none" | "undated"; open: number; undated: Bucket }
  | {
      state: "scheduled";
      open: number;
      next: { id: string; title: string; date: string; days: number; overdue: boolean; scope: string };
      requests: { total: number; accepted: Bucket; outstanding: Bucket; late: Bucket; returned: Bucket };
      milestones: Milestone[];
      undated: Bucket;
      later: { id: string; title: string; date: string; days: number }[];
    };
export interface CheckOutcomes {
  state: MeasureState;
  ranAt: string;
  total: number;
  ran: number;
  counts: Record<"Passed" | "Failed" | "Error" | "Not run", number>;
  allClear: boolean;
  segments: Record<"Passed" | "Failed" | "Error" | "Not run", Bucket>;
}
export interface ActionState {
  state: "ok" | "unavailable";
  open: number | null;
  overdue: Bucket;
  undated: Bucket;
}
export interface Priority {
  id: string;
  kind: string;
  recordId: string;
  title: string;
  impact: string;
  owner: string;
  deadline: string;
  deadlineState: "overdue" | "soon" | "scheduled" | "none";
  action: string;
  score: number;
  weight: number;
  audit?: boolean;
}
export interface TrendPoint {
  date: string;
  readiness: number | null;
  operations: number | null;
  evidenceFresh: number | null;
  severeRisks: number | null;
  risksToReview: number | null;
  openActions: number | null;
  overdueActions: number | null;
}
export interface Trend {
  state: "ok" | "insufficient" | "no-data";
  since: string | null;
  points: TrendPoint[];
  change: Record<"readiness" | "operations" | "evidenceFresh" | "severeRisks", number | null>;
  /** False when the server could not save today's observation. Absent in the sample workspace. */
  recorded?: boolean;
}
export interface Velocity {
  state: MeasureState;
  weeks: { week: string; tests: number; uploads: number }[];
}
export interface ExecutiveOverview {
  version: 1;
  generatedAt: string;
  today: string;
  readiness: Readiness;
  operations: Operations;
  exposure: Exposure;
  evidence: EvidenceHealth;
  audit: AuditTimeline;
  checks: CheckOutcomes;
  actions: ActionState;
  priorities: { total: number; top: Priority[]; queue: { count: number; records: Priority[]; truncated: boolean } };
  velocity: Velocity;
  trend: Trend;
  unavailable: string[];
}
export interface HistoryEntry {
  date: string;
  values: Partial<Record<keyof Omit<TrendPoint, "date">, number | null>>;
}
export interface OverviewInput {
  now?: number;
  controls?: Row[];
  tests?: Row[];
  risks?: Row[];
  actions?: Row[];
  evidence?: Row[];
  mapping?: Row[];
  frameworks?: Row[];
  baseline?: { rows: { requirement: string; status: string; controls: { id: string }[] }[] } | null;
  audits?: Row[];
  requests?: Row[];
  snapshot?: Row | null;
  catalog?: { id: string; label: string; collector?: string }[];
  history?: HistoryEntry[];
}
export const LEVELS: string[];
export const DRILL_LIMIT: number;
export const TREND_DAYS: number;
export function riskBand(score: number): MatrixCell["band"] | null;
export function buildExecutiveOverview(input: OverviewInput): ExecutiveOverview;
export function observation(overview: ExecutiveOverview): HistoryEntry["values"];
export function trend(history: HistoryEntry[], today: string): Trend;
