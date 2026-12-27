/**
 * Policy lifecycle rules shared by the policy routes, the generic record route,
 * questionnaire drafting and the AI advisor.
 *
 * Draft, review, independent approval, publication, acknowledgement and renewal.
 * The working copy lives in the "policies" record. Each publication writes one
 * immutable "policy-versions" snapshot with a SHA-256 digest of the exact text.
 * Acknowledgements bind to a policy, a published version and that digest, so
 * editing a published policy starts a new draft and never moves earlier
 * acknowledgements onto different text.
 */
import { createHash } from "node:crypto";
import { nextReviewDate, validDay } from "../../risk-register.mjs";

export const VERSION_KIND = "policy-versions";
export const CAMPAIGN_KIND = "policy-campaigns";
export const LIMITS = { title: 300, text: 16000, person: 254, note: 2000, recipients: 5000, renewals: 50 };
export const DUE_SOON_DAYS = 30;

const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const lower = value => String(value ?? "").trim().toLowerCase();
const addDays = (day, days) => new Date(Date.parse(day + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);

/** SHA-256 over the published identity and exact text, so a reader can prove what they acknowledged. */
export function contentDigest({ policy, version, title, text }) {
  return createHash("sha256").update(JSON.stringify(["cisokit-policy-v1", policy, Number(version), title ?? "", text ?? ""])).digest("hex");
}

/** The immutable snapshot written when a version is published. */
export function snapshotOf(policy, { publishedAt, publishedBy, backfilled = false } = {}) {
  const version = Number(policy.version) || 1;
  const text = policy["Policy text"] || "";
  return {
    title: policy.title,
    policy: policy.id,
    version,
    "Policy text": text,
    Owner: policy.Owner || "",
    Approver: policy.Approver || "",
    Classification: policy.Classification || "",
    "Policy type": policy["Policy type"] || "",
    "Review frequency": policy["Review frequency"] || "",
    "Review date": policy["Review date"] || "",
    editedBy: policy.editedBy || "",
    approvals: Array.isArray(policy.approvals) ? policy.approvals.map(({ actor, at }) => ({ actor, at })) : [],
    approvedBy: policy.approvedBy || "",
    publishedAt: publishedAt || new Date().toISOString(),
    publishedBy: publishedBy || policy.approvedBy || "",
    changeNote: policy.changeNote || "",
    digest: contentDigest({ policy: policy.id, version, title: policy.title, text }),
    ...(backfilled && { backfilled: true }),
  };
}

/** Published snapshots for one policy, newest first. */
export function versionsOf(versions, policyId) {
  return versions.filter(v => v.policy === policyId).sort((a, b) => Number(b.version) - Number(a.version));
}

/**
 * The version in force. A recorded snapshot wins. A working copy approved before
 * snapshots existed counts as published, and the next change records it.
 */
export function currentPublication(policy, versions) {
  const recorded = versionsOf(versions, policy.id)[0];
  if (policy["Review state"] === "Approved") {
    const version = Number(policy.version) || 1;
    if (recorded && Number(recorded.version) === version) return recorded;
    if (!recorded || Number(recorded.version) < version)
      return { ...snapshotOf(policy, { publishedAt: policy.publishedAt || iso(policy.updated), backfilled: true }), virtual: true };
  }
  return recorded ?? null;
}
const iso = value => value instanceof Date ? value.toISOString() : typeof value === "string" ? value : undefined;

/** One stage per policy for the lifecycle board. */
export function lifecycleStage(policy, published, day = today()) {
  const state = policy["Review state"] || "Draft";
  if (state === "Approved") {
    const due = policy["Review date"];
    if (due && validDay(due) && due < day) return "Renewal overdue";
    if (due && validDay(due) && due <= addDays(day, DUE_SOON_DAYS)) return "Renewal due";
    return "Published";
  }
  if (published) return state === "In review" ? "Revision in review" : "Revision draft";
  return state === "In review" ? "In review" : "Draft";
}
export const STAGES = ["Draft", "In review", "Published", "Renewal due", "Renewal overdue", "Revision draft", "Revision in review"];

/** Next review date after a publication or renewal on the given day. */
export function renewalDate(policy, day = today()) {
  return nextReviewDate(day, policy["Review frequency"]);
}

/**
 * Final approval rule. Approvals come from people other than the version author,
 * and a named approver must be among them. The local operator is the single
 * break-glass account and may approve alone, matching the record route.
 */
export function applyNamedApprover(state, policy, local = false) {
  const named = lower(policy.Approver);
  if (state["Review state"] !== "Approved" || !named || local) return { ...state, waitingFor: null };
  if (state.approvals.some(a => lower(a.actor) === named)) return { ...state, waitingFor: null };
  return { ...state, "Review state": "In review", approvedBy: undefined, waitingFor: policy.Approver };
}

/** Acknowledgement progress for one campaign, matched by email without case. */
export function campaignProgress(campaign, acknowledgements, day = today()) {
  const done = new Map();
  for (const a of acknowledgements)
    if (a.policy === campaign.policy && Number(a.version) === Number(campaign.version)) done.set(lower(a.actor), a);
  const recipients = Array.isArray(campaign.recipients) ? campaign.recipients : [];
  const acknowledged = recipients.filter(r => done.has(lower(r.email)));
  const pending = recipients.filter(r => !done.has(lower(r.email)));
  const open = campaign.status === "Open";
  return {
    total: recipients.length,
    acknowledged: acknowledged.length,
    pending,
    complete: recipients.length > 0 && pending.length === 0,
    overdue: open && pending.length > 0 && !!campaign.dueDate && campaign.dueDate < day,
    percent: recipients.length ? Math.round((acknowledged.length / recipients.length) * 100) : 0,
  };
}

/** Recipients for a new campaign: active people with an email, optionally one team. */
export function campaignRecipients(people, { audience = "everyone", team = "" } = {}) {
  const seen = new Set();
  const rows = [];
  for (const p of people) {
    const email = String(p.Email || "").trim();
    if (p.Status === "Left" || !/^[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,}$/i.test(email)) continue;
    if (audience === "team" && (p.Team || "") !== team) continue;
    if (seen.has(email.toLowerCase())) continue;
    seen.add(email.toLowerCase());
    rows.push({ email, name: String(p.title || email).slice(0, 200), team: String(p.Team || "").slice(0, 200) });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * One eligibility rule for every consumer that cites policies as approved:
 * questionnaire drafting and the AI advisor. A policy counts while its working
 * copy is approved and its renewal date has not passed.
 */
export function policyEligible(row, now = Date.now()) {
  if (!row || row["Review state"] !== "Approved") return false;
  const due = row["Review date"];
  return !due || Date.parse(due) >= Date.parse(today(now));
}

/**
 * Policies as other modules should see them. While a revision is in draft or
 * review, the published version stays in force, so its title and text stand in
 * for the working copy. Policies never published pass through unchanged.
 */
export function effectivePolicies(policies, versions = []) {
  return policies.map(policy => {
    if (policy["Review state"] === "Approved") return policy;
    const published = versionsOf(versions, policy.id)[0];
    if (!published) return policy;
    return { ...policy, title: published.title, "Policy text": published["Policy text"], version: published.version,
      "Review state": "Approved", approvedBy: published.approvedBy, revisionState: policy["Review state"] || "Draft" };
  });
}

export function validPerson(value) {
  return typeof value === "string" && value.length <= LIMITS.person;
}
export { validDay, today as currentDay };
