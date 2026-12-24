type Row = Record<string, string>;
export const DEFAULT_CADENCE_DAYS: number;
export function cadenceDays(control: Row | undefined): number;
export function freshness(updated: string, days: number, now?: number): "Fresh" | "Due soon" | "Stale";
export interface CoverageRow {
  requirement: string;
  status: "Covered" | "Partial" | "Gap";
  controls: { id: string; title: string; ready: boolean; reason: string }[];
}
export function coverage(input: {
  requirements?: string[];
  controls?: Row[];
  crosswalk?: Row[];
  evidence?: Row[];
  mapping?: Row[];
  exceptions?: Row[];
  now?: number;
}): {
  rows: CoverageRow[];
  totals: Record<"Covered" | "Partial" | "Gap", number>;
  freshness: Record<"Fresh" | "Due soon" | "Stale", number>;
  controls: { id: string; title: string; ready: boolean; reason: string; requirements: number }[];
};
export function frameworkRows(rows: CoverageRow[]): (CoverageRow & { library: string; ref: string })[];
export const frameworkExamples: { library: string; ref: string; requirement: string }[];
