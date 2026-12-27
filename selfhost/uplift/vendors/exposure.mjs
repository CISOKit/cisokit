/**
 * Vendor exposure, contract deadlines, decisions, findings and escalation.
 *
 * Pure rules shared by the vendor routes and the browser. No persistence or
 * identity imports. The exposure level is an illustrative, transparent sum of
 * the factors a reviewer recorded. It is not a calibrated score, and every
 * driver is returned so people can see exactly why a vendor sits where it does.
 */
import { levels } from "../../model.mjs";

export const TIERS = ["Critical", "High", "Medium", "Low"];
export const UNTIERED = "Not tiered";
export const DATA_SENSITIVITY = ["None", "Internal", "Confidential", "Restricted"];
export const SYSTEM_ACCESS = ["None", "Read only", "Read and write", "Privileged"];
export const REPLACEABILITY = ["Easy", "Moderate", "Hard"];
export const EXPOSURE_LEVELS = ["Low", "Moderate", "High", "Severe"];
export const UNASSESSED = "Not assessed";
export const SEVERITIES = ["Low", "Medium", "High", "Critical"];
export const FINDING_STATUSES = ["Open", "Remediating", "Resolved", "Accepted"];
export const FINDING_SOURCES = ["Questionnaire", "Contract review", "Evidence review", "Incident", "Monitoring", "Other"];
export const DECISIONS = ["Approved", "Approved with conditions", "Rejected"];
export const RENEWAL_OUTCOMES = ["Renewed", "Renegotiating", "Not renewing"];

export const LIMITS = { title: 200, text: 4000, short: 200, findings: 200, log: 100, noticeDays: 730, value: 1e12 };
export const NOTICE_SOON_DAYS = 30;
export const RENEWAL_SOON_DAYS = 90;
export const DEADLINE_WINDOW_DAYS = 120;
const DAY = 86400000;

export const today = () => new Date().toISOString().slice(0, 10);
export const validDay = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export const addDays = (day, days) => new Date(Date.parse(day + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY);
const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const optional = (value, max) => value === undefined || value === null || (typeof value === "string" && value.length <= max);
const clean = value => (typeof value === "string" ? value.trim() : "");
const problem = (code, message) => ({ error: { code, message } });

/* ---------------------------------------------------------------- */
/* Exposure                                                          */
/* ---------------------------------------------------------------- */

/** Validates an exposure profile. Empty choices stay empty so an unanswered factor is never guessed. */
export function normalizeExposure(input) {
  if (!input || typeof input !== "object") return problem("invalid-exposure", "Describe the data and access this vendor has.");
  const choice = (value, list) => value === undefined || value === null || value === "" ? "" : list.includes(value) ? value : null;
  const value = {
    dataSensitivity: choice(input.dataSensitivity, DATA_SENSITIVITY),
    systemAccess: choice(input.systemAccess, SYSTEM_ACCESS),
    replaceability: choice(input.replaceability, REPLACEABILITY),
    fourthParties: input.fourthParties === true,
    services: clean(input.services),
    dataLocation: clean(input.dataLocation),
  };
  if ([value.dataSensitivity, value.systemAccess, value.replaceability].includes(null))
    return problem("invalid-exposure", "Choose each factor from the list.");
  if (!optional(input.services, LIMITS.text) || !optional(input.dataLocation, LIMITS.short))
    return problem("invalid-exposure", "Shorten the service and data location notes.");
  return { value };
}

const open = finding => ["Open", "Remediating"].includes(finding.status);
export const openFindings = vendor => (Array.isArray(vendor.findings) ? vendor.findings : []).filter(open);

/**
 * Exposure from recorded factors and open findings. Unassessed until data
 * sensitivity and system access are both recorded.
 */
export function exposureOf(vendor) {
  const profile = vendor.exposure || {};
  const drivers = [];
  if (!profile.dataSensitivity || !profile.systemAccess)
    return { level: UNASSESSED, points: null, drivers, missing: [!profile.dataSensitivity && "data sensitivity", !profile.systemAccess && "system access"].filter(Boolean) };
  let points = 0;
  const add = (amount, label) => { if (amount > 0) { points += amount; drivers.push({ label, points: amount }); } };
  add(DATA_SENSITIVITY.indexOf(profile.dataSensitivity), "Handles " + profile.dataSensitivity.toLowerCase() + " data");
  add(SYSTEM_ACCESS.indexOf(profile.systemAccess), profile.systemAccess + " access to your systems");
  if (profile.fourthParties) add(1, "Relies on its own subprocessors");
  if (profile.replaceability === "Hard") add(1, "Hard to replace");
  const worst = openFindings(vendor).reduce((max, f) => Math.max(max, SEVERITIES.indexOf(f.severity)), -1);
  if (worst > 0) add(worst, "Open " + SEVERITIES[worst].toLowerCase() + " finding");
  const level = points >= 7 ? "Severe" : points >= 5 ? "High" : points >= 3 ? "Moderate" : "Low";
  return { level, points, drivers, missing: [] };
}

export const tierOf = vendor => (TIERS.includes(vendor.Tier) ? vendor.Tier : UNTIERED);

/** Tier against exposure. Cells list vendors so every square drills down to records. */
export function exposureMatrix(vendors) {
  const rows = [...TIERS, UNTIERED], columns = [...EXPOSURE_LEVELS, UNASSESSED];
  const cells = Object.fromEntries(rows.flatMap(r => columns.map(c => [r + "|" + c, []])));
  for (const v of vendors) {
    const exposure = exposureOf(v);
    cells[tierOf(v) + "|" + exposure.level].push({ id: v.id, title: v.title || "Untitled vendor", points: exposure.points, openFindings: openFindings(v).length });
  }
  for (const list of Object.values(cells)) list.sort((a, b) => (b.points ?? -1) - (a.points ?? -1) || a.title.localeCompare(b.title));
  return { rows, columns, cells };
}

/** Matrix cells that warrant attention: a critical or high tier with high or severe exposure. */
export const hotCell = (row, column) => ["Critical", "High"].includes(row) && ["High", "Severe"].includes(column);

/* ---------------------------------------------------------------- */
/* Contract                                                          */
/* ---------------------------------------------------------------- */

export function normalizeContract(input) {
  if (!input || typeof input !== "object") return problem("invalid-contract", "Enter the contract details.");
  const start = clean(input.start), end = clean(input.end);
  if ((start && !validDay(start)) || (end && !validDay(end))) return problem("invalid-contract-date", "Enter contract dates as valid dates.");
  if (start && end && end < start) return problem("contract-order", "The contract end must be on or after its start.");
  const notice = input.noticeDays === undefined || input.noticeDays === null || input.noticeDays === "" ? 0 : Number(input.noticeDays);
  if (!Number.isInteger(notice) || notice < 0 || notice > LIMITS.noticeDays) return problem("invalid-notice", "Enter notice days as a whole number up to 730.");
  const value = input.annualValue === undefined || input.annualValue === null || input.annualValue === "" ? null : Number(input.annualValue);
  if (value !== null && (!Number.isFinite(value) || value < 0 || value > LIMITS.value)) return problem("invalid-value", "Enter the annual value as a positive number.");
  for (const key of ["owner", "reference"]) if (!optional(input[key], LIMITS.short)) return problem("invalid-contract", "Shorten the " + key + ".");
  for (const key of ["terms", "exitPlan"]) if (!optional(input[key], LIMITS.text)) return problem("invalid-contract", "Shorten the contract notes.");
  if (input.autoRenews !== undefined && typeof input.autoRenews !== "boolean") return problem("invalid-contract", "Choose whether the contract renews automatically.");
  return { value: { start, end, autoRenews: input.autoRenews === true, noticeDays: notice, annualValue: value,
    owner: clean(input.owner), reference: clean(input.reference), terms: clean(input.terms), exitPlan: clean(input.exitPlan) } };
}

/** The last day to give notice, or empty when the contract has no end date. */
export const noticeBy = contract => contract?.end && validDay(contract.end) ? addDays(contract.end, -(contract.noticeDays || 0)) : "";

/**
 * Contract timing on a given day. Status is one of Not recorded, No end date,
 * Ended, Expired, Past end confirm renewal, Ending, Notice passed, Notice due soon, Renewal due soon or Active.
 */
export function contractState(vendor, day = today()) {
  const contract = vendor.contract;
  const last = (Array.isArray(vendor.renewals) ? vendor.renewals : []).at(-1);
  const pending = last && last.outcome !== "Renewed" ? last.outcome : "";
  if (!contract || (!contract.start && !contract.end)) return { status: "Not recorded", noticeBy: "", daysToEnd: null, daysToNotice: null, pending };
  if (!contract.end) return { status: "No end date", noticeBy: "", daysToEnd: null, daysToNotice: null, pending };
  const notice = noticeBy(contract);
  const daysToEnd = daysBetween(day, contract.end), daysToNotice = daysBetween(day, notice);
  let status;
  if (daysToEnd < 0) status = pending === "Not renewing" ? "Ended" : contract.autoRenews && !pending ? "Past end, confirm renewal" : "Expired";
  else if (pending === "Not renewing") status = "Ending";
  else if (contract.noticeDays > 0 && daysToNotice < 0) status = contract.autoRenews ? "Notice passed, renews automatically" : "Notice passed";
  else if (contract.noticeDays > 0 && daysToNotice <= NOTICE_SOON_DAYS) status = "Notice due soon";
  else if (daysToEnd <= RENEWAL_SOON_DAYS) status = "Renewal due soon";
  else status = "Active";
  return { status, noticeBy: notice, daysToEnd, daysToNotice: contract.noticeDays > 0 ? daysToNotice : null, pending };
}

/** Validates a renewal outcome against the current contract. */
export function normalizeRenewal(input, vendor) {
  if (!input || !RENEWAL_OUTCOMES.includes(input.outcome)) return problem("invalid-renewal", "Choose a renewal outcome.");
  const contract = vendor.contract;
  if (!contract?.end) return problem("no-contract-end", "Record the contract end date before a renewal.");
  if (!optional(input.note, LIMITS.text)) return problem("invalid-renewal", "Shorten the renewal note.");
  const newEnd = clean(input.newEnd);
  if (input.outcome === "Renewed") {
    if (!validDay(newEnd)) return problem("renewal-end", "Enter the new contract end date.");
    if (newEnd <= contract.end) return problem("renewal-end", "The new end date must be after the current end date.");
  } else if (newEnd) return problem("renewal-end", "Only a renewal sets a new end date.");
  if (input.outcome !== "Renewed" && !text(input.note, LIMITS.text)) return problem("renewal-note", "Explain the plan for this contract.");
  return { value: { outcome: input.outcome, previousEnd: contract.end, newEnd, note: clean(input.note) } };
}

/* ---------------------------------------------------------------- */
/* Decisions                                                         */
/* ---------------------------------------------------------------- */

/**
 * Validates a vendor decision. Approval while a high or critical finding is
 * open must carry written conditions, so the exception stays visible.
 */
export function normalizeDecision(input, vendor) {
  if (!input || !DECISIONS.includes(input.decision)) return problem("invalid-decision", "Choose a decision.");
  if (!text(input.rationale, LIMITS.text)) return problem("decision-rationale", "Explain the reason for this decision.");
  if (!optional(input.conditions, LIMITS.text)) return problem("invalid-decision", "Shorten the conditions.");
  const conditions = clean(input.conditions);
  if (input.decision === "Approved with conditions" && !conditions) return problem("decision-conditions", "List the conditions for this approval.");
  const serious = openFindings(vendor).filter(f => ["High", "Critical"].includes(f.severity));
  if (input.decision === "Approved" && serious.length)
    return problem("open-findings", "Open high or critical findings remain. Approve with conditions, or resolve the findings first.");
  const nextReview = clean(input.nextReview);
  if (nextReview && !validDay(nextReview)) return problem("invalid-decision", "Enter the next review as a valid date.");
  return { value: { decision: input.decision, rationale: clean(input.rationale), conditions, nextReview,
    round: Array.isArray(vendor.rounds) ? vendor.rounds.length : 0 } };
}

/** The generic Decision field the questionnaire status reads. */
export const decisionField = decision => (decision === "Rejected" ? "Rejected" : "Approved");

/* ---------------------------------------------------------------- */
/* Findings                                                          */
/* ---------------------------------------------------------------- */

export function normalizeFinding(input) {
  if (!input || !text(input.title, LIMITS.title)) return problem("invalid-finding", "Enter a short title for the finding.");
  if (!SEVERITIES.includes(input.severity)) return problem("invalid-finding", "Choose a severity.");
  if (input.source !== undefined && input.source !== "" && !FINDING_SOURCES.includes(input.source)) return problem("invalid-finding", "Choose where the finding came from.");
  if (!optional(input.detail, LIMITS.text)) return problem("invalid-finding", "Shorten the finding detail.");
  const due = clean(input.due);
  if (due && !validDay(due)) return problem("invalid-finding", "Enter the due date as a valid date.");
  return { value: { title: clean(input.title), severity: input.severity, source: input.source || "Other", detail: clean(input.detail), due } };
}

/** Validates a status change. Closing a finding needs a note so the record explains itself. */
export function normalizeFindingUpdate(input, finding) {
  if (!input || !FINDING_STATUSES.includes(input.status)) return problem("invalid-status", "Choose a finding status.");
  if (!optional(input.note, LIMITS.text)) return problem("invalid-status", "Shorten the note.");
  if (["Resolved", "Accepted"].includes(input.status) && !text(input.note, LIMITS.text))
    return problem("finding-note", input.status === "Resolved" ? "Describe how the finding was resolved." : "Explain why the finding is accepted.");
  const due = input.due === undefined ? finding.due : clean(input.due);
  if (due && !validDay(due)) return problem("invalid-status", "Enter the due date as a valid date.");
  if (input.status === finding.status && due === finding.due && !clean(input.note)) return problem("no-change", "Change the status, due date or add a note.");
  return { value: { status: input.status, note: clean(input.note), due: due || "" } };
}

export function findingView(finding, { risks = [], day = today() } = {}) {
  const risk = finding.riskId ? risks.find(r => r.id === finding.riskId) : null;
  const overdue = open(finding) && validDay(finding.due) && finding.due < day;
  return { ...finding, open: open(finding), overdue, risk: finding.riskId ? (risk ? { id: risk.id, title: risk.title, closed: !!risk.closedAt } : { id: finding.riskId, missing: true }) : null };
}

/* ---------------------------------------------------------------- */
/* Escalation                                                        */
/* ---------------------------------------------------------------- */

const SEVERITY_LEVEL = { Low: "Low", Medium: "Medium", High: "High", Critical: "Very High" };
const TIER_LEVEL = { Low: "Low", Medium: "Medium", High: "High", Critical: "Very High" };
const EXPOSURE_LEVEL = { Low: "Low", Moderate: "Medium", High: "High", Severe: "Very High" };
const higher = (a, b) => (!a ? b : !b ? a : levels.indexOf(a) >= levels.indexOf(b) ? a : b);

/**
 * Starting likelihood and impact for a risk raised from a vendor finding.
 * Likelihood follows the finding severity. Impact follows the higher of the
 * vendor tier and its exposure. Without either, impact is left for a person
 * to choose rather than defaulting to a middle value.
 */
export function suggestedAssessment(vendor, finding) {
  const exposure = exposureOf(vendor);
  return {
    likelihood: SEVERITY_LEVEL[finding.severity] || "",
    impact: higher(TIER_LEVEL[vendor.Tier], EXPOSURE_LEVEL[exposure.level]) || "",
  };
}

/** The register record a finding escalates into. The caller validates levels and stamps identity. */
export function escalationRisk(vendor, finding, { likelihood, impact, owner, actor }) {
  const contract = contractState(vendor);
  const lines = [
    finding.detail,
    "Raised from a vendor review of " + (vendor.title || "a vendor") + ".",
    "Finding severity: " + finding.severity + ". Source: " + finding.source + ".",
    vendor.Tier ? "Vendor tier: " + vendor.Tier + "." : "",
    "Exposure: " + exposureOf(vendor).level + ".",
    contract.status !== "Not recorded" ? "Contract: " + contract.status + (vendor.contract?.end ? ", ends " + vendor.contract.end : "") + "." : "",
  ].filter(Boolean);
  return {
    title: (finding.title + " (" + (vendor.title || "vendor") + ")").slice(0, 300),
    Owner: owner || vendor.Owner || "",
    Treatment: "", Response: "",
    Likelihood: likelihood, Impact: impact,
    "Residual likelihood": "", "Residual impact": "",
    "Review date": finding.due || "",
    "Mitigating controls": "",
    Description: lines.join("\n").slice(0, 16000),
    Category: "Third party", "Risk tier": "Finding", "Parent risk": "",
    Priority: finding.severity, "Risk source": "Vendor review",
    "Treatment owner": "", "Remediation due date": finding.due || "",
    "Review frequency": "", "Acceptance rationale": "", "Acceptance expiry": "", "Transferred to": "", "Linked evidence": "",
    vendor: vendor.id, vendorFinding: finding.id, createdBy: actor,
  };
}

/* ---------------------------------------------------------------- */
/* Assessment history, deadlines and portfolio                       */
/* ---------------------------------------------------------------- */

/** One summary per questionnaire round with the decision recorded after it. */
export function assessmentHistory(vendor) {
  const rounds = Array.isArray(vendor.rounds) ? vendor.rounds : [];
  const decisions = Array.isArray(vendor.decisions) ? vendor.decisions : [];
  return rounds.map(round => {
    const items = Array.isArray(round.items) ? round.items : [];
    const count = status => items.filter(i => i.status === status).length;
    return {
      number: round.number, opened: round.opened || "",
      questions: items.length, answered: items.filter(i => i.answer).length,
      accepted: count("Accepted"), followUp: count("Follow up"),
      withEvidence: items.filter(i => i.evidence).length,
      reviewers: [...new Set(items.map(i => i.reviewer).filter(Boolean))],
      decisions: decisions.filter(d => d.round === round.number).map(d => ({ decision: d.decision, at: d.at, by: d.by })),
    };
  }).reverse();
}

/** Upcoming and overdue dates across vendors, soonest first. */
export function deadlines(vendors, day = today(), window = DEADLINE_WINDOW_DAYS) {
  const out = [];
  const push = (vendor, kind, date, detail = "") => {
    if (!validDay(date)) return;
    const daysLeft = daysBetween(day, date);
    if (daysLeft <= window) out.push({ vendor: vendor.id, title: vendor.title || "Untitled vendor", kind, date, daysLeft, overdue: daysLeft < 0, detail });
  };
  for (const v of vendors) {
    const state = contractState(v, day);
    const ending = state.pending === "Not renewing";
    // A contract that ended on purpose has no further deadline.
    if (v.contract?.end && !(ending && state.daysToEnd < 0)) {
      if (v.contract.noticeDays > 0 && !ending && state.daysToEnd >= 0)
        push(v, "Notice deadline", state.noticeBy, v.contract.autoRenews ? "Renews automatically unless notice is given" : "Give notice or renew");
      push(v, "Contract end", v.contract.end, state.pending ? "Plan: " + state.pending.toLowerCase() : v.contract.autoRenews ? "Renews automatically" : "");
    }
    push(v, "Vendor review", (v["Review date"] || "").slice(0, 10));
    for (const f of openFindings(v)) push(v, "Finding due", f.due, f.title);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

// Contract states that need someone to act.
export const DUE_STATES = ["Notice due soon", "Renewal due soon", "Notice passed", "Expired", "Past end, confirm renewal"];

export function portfolio(vendors, day = today()) {
  const exposures = vendors.map(v => exposureOf(v));
  const findings = vendors.flatMap(v => openFindings(v));
  const dates = deadlines(vendors, day);
  return {
    today: day,
    matrix: exposureMatrix(vendors),
    deadlines: dates,
    counts: {
      vendors: vendors.length,
      highTier: vendors.filter(v => ["Critical", "High"].includes(v.Tier)).length,
      severe: exposures.filter(e => ["High", "Severe"].includes(e.level)).length,
      unassessed: exposures.filter(e => e.level === UNASSESSED).length,
      openFindings: findings.length,
      seriousFindings: findings.filter(f => ["High", "Critical"].includes(f.severity)).length,
      escalated: findings.filter(f => f.riskId).length,
      contractsDue: vendors.filter(v => DUE_STATES.includes(contractState(v, day).status)).length,
      overdue: dates.filter(d => d.overdue).length,
    },
  };
}

export const DEADLINE_COLUMNS = ["Vendor", "Deadline", "Date", "Days left", "Detail"];
export const deadlineRows = list => [DEADLINE_COLUMNS, ...list.map(d => [d.title, d.kind, d.date, d.daysLeft, d.detail])];
