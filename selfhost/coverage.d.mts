type Row = Record<string, string>;
export const DEFAULT_CADENCE_DAYS: number;
export function cadenceDays(control: Row | undefined, fallback?: number): number;
export function freshness(updated: string, days: number, now?: number): "Fresh" | "Due soon" | "Stale";
export function needsReviewDate(row: Row, today: string): boolean;
type TestRecord = { time: number; result: string };
export function latestTests(tests: Row[]): Map<string, TestRecord>;
export function testHealth(control: Row, latest?: TestRecord, now?: number): {
  time: number; result?: string; tested: boolean; passed: boolean; reason: string;
};
export interface CoverageRow {
  requirement: string;
  status: "Covered" | "Partial" | "Gap";
  controls: { id: string; title: string; tested?: boolean; ready: boolean; reason: string }[];
}
export function coverage(input: {
  requirements?: string[];
  controls?: Row[];
  crosswalk?: Row[];
  evidence?: Row[];
  mapping?: Row[];
  exceptions?: Row[];
  tests?: Row[];
  now?: number;
}): {
  rows: CoverageRow[];
  totals: Record<"Covered" | "Partial" | "Gap", number>;
  freshness: Record<"Fresh" | "Due soon" | "Stale", number>;
  controls: { id: string; title: string; testResult?: string; tested: boolean; ready: boolean; reason: string; requirements: number }[];
};
export function frameworkRows(rows: CoverageRow[]): (CoverageRow & { library: string; ref: string })[];
export const frameworkExamples: { library: string; ref: string; requirement: string }[];

export function snapshotResults(checks?: Record<string, { result: string; detail: string }>,
  catalog?: { id: string; label: string; collector: string }[]):
  { id: string; label: string; collector: string; result: string; detail: string }[];
export function summarizeChecks(checks: { result: string; detail?: string }[]): {
  title: string;
  status: "Operational" | "Degraded" | "Unknown";
  counts: Record<"passed" | "failed" | "errored" | "skipped" | "unavailable", number>;
};
