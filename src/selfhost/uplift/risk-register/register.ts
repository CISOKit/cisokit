/**
 * Pure helpers for the enterprise Risk Register: labels, filters, the
 * remediation queue and client side form checks. The API derives lifecycle,
 * review and remediation counts. These helpers read those values and never
 * substitute a middle value for a missing residual assessment.
 */
import { choices } from "../../../../selfhost/model.mjs";

export type Row = Record<string, any>;

export const CATEGORIES: string[] = choices.Category;
export const TIERS: string[] = choices["Risk tier"];
export const PRIORITIES: string[] = choices.Priority;
export const SOURCES: string[] = choices["Risk source"];
export const FREQUENCIES: string[] = choices["Review frequency"];
export const RESPONSES: string[] = choices.Response;
export const SCALE = ["Very Low", "Low", "Medium", "High", "Very High"] as const;

const DAY = 86400000;
export const todayIso = () => new Date().toISOString().slice(0, 10);
export const isClosedStatus = (status?: string) => /^(done|closed|complete|completed|resolved)$/i.test(String(status || "").trim());
export const validDay = (value?: string) => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

/** Splits a comma separated ID field. */
export const idList = (value?: string) => String(value || "").split(",").map(s => s.trim()).filter(Boolean);

/** Residual score only when both residual dimensions use the five point scale. */
export function residualOf(risk: Row): number | null {
  const x = SCALE.indexOf(risk["Residual likelihood"]) + 1, y = SCALE.indexOf(risk["Residual impact"]) + 1;
  return x && y ? x * y : null;
}

/** Lifecycle from the API, with a fallback for rows saved by an older server. */
export function lifecycleOf(risk: Row): string {
  if (typeof risk.lifecycle === "string" && risk.lifecycle) return risk.lifecycle;
  if (risk.closedAt) return "Closed";
  return risk.Response ? risk.Response : "Identified";
}

/**
 * The single status pill for a register row. Open risks keep the earlier labels
 * (acceptance, review overdue, response) so saved views keep matching.
 */
export function riskStatusLabel(risk: Row, today = todayIso()): string {
  if (risk.closedAt) return "Closed";
  if (risk.acceptance) return risk.acceptance;
  if (risk["Review date"] && risk["Review date"] < today) return "Review overdue";
  const lifecycle = lifecycleOf(risk);
  if (["Transferred", "Avoided"].includes(lifecycle)) return lifecycle;
  return risk.Response || "Open";
}

/** Review timing label, from the API when present. */
export function reviewStateOf(risk: Row, today = todayIso()): string {
  if (risk.closedAt) return "Closed";
  if (typeof risk.reviewState === "string") return risk.reviewState;
  const date = risk["Review date"];
  if (!validDay(date)) return "Not scheduled";
  if (date < today) return "Overdue";
  return Date.parse(date) - Date.parse(today) <= 30 * DAY ? "Due soon" : "Scheduled";
}

export interface RemediationRow {
  id: string;
  title: string;
  owner: string;
  due: string;
  source: string;
  state: "Open" | "Overdue" | "Awaiting verification" | "Verified";
  risk?: Row;
  action: Row;
}

/** Where a remediation action came from. Matches the server labels. */
export function sourceOf(action: Row): string {
  if (action.risk) return "Risk treatment";
  if (action.access) return "Access review";
  if (action.control) return "Control test";
  if (action.evidence || action.expiredObject) return "Evidence";
  if (action.reminder) return "Reminder";
  return "Manual";
}

/** Verification state for one action. */
export function verificationOf(action: Row, today = todayIso()): RemediationRow["state"] {
  if (!isClosedStatus(action.Status)) return validDay(action["Due date"]) && action["Due date"] < today ? "Overdue" : "Open";
  return action.verifiedAt ? "Verified" : "Awaiting verification";
}

const STATE_ORDER: RemediationRow["state"][] = ["Overdue", "Awaiting verification", "Open", "Verified"];

/**
 * One queue for every remediation action: owner, deadline, source, verification
 * and closure. Overdue work first, then work awaiting verification.
 */
export function remediationQueue(actions: Row[], risks: Row[], today = todayIso()): RemediationRow[] {
  const byId = new Map(risks.map(r => [r.id, r]));
  return actions.map(action => ({
    id: action.id, title: action.title || "Untitled action", owner: action.Owner || "", due: action["Due date"] || "",
    source: sourceOf(action), state: verificationOf(action, today), risk: action.risk ? byId.get(action.risk) : undefined, action,
  })).sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) ||
    (a.due || "9999").localeCompare(b.due || "9999") || a.title.localeCompare(b.title));
}

export function queueCounts(rows: RemediationRow[]) {
  const count = (state: RemediationRow["state"]) => rows.filter(r => r.state === state).length;
  return { open: count("Open") + count("Overdue"), overdue: count("Overdue"), awaiting: count("Awaiting verification"), verified: count("Verified") };
}

/** Descendants grouped under each parent, for the hierarchy view. */
export function childrenOf(id: string, risks: Row[]): Row[] {
  return risks.filter(r => r["Parent risk"] === id);
}

/** Ancestors nearest first. Stops at a loop. */
export function ancestorsOf(risk: Row, risks: Row[]): Row[] {
  const byId = new Map(risks.map(r => [r.id, r]));
  const chain: Row[] = [];
  const seen = new Set([risk.id]);
  let next = risk["Parent risk"];
  while (next && !seen.has(next) && byId.has(next)) {
    seen.add(next);
    const parent = byId.get(next)!;
    chain.push(parent);
    next = parent["Parent risk"];
  }
  return chain;
}

/** Parents a risk may choose: not itself, not a descendant, and on a broader tier when both tiers are set. */
export function parentOptions(risk: Row, tier: string, risks: Row[]): Row[] {
  const blocked = new Set<string>(risk.id ? [risk.id] : []);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of risks) if (r["Parent risk"] && blocked.has(r["Parent risk"]) && !blocked.has(r.id)) { blocked.add(r.id); grew = true; }
  }
  const own = TIERS.indexOf(tier);
  return risks.filter(r => !blocked.has(r.id) && !r.closedAt &&
    (own < 0 || TIERS.indexOf(r["Risk tier"]) < 0 || TIERS.indexOf(r["Risk tier"]) > own));
}

/** Form checks the API repeats. Returns the first message, or null. */
export function formProblem(data: Record<string, string>): string | null {
  if (!data.title?.trim()) return "Enter a title.";
  if (!SCALE.includes(data.Likelihood as typeof SCALE[number]) || !SCALE.includes(data.Impact as typeof SCALE[number]))
    return "Choose an inherent likelihood and impact.";
  if (!!data["Residual likelihood"] !== !!data["Residual impact"])
    return "Choose both residual values, or leave both unassessed.";
  if (data.Response === "Mitigate" && !data.Treatment?.trim()) return "Describe the mitigation plan in Treatment.";
  for (const field of ["Review date", "Remediation due date", "Acceptance expiry"])
    if (data[field] && !validDay(data[field])) return "Enter " + field.toLowerCase() + " as a valid date.";
  if (data.Response === "Accept" && !(data["Acceptance rationale"] || data.Treatment)?.trim())
    return "Explain why the risk is acceptable in Acceptance rationale.";
  if (data.Response === "Transfer" && !data["Transferred to"]?.trim())
    return "Enter who the risk is transferred to.";
  return null;
}

/** Filter facets for the register table. */
export const riskFacets = {
  lifecycle: (r: Row) => [lifecycleOf(r)],
  category: (r: Row) => [r.Category || "Not set"],
  tier: (r: Row) => [r["Risk tier"] || "Not set"],
  priority: (r: Row) => [r.Priority || "Not set"],
  response: (r: Row) => [r.Response || "Not set"],
  residual: (r: Row) => [residualOf(r) === null ? "Unassessed" : "Assessed"],
};

/** Server CSV export for every risk or only the listed IDs. */
export function exportHref(ids?: string[]): string {
  return "/api/risks/export.csv" + (ids?.length ? "?ids=" + encodeURIComponent(ids.join(",")) : "");
}

export const LIFECYCLE_HELP: Record<string, string> = {
  Identified: "Choose a response to start treatment.",
  "In treatment": "Remediation is under way.",
  "Treatment complete": "Every remediation action is closed. Verify them, record the residual assessment and close the risk.",
  "Acceptance incomplete": "Enter an owner, an acceptance rationale and an expiry.",
  "Acceptance pending": "An administrator other than the owner approves the acceptance.",
  Accepted: "Accepted until the expiry date. Review it before then.",
  "Acceptance expired": "Reassess the risk and request a new approval.",
  "Transfer in progress": "Record completion once the agreement or cover is in place.",
  Transferred: "The transfer is complete. Close the risk when no residual exposure remains.",
  "Avoidance in progress": "Record completion once the activity has stopped.",
  Avoided: "The activity has stopped. Close the risk.",
  Closed: "Closed. Reopen it if the exposure returns.",
};
