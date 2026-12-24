/**
 * Pure risk-scoring helpers shared by the heatmap, the level chart and the
 * treatment plan. The 5 by 5 likelihood times impact matrix is illustrative
 * calibration only. Production scoring weights never ship in this package.
 */
import { makeRiskDedupKey } from "@/lib/risk-register-dedup";
import type { RiskRegisterItem } from "@/hooks/use-risk-register";

/** Scale labels from lowest to highest. */
export const RISK_SCALE = ["Very Low", "Low", "Medium", "High", "Very High"] as const;
export type RiskScaleLabel = (typeof RISK_SCALE)[number];

export const RISK_LEVELS = ["Critical", "High", "Medium", "Low"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

/** Inclusive score range for each level, used by legends and tests. */
export const RISK_LEVEL_RANGES: Record<RiskLevel, [number, number]> = {
  Low: [1, 5],
  Medium: [6, 11],
  High: [12, 19],
  Critical: [20, 25],
};

const LIKELIHOOD_SCORES: Record<string, number> = {
  "Very Low": 1,
  Low: 2,
  Medium: 3,
  High: 4,
  "Very High": 5,
};
const IMPACT_SCORES: Record<string, number> = LIKELIHOOD_SCORES;

export function dedupeRiskRows(items: RiskRegisterItem[]): RiskRegisterItem[] {
  const seen = new Set<string>();

  return items.filter((item) => {
    const key = makeRiskDedupKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Position of a scale label from 1 to 5. Unknown labels read as Medium (3). */
export function scaleValue(label: string | null | undefined): number {
  return LIKELIHOOD_SCORES[label ?? ""] ?? 3;
}

/** True when the label is one of the five scale values. */
export function isScaleLabel(label: string | null | undefined): label is RiskScaleLabel {
  return !!label && Object.hasOwn(LIKELIHOOD_SCORES, label);
}

export function riskScore(likelihood: string, impact: string): number {
  return (LIKELIHOOD_SCORES[likelihood] ?? 3) * (IMPACT_SCORES[impact] ?? 3);
}

export function riskLevel(score: number): RiskLevel {
  if (score >= 20) return "Critical";
  if (score >= 12) return "High";
  if (score >= 6) return "Medium";
  return "Low";
}

export function isReviewOverdue(risk: RiskRegisterItem): boolean {
  return !!(
    risk.review_date &&
    new Date(risk.review_date) < new Date() &&
    risk.status !== "closed" &&
    risk.status !== "mitigated"
  );
}

/** A register row as stored by the self-hosted API (field names are labels). */
export type RegisterRow = Record<string, string | undefined>;

export interface ScoredRisk {
  inherent: number;
  inherentLevel: RiskLevel;
  /** Null until both residual fields are set. */
  residual: number | null;
  residualLevel: RiskLevel | null;
  /** Points removed by treatment. Null when residual is unknown. */
  reduction: number | null;
  /** Share of the inherent score removed, from 0 to 100. */
  reductionPercent: number | null;
  /** Residual scored higher than inherent, which usually means a data entry error. */
  residualAboveInherent: boolean;
}

export function scoreRisk(row: RegisterRow): ScoredRisk {
  const inherent = riskScore(row.Likelihood ?? "", row.Impact ?? "");
  const hasResidual = isScaleLabel(row["Residual likelihood"]) && isScaleLabel(row["Residual impact"]);
  const residual = hasResidual
    ? riskScore(row["Residual likelihood"] as string, row["Residual impact"] as string)
    : null;
  const reduction = residual === null ? null : inherent - residual;
  return {
    inherent,
    inherentLevel: riskLevel(inherent),
    residual,
    residualLevel: residual === null ? null : riskLevel(residual),
    reduction,
    reductionPercent:
      reduction === null ? null : Math.round((Math.max(reduction, 0) / inherent) * 100),
    residualAboveInherent: residual !== null && residual > inherent,
  };
}

/**
 * Counts risks per level, highest level first, for the level chart.
 * In residual mode, rows without a residual score are left out and reported
 * in `unassessed` so a chart never silently treats them as Medium.
 */
export function summarizeLevels(
  rows: RegisterRow[],
  mode: "inherent" | "residual",
): { counts: Record<RiskLevel, number>; unassessed: number } {
  const counts: Record<RiskLevel, number> = { Critical: 0, High: 0, Medium: 0, Low: 0 };
  let unassessed = 0;
  for (const row of rows) {
    const scored = scoreRisk(row);
    const level = mode === "inherent" ? scored.inherentLevel : scored.residualLevel;
    if (level) counts[level] += 1;
    else unassessed += 1;
  }
  return { counts, unassessed };
}

export interface TreatmentProgress {
  total: number;
  open: number;
  closed: number;
  overdue: number;
  /** Closed share from 0 to 100. Zero when there are no linked actions. */
  percent: number;
}

const CLOSED_STATES = new Set(["closed", "done", "complete", "completed", "verified"]);

export function isActionClosed(action: RegisterRow): boolean {
  return CLOSED_STATES.has((action.Status ?? "").trim().toLowerCase());
}

/**
 * Plan of action and milestones (POAM) progress for one risk.
 * `today` is a YYYY-MM-DD day so tests and the UI agree on what is overdue.
 */
export function treatmentProgress(
  riskId: string,
  actions: RegisterRow[],
  today: string = new Date().toISOString().slice(0, 10),
): TreatmentProgress {
  const linked = actions.filter((a) => a.risk === riskId);
  const closed = linked.filter(isActionClosed).length;
  const overdue = linked.filter((a) => {
    const due = a["Due date"];
    return !isActionClosed(a) && !!due && due.slice(0, 10) < today;
  }).length;
  return {
    total: linked.length,
    open: linked.length - closed,
    closed,
    overdue,
    percent: linked.length ? Math.round((closed / linked.length) * 100) : 0,
  };
}
