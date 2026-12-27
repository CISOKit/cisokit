type Row = Record<string, unknown>;
export type ReviewState = "Adequate" | "Reviewed" | "Needs changes" | "Review outdated" | "Unreviewed";
export type FreshnessState = "Fresh" | "Due soon" | "Stale" | "Missing";
export const REVIEW_STATES: ReviewState[];
export const FRESHNESS_STATES: FreshnessState[];
export function previewKindFor(row: Row | undefined): "image" | "pdf" | null;
export function freshnessBasis(file: Row, controls?: Row[], mapping?: Row[]): {
  cadenceDays: number; basis: "evidence" | "control" | "default"; control?: string; startedAt: string | null;
};
export function lineageIds(vault: Row[], id: string): string[];
export function inventoryFields(vault: Row[], reviews: Row[], controls?: Row[], mapping?: Row[]): (row: Row) => {
  reviewState: ReviewState; previewKind: "image" | "pdf" | null; cadenceDays: number;
  freshnessBasis: "evidence" | "control" | "default"; basisControl: string | null; freshnessStart: string | null;
};
export function summarizeInventory(rows: Row[], now?: number): {
  total: number;
  freshness: Record<FreshnessState, number>;
  review: Record<ReviewState, number>;
  needsReview: number;
  previewable: number;
  locked: number;
  expiringSoon: number;
};
