/**
 * Types and requests for the audit engagement routes. Failures carry the
 * message and closure blockers the API wrote for people.
 */
export type Comment = { author: string; role: string; at: string; message: string; action: string };
export type Sampled = {
  evidenceId: string; title: string; version: number | null; sha256: string | null; uploadedAt: string | null;
  form: string; source: "attached" | "sampled" | "linked"; seed: string | null; currentVersion: number | null; newerVersion: boolean;
};
export type Card = {
  id: string; title: string; request: string; status: string; stage: StageKey; owner: string; assignee: string;
  control: string; controlTitle: string; due: string; daysLeft: number | null; overdue: boolean; dueSoon: boolean;
  lastActivity: string | null; idleDays: number | null; returns: number; comments: Comment[]; receipt: boolean;
  hasFile: boolean; attachmentRevision: string; sampled: Sampled | null;
  accepted: { by: string; at: string; sha256: string } | null;
  withdrawn: { by: string; at: string; reason: string } | null;
};
export type StageKey = "requested" | "revision" | "review" | "accepted" | "withdrawn";
export type Milestone = { key: string; label: string; date: string; daysLeft: number; state: "past" | "today" | "upcoming" };
export type Bottleneck = { owner: string; open: number; overdue: number; returned: number; stale: number; oldestIdle: number; reasons: string[]; requests: string[] };
export type Blocker = { code: string; message: string; request?: string };
export type Closure = {
  audit: string; verifiedAt: string; verifiedBy: string; statement: string; verifiedFiles: number;
  accepted: number; withdrawn: number; sha256: string; requests: { id: string; status: string; sha256: string | null }[];
};
export type Board = {
  audit: { id: string; title: string; scope: string; auditor: string; periodStart: string; periodEnd: string; due: string; closedAt: string | null; closedBy: string | null };
  engagement: { controls: string[]; milestones: Record<string, string>; lead: string; objectives: string; responseDays: number; revision: string | null;
    scope: { id: string; title: string; owner: string; primary: boolean; requests: number }[] };
  stages: { key: StageKey; label: string; items: Card[] }[];
  counts: Record<StageKey, number> & { total: number; overdue: number; dueSoon: number };
  progress: number;
  deadlines: { overdue: Card[]; dueSoon: Card[]; milestones: { points: Milestone[]; missing: string[]; next: Milestone | null } };
  bottlenecks: Bottleneck[];
  closure: Closure | null;
  closable: { ready: boolean; blockers: Blocker[] };
  today: string;
};

export const MILESTONE_FIELDS = [
  ["kickoff", "Kickoff"], ["fieldworkStart", "Fieldwork starts"], ["fieldworkEnd", "Fieldwork ends"], ["reportDue", "Report due"],
] as const;

const FALLBACK: Record<number, string> = {
  400: "Check the details and try again.",
  403: "Only an administrator can change this engagement.",
  404: "This audit or request no longer exists. Reload the page.",
  409: "This engagement changed. Reload and try again.",
};

export class EngagementError extends Error {
  constructor(message: string, public blockers: Blocker[] = []) { super(message); }
}

export async function engagementRequest<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/audits/" + path, body === undefined ? { credentials: "same-origin" } : {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  } catch {
    throw new EngagementError("Check your connection and try again.");
  }
  const payload = await response.json().catch(() => null) as { message?: unknown; blockers?: unknown } | null;
  if (!response.ok) {
    const blockers = Array.isArray(payload?.blockers) ? payload!.blockers as Blocker[] : [];
    throw new EngagementError(typeof payload?.message === "string" ? payload.message : FALLBACK[response.status] || "Could not save. Try again.", blockers);
  }
  return payload as T;
}

/** Plain language countdown for a day offset from today. */
export function countdown(daysLeft: number | null): string {
  if (daysLeft === null) return "No due date";
  if (daysLeft === 0) return "Due today";
  if (daysLeft === 1) return "Due tomorrow";
  if (daysLeft > 1) return "Due in " + daysLeft + " days";
  return daysLeft === -1 ? "1 day overdue" : -daysLeft + " days overdue";
}

export function milestoneCountdown(m: Pick<Milestone, "daysLeft" | "state">): string {
  if (m.state === "today") return "Today";
  if (m.state === "past") return m.daysLeft === -1 ? "Yesterday" : -m.daysLeft + " days ago";
  return m.daysLeft === 1 ? "Tomorrow" : "In " + m.daysLeft + " days";
}

export function versionLabel(s: Sampled | null): string {
  if (!s) return "No sealed file yet";
  const parts = [s.source === "sampled" ? "Sampled" : s.source === "attached" ? "Attached" : "Linked",
    s.version ? "version " + s.version : "version unknown", s.form === "attestation" ? "written attestation" : "file"];
  return parts.join(" ");
}

/** Cards that match a search over title, owner and control. */
export function filterCards(cards: Card[], query: string, owner: string): Card[] {
  const q = query.trim().toLowerCase();
  return cards.filter(c => (!owner || c.owner === owner) &&
    (!q || [c.title, c.owner, c.controlTitle, c.request].some(v => v.toLowerCase().includes(q))));
}
