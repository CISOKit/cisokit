/**
 * Calculate illustrative risk scores, derive the risk lifecycle and
 * synchronize mitigation actions. The API authorizes writes and supplies the
 * transaction. Once the acceptance expiry passes, an otherwise complete
 * acceptance expires even with approval.
 *
 * Shared core: keep this module free of persistence and identity imports.
 */
import { choices, levels } from "./model.mjs";

// Classification and schedule options, registered in the model as optional choices.
export const RISK_CATEGORIES = choices.Category;
// Hierarchy from the most specific record to the broadest. A parent must sit on a broader tier.
export const RISK_TIERS = choices["Risk tier"];
export const RISK_PRIORITIES = choices.Priority;
export const RISK_SOURCES = choices["Risk source"];
export const REVIEW_FREQUENCIES = choices["Review frequency"];
const FREQUENCY_MONTHS = { Monthly: 1, Quarterly: 3, Semiannual: 6, Annual: 12 };

// Keys the risk routes set. The generic form never supplies them.
export const lifecycleKeys = ["reviews", "lastReviewedAt", "lastReviewedBy", "closures", "createdBy"];
export const completionKeys = ["completedAt", "completedBy", "completionNote", "completedResponse"];
export const closureKeys = ["closedAt", "closedBy", "closureReason"];
export const actionLifecycleKeys = ["closedAt", "closedBy", "closureNote", "verifiedAt", "verifiedBy",
  "verificationNote", "verificationLog", "createdBy"];

export const DUE_SOON_DAYS = 30;
const DAY = 86400000;
const today = () => new Date().toISOString().slice(0, 10);
export const isActionClosed = status => /^(done|closed|complete|completed|resolved)$/i.test(String(status || "").trim());

export function validDay(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

// Completing a POAM item is a deliberate decision. Editing the score or
// review date must not reopen it. A new mitigation plan can start another item.
export function needsTreatmentAction(risk, previous) {
  return risk.Response === "Mitigate" &&
    (previous?.Response !== "Mitigate" || previous.Treatment !== risk.Treatment);
}

/** The written reason for an acceptance. Records saved before the dedicated field use Treatment. */
export const acceptanceRationale = risk => risk["Acceptance rationale"] || risk.Treatment || "";
/** The last day an acceptance holds. Records saved before the dedicated field use the review date. */
export const acceptanceExpiry = risk => risk["Acceptance expiry"] || risk["Review date"] || "";

// Approval belongs to one revision. Saving any change requires a fresh decision.
export function acceptanceStatus(risk, day = today()) {
  if (risk.Response !== "Accept") return null;
  if (!risk.Owner || !acceptanceRationale(risk) || !acceptanceExpiry(risk)) return "Incomplete";
  if (acceptanceExpiry(risk) < day) return "Expired";
  if (risk.acceptedBy) return "Approved";
  return "Pending";
}

/** True when the actor is the named risk owner, compared without case or spacing. */
export const ownsRisk = (risk, actor) => !!actor && !!risk.Owner &&
  risk.Owner.trim().toLowerCase() === String(actor).trim().toLowerCase();

/** Remediation deadline, independent of the review schedule. Older records fall back to the review date. */
export const remediationDeadline = risk => risk["Remediation due date"] || risk["Review date"] || "";
/** Who delivers the treatment. Defaults to the risk owner. */
export const treatmentOwner = risk => risk["Treatment owner"] || risk.Owner || "";

const score = (likelihood, impact) => {
  // Unknown or missing labels stay unscored. Never substitute a middle value.
  const x = levels.indexOf(likelihood) + 1, y = levels.indexOf(impact) + 1;
  return x && y ? x * y : null;
};
export const scoreLevel = value => value === null || value === undefined ? null :
  value >= 20 ? "Critical" : value >= 12 ? "High" : value >= 6 ? "Medium" : "Low";

/** Review timing for an open risk: Overdue, Due soon, Scheduled or Not scheduled. Null once closed. */
export function reviewState(risk, day = today()) {
  if (risk.closedAt) return null;
  const date = risk["Review date"];
  if (!validDay(date)) return "Not scheduled";
  if (date < day) return "Overdue";
  return Date.parse(date) - Date.parse(day) <= DUE_SOON_DAYS * DAY ? "Due soon" : "Scheduled";
}

/** Adds the cadence to a day, clamping to the end of shorter months. */
export function nextReviewDate(from, frequency) {
  const months = FREQUENCY_MONTHS[frequency];
  if (!months || !validDay(from)) return null;
  const [y, m, d] = from.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/**
 * One lifecycle label per risk, from the recorded decisions only:
 * Identified, In treatment, Treatment complete, Acceptance incomplete, Acceptance pending,
 * Accepted, Acceptance expired, Transfer in progress, Transferred, Avoidance in progress,
 * Avoided or Closed.
 */
export function lifecycleStatus(risk, actions = [], day = today()) {
  if (risk.closedAt) return "Closed";
  switch (risk.Response) {
    case "Mitigate": {
      const linked = actions.filter(a => a.risk === risk.id);
      return linked.length && linked.every(a => isActionClosed(a.Status)) ? "Treatment complete" : "In treatment";
    }
    case "Accept":
      return {Incomplete:"Acceptance incomplete", Pending:"Acceptance pending", Approved:"Accepted",
        Expired:"Acceptance expired"}[acceptanceStatus(risk, day)];
    case "Transfer": return risk.completedAt ? "Transferred" : "Transfer in progress";
    case "Avoid": return risk.completedAt ? "Avoided" : "Avoidance in progress";
    default: return "Identified";
  }
}

/** Where a remediation action came from. */
export function actionSource(action) {
  if (action.risk) return "Risk treatment";
  if (action.access) return "Access review";
  if (action.control) return "Control test";
  if (action.evidence || action.expiredObject) return "Evidence";
  if (action.reminder) return "Reminder";
  return "Manual";
}

/** Verification state for a remediation action: Open, Awaiting verification or Verified. */
export function verificationState(action) {
  if (!isActionClosed(action.Status)) return "Open";
  return action.verifiedAt ? "Verified" : "Awaiting verification";
}

// Illustrative five by five calibration shared with the register's heatmap.
export function riskAssessment(row, actions = [], day = today()) {
  const inherentScore = score(row.Likelihood, row.Impact);
  const residualScore = score(row["Residual likelihood"], row["Residual impact"]);
  const linked = actions.filter(a => a.risk === row.id);
  const open = linked.filter(a => !isActionClosed(a.Status));
  return {
    inherentScore,
    residualScore,
    inherentLevel: scoreLevel(inherentScore),
    residualLevel: scoreLevel(residualScore),
    residualAssessed: residualScore !== null,
    acceptance: acceptanceStatus(row, day),
    lifecycle: lifecycleStatus(row, actions, day),
    reviewState: reviewState(row, day),
    remediation: {
      total: linked.length,
      open: open.length,
      overdue: open.filter(a => validDay(a["Due date"]) && a["Due date"] < day).length,
      awaitingVerification: linked.filter(a => verificationState(a) === "Awaiting verification").length,
    },
  };
}

/** Normalizes comma separated record IDs. Returns null when any entry is unknown. */
export function linkedIds(value, records, limit = 100) {
  if (!value) return "";
  const known = new Set(records.map(r => r.id));
  const ids = [...new Set(String(value).split(",").map(s => s.trim()).filter(Boolean))];
  if (ids.length > limit || ids.some(id => !known.has(id))) return null;
  return ids.join(", ");
}

/** Ancestors of a risk, nearest first. Stops at a cycle so callers can reject it. */
export function ancestors(id, parentId, risks) {
  const byId = new Map(risks.map(r => [r.id, r]));
  const chain = [];
  const seen = new Set([id]);
  let next = parentId;
  while (next) {
    if (seen.has(next)) return { chain, cycle: true };
    seen.add(next);
    const parent = byId.get(next);
    if (!parent) return { chain, missing: next };
    chain.push(parent);
    next = parent["Parent risk"];
  }
  return { chain, cycle: false };
}

const problem = (code, message) => ({ code, message });

/**
 * Validates the structured risk fields that the generic checks do not cover and
 * normalizes linked evidence. Mutates data. Returns a problem or null.
 */
export function validateRisk(data, { id, risks = [], evidence = [] } = {}) {
  for (const field of ["Remediation due date", "Acceptance expiry"])
    if (data[field] && !validDay(data[field])) return problem("invalid-date", "Enter " + field.toLowerCase() + " as a valid date.");
  if (data["Parent risk"]) {
    if (data["Parent risk"] === id) return problem("invalid-parent", "A risk cannot be its own parent.");
    const { chain, cycle, missing } = ancestors(id || "", data["Parent risk"], risks);
    if (missing) return problem("invalid-parent", "Choose a parent risk from this register.");
    if (cycle || (id && chain.some(r => r.id === id))) return problem("invalid-parent", "That parent would create a loop in the hierarchy.");
    if (chain.length > 4) return problem("invalid-parent", "Keep the hierarchy to five levels or fewer.");
    const parent = chain[0];
    const own = RISK_TIERS.indexOf(data["Risk tier"]), above = RISK_TIERS.indexOf(parent?.["Risk tier"]);
    if (own >= 0 && above >= 0 && above <= own)
      return problem("invalid-parent", "Choose a parent on a broader tier than " + data["Risk tier"] + ".");
  }
  if (data["Linked evidence"]) {
    const current = evidence.filter(e => !e.archivedAt && !e.supersededBy);
    const normalized = linkedIds(data["Linked evidence"], current);
    if (normalized === null) return problem("invalid-evidence", "Link current evidence records only.");
    data["Linked evidence"] = normalized;
  }
  return null;
}

/**
 * Carries the decisions recorded through the lifecycle routes across a generic edit.
 * Review and closure history always carry. A completed transfer or avoidance only
 * carries while the response and counterparty stay the same.
 */
export function carryLifecycle(data, previous) {
  if (!previous) return data;
  for (const key of lifecycleKeys) if (key in previous) data[key] = previous[key];
  const sameDecision = previous.Response === data.Response &&
    (previous["Transferred to"] || "") === (data["Transferred to"] || "");
  if (sameDecision) for (const key of completionKeys) if (key in previous) data[key] = previous[key];
  return data;
}

/**
 * Records who closed an action edited through the generic form, and clears closure
 * and verification when it reopens. The dedicated routes record notes as well.
 */
export function stampActionLifecycle(data, previous, actor, at = new Date().toISOString()) {
  for (const key of actionLifecycleKeys) if (previous && key in previous) data[key] = previous[key];
  const was = !!previous && isActionClosed(previous.Status), now = isActionClosed(data.Status);
  if (now && !was) {
    data.closedAt = at;
    data.closedBy = actor;
    for (const key of ["closureNote", "verifiedAt", "verifiedBy", "verificationNote"]) delete data[key];
  }
  if (!now && was) for (const key of ["closedAt", "closedBy", "closureNote", "verifiedAt", "verifiedBy", "verificationNote"]) delete data[key];
  if (!previous && actor) data.createdBy = actor;
  return data;
}

/** Reasons a risk cannot close yet. Empty when closure is allowed. */
export function closureBlockers(risk, { actions = [], risks = [] } = {}) {
  const blockers = [];
  if (risk.closedAt) blockers.push("This risk is already closed.");
  const linked = actions.filter(a => a.risk === risk.id);
  const open = linked.filter(a => !isActionClosed(a.Status)).length;
  if (open) blockers.push("Close the " + open + " open remediation action" + (open === 1 ? "" : "s") + " first.");
  const waiting = linked.filter(a => verificationState(a) === "Awaiting verification").length;
  if (waiting) blockers.push("Verify the " + waiting + " closed remediation action" + (waiting === 1 ? "" : "s") + " first.");
  if (["Transfer", "Avoid"].includes(risk.Response) && !risk.completedAt)
    blockers.push("Record completion of the " + (risk.Response === "Transfer" ? "transfer" : "avoidance") + " first.");
  if (risk.Response === "Mitigate" && score(risk["Residual likelihood"], risk["Residual impact"]) === null)
    blockers.push("Record the residual assessment before closing a mitigated risk.");
  const children = risks.filter(r => r["Parent risk"] === risk.id && !r.closedAt).length;
  if (children) blockers.push("Close the " + children + " open child risk" + (children === 1 ? "" : "s") + " first.");
  return blockers;
}

/** Reasons a transfer or avoidance cannot be recorded as complete. */
export function completionBlockers(risk) {
  if (risk.closedAt) return ["This risk is closed. Reopen it first."];
  if (!["Transfer", "Avoid"].includes(risk.Response)) return ["Only a transfer or avoidance response can be completed."];
  if (risk.completedAt) return ["Completion is already recorded."];
  if (risk.Response === "Transfer" && !risk["Transferred to"]) return ["Enter who the risk is transferred to first."];
  if (!risk.Treatment) return ["Describe the " + (risk.Response === "Transfer" ? "transfer arrangement" : "activity you stopped") + " in Treatment first."];
  return [];
}

/** Field level differences between two stored revisions, for the history timeline. */
export function revisionChanges(before = {}, after = {}, fields = []) {
  return fields.filter(f => (before[f] || "") !== (after[f] || ""))
    .map(field => ({ field, from: before[field] || "", to: after[field] || "" }));
}

// The API calls this inside the risk write transaction. Keep deliberate POAM
// overrides and completed actions intact when the risk owner or date changes.
export async function syncTreatment(store, id, risk, previous, actor) {
  if (risk.Response !== "Mitigate") return;
  const newPlan = needsTreatmentAction(risk, previous);
  // Earlier exports have only the reverse link. Resolve by title once, then
  // follow the action ID even when its owner renames the milestone.
  const pinned = !newPlan && previous.treatmentAction;
  const matches = a => a?.risk === id && (pinned ? a.id === pinned :
    a.Status === "Open" && a.title === risk.Treatment);
  const candidate = pinned ? {id:pinned} : (await store.list("actions")).find(matches);
  const current = candidate && await store.lockRecord("actions", candidate.id);
  let actionId, action;
  if (matches(current)) {
    const {id: existing, ...next} = current;
    risk.treatmentAction = existing;
    if (newPlan || current.Status !== "Open") return;
    if (next.Owner === treatmentOwner(previous)) next.Owner = treatmentOwner(risk);
    if (next["Due date"] === remediationDeadline(previous)) next["Due date"] = remediationDeadline(risk);
    if (next.Owner === current.Owner && next["Due date"] === current["Due date"]) return;
    await store.put("history", {kind:"actions", previous:current});
    actionId = await store.put("actions", next, existing);
    action = "update";
  } else if (newPlan) {
    actionId = await store.put("actions", {risk:id, title:risk.Treatment, Owner:treatmentOwner(risk),
      Status:"Open", "Due date":remediationDeadline(risk), ...(actor ? {createdBy:actor} : {})});
    risk.treatmentAction = actionId;
    action = "create";
  } else return;
  await store.put("events", {title:"Risk treatment", kind:"actions", action, record:actionId, risk:id, actor});
}
