export interface ReportPeriod {
  key: string;
  type: "month" | "quarter";
  label: string;
  start: string;
  end: string;
}
export interface ReportMetric {
  key: string;
  label: string;
  unit: string;
  better: "up" | "down" | "none";
}
export const GRACE_DAYS: number;
export const METRICS: ReportMetric[];
export const OUTCOMES: string[];
export function parsePeriod(key: unknown): ReportPeriod | null;
export function sealWindow(period: ReportPeriod | null, today: string): string | null;
export function periodKeys(day: string): { month: string; quarter: string };
export function sealablePeriods(today: string): ReportPeriod[];
export function comparePeriods(a: ReportPeriod, b: ReportPeriod): number;
export function formatMetric(metric: ReportMetric, value: number | null | undefined): string;
export function formatDelta(row: { delta?: number | null; from?: number | null; unit?: string } | null | undefined): string;
