/**
 * Browser side of the policy lifecycle routes. The server decides every
 * permission and state change; these helpers only shape requests and views.
 */
export type Approval = { actor: string; at: string; note?: string };
export type Recipient = { email: string; name: string; team: string };
export type Progress = { total: number; acknowledged: number; pending: Recipient[]; complete: boolean; overdue: boolean; percent: number };
export type Campaign = {
  id: string; title: string; policy: string; version: number; digest: string; audience: "everyone" | "team"; team: string;
  dueDate: string; recipients: Recipient[]; status: "Open" | "Closed" | "Superseded"; createdAt: string; createdBy: string;
  closedAt?: string; closedBy?: string; summary?: { total: number; acknowledged: number; pending: number }; progress: Progress;
};
export type Renewal = { at: string; by: string; note: string; version: number; previous: string; next: string };
export type PolicySummary = {
  id: string; title: string; Owner?: string; Approver?: string; Classification?: string; "Policy type"?: string;
  "Policy text"?: string; "Review state"?: string; "Review date"?: string; "Review frequency"?: string; version?: number;
  editedBy?: string; approvals?: Approval[]; approvedBy?: string; revision?: string; changeNote?: string; returnNote?: string;
  returnedBy?: string; submittedBy?: string; lastReviewedAt?: string; lastReviewedBy?: string; renewals?: Renewal[]; updated?: string;
  stage: string; requirements: string[]; acknowledged: number; versionCount: number; campaigns: number;
  published: null | { version: number; digest: string; title: string; publishedAt: string; publishedBy: string; recorded: boolean };
  campaign: Campaign | null;
};
export type Assignment = { policy: string; title: string; version: number; digest: string; dueDate: string; campaign: string };
export type PolicyType = { type: string; requirements: { id: string; title: string }[] };
export type Workspace = {
  today: string; approvalCount: number; actor: string; policies: PolicySummary[]; mine: Assignment[];
  acknowledgedByMe: { policy: string; version: number; at: string }[]; types: PolicyType[]; teams: string[]; activePeople: number;
};
export type PublishedVersion = {
  id: string; title: string; policy: string; version: number; "Policy text": string; Owner: string; Approver: string;
  Classification: string; "Policy type": string; approvals: Approval[]; approvedBy: string; publishedAt: string; publishedBy: string;
  editedBy: string; changeNote: string; digest: string; backfilled?: boolean; virtual?: boolean; inForce: boolean; acknowledged: number;
};

export class PolicyProblem extends Error {
  constructor(public status: number, message: string, public code?: string, public fix?: { href: string; label: string }) {
    super(message);
  }
}

const fallback: Record<number, string> = {
  400: "Check the highlighted details and try again.",
  403: "Your role cannot make this change.",
  404: "This policy no longer exists. Reload the page.",
  409: "This policy changed. Reload and try again.",
};

/** Calls a policy route and turns a refusal into a readable problem. */
export async function policyApi<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch("/api/" + path, body === undefined ? { headers: { Accept: "application/json" } } : {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as { code?: string; message?: string; fix?: { href?: string; label?: string } } | null;
    const href = problem?.fix?.href;
    const fix = typeof href === "string" && href.startsWith("/") && !href.startsWith("//") && problem?.fix?.label
      ? { href, label: problem.fix.label } : undefined;
    throw new PolicyProblem(response.status, problem?.message || fallback[response.status] || "The request failed. Try again.", problem?.code, fix);
  }
  return response.json() as Promise<T>;
}

export const STAGE_ORDER = ["Draft", "In review", "Revision draft", "Revision in review", "Renewal overdue", "Renewal due", "Published"];

/** Badge tone for a lifecycle stage. */
export function stageTone(stage: string): "neutral" | "info" | "success" | "warning" | "danger" {
  if (stage === "Published") return "success";
  if (stage === "Renewal overdue") return "danger";
  if (stage === "Renewal due") return "warning";
  if (stage.includes("review")) return "info";
  return "neutral";
}

/** What the signed-in role can do next with a policy. Mirrors the server checks so buttons match outcomes. */
export function nextActions(policy: PolicySummary, role: string | null, actor: string) {
  const writer = role === "admin" || role === "editor";
  const admin = role === "admin";
  const state = policy["Review state"] || "Draft";
  const mine = (value?: string) => !!value && value.toLowerCase() === actor.toLowerCase();
  const approved = (policy.approvals || []).some(a => mine(a.actor));
  return {
    edit: writer,
    submit: writer && state === "Draft",
    approve: admin && state === "In review" && !approved,
    approveBlocked: admin && state === "In review" && mine(policy.editedBy) && actor !== "Operator"
      ? "You wrote this version. Another administrator must approve it." : approved ? "You already approved this version." : "",
    returnToDraft: admin && state === "In review",
    renew: admin && state === "Approved",
    campaign: writer && !!policy.published && policy.campaign?.status !== "Open",
    closeCampaign: writer && policy.campaign?.status === "Open",
  };
}

/** Counts per stage, in board order, including empty stages that have meaning for the program. */
export function stageCounts(policies: PolicySummary[]) {
  const counts = new Map(STAGE_ORDER.map(stage => [stage, 0]));
  for (const p of policies) counts.set(p.stage, (counts.get(p.stage) || 0) + 1);
  return [...counts].filter(([stage, count]) => count > 0 || ["Draft", "In review", "Published"].includes(stage));
}

/** Badge variant for a stage. */
export function stageBadge(stage: string): "muted" | "info" | "success" | "warning" | "destructive" {
  const tone = stageTone(stage);
  return tone === "neutral" ? "muted" : tone === "danger" ? "destructive" : tone;
}

export const shortDigest = (digest?: string) => digest ? digest.slice(0, 12) : "";
