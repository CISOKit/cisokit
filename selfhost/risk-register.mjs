/**
 * Calculate illustrative risk scores and synchronize mitigation actions.
 * The API authorizes writes and supplies the transaction. Once the review
 * date passes, an otherwise complete acceptance expires even with approval.
 */
import { levels } from "./model.mjs";

// Completing a POAM item is a deliberate decision. Editing the score or
// review date must not reopen it. A new mitigation plan can start another item.
export function needsTreatmentAction(risk, previous) {
  return risk.Response === "Mitigate" &&
    (previous?.Response !== "Mitigate" || previous.Treatment !== risk.Treatment);
}

// Approval belongs to one revision. Saving any change requires a fresh decision.
export function acceptanceStatus(risk, today = new Date().toISOString().slice(0,10)) {
  if (risk.Response !== "Accept") return null;
  if (!risk.Owner || !risk.Treatment || !risk["Review date"]) return "Incomplete";
  if (risk["Review date"] < today) return "Expired";
  if (risk.acceptedBy) return "Approved";
  return "Pending";
}

// Illustrative five by five calibration shared with the register's heatmap.
export function riskAssessment(row) {
  const score = (likelihood, impact) => {
    const x = levels.indexOf(likelihood) + 1, y = levels.indexOf(impact) + 1;
    return x && y ? x * y : null;
  };
  return {
    inherentScore: score(row.Likelihood, row.Impact),
    residualScore: score(row["Residual likelihood"], row["Residual impact"]),
    acceptance: acceptanceStatus(row),
  };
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
    if (next.Owner === previous.Owner) next.Owner = risk.Owner;
    if (next["Due date"] === previous["Review date"]) next["Due date"] = risk["Review date"];
    if (next.Owner === current.Owner && next["Due date"] === current["Due date"]) return;
    await store.put("history", {kind:"actions", previous:current});
    actionId = await store.put("actions", next, existing);
    action = "update";
  } else if (newPlan) {
    actionId = await store.put("actions", {risk:id, title:risk.Treatment, Owner:risk.Owner,
      Status:"Open", "Due date":risk["Review date"]});
    risk.treatmentAction = actionId;
    action = "create";
  } else return;
  await store.put("events", {title:"Risk treatment", kind:"actions", action, record:actionId, risk:id, actor});
}
