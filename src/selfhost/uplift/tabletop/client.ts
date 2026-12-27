/**
 * Browser calls and shapes for tabletop exercises. The server owns the clock, the
 * scoring and every permission; these helpers send the choices a person makes and
 * surface the server's plain language message when a request is refused.
 */
export type Scenario = {
  key: string; version: number; title: string; summary: string; difficulty: string; minutes: number;
  steps: number; categories: string[]; decisionSeconds: number;
};
export type Choice = { key: string; label: string; quality?: string; feedback?: string };
export type Decision = {
  id?: string; stepIndex: number; choice: string | null; quality: string; points: number; maxPoints: number;
  elapsedSeconds: number; limitSeconds: number; overtime: boolean; discussion: string; actor: string; at: string;
};
export type Step = {
  index: number; state: "answered" | "skipped" | "open" | "upcoming"; key: string; title: string; category: string; seconds: number;
  narrative?: string; question?: string; facilitator?: string[]; choices?: Choice[]; response?: Decision | null;
  limitSeconds?: number; elapsedMs?: number; remainingMs?: number;
};
export type Score = { earned: number; max: number; pct: number; grade: string; overtime: number; missed: number; seconds: number };
export type Run = {
  id: string; title: string; mode: "self" | "facilitated"; status: string; step: number; startedAt: string; startedBy: string;
  facilitator: string; participants: { name: string; role: string }[]; completedAt: string | null; pausedAt: string | null;
  abandonedAt: string | null; abandonReason: string; summary: string; signedOffBy: string | null; signedOffAt: string | null;
  scenario: { key: string; version: number; title: string; summary: string; difficulty: string; digest: string };
  integrity: "verified" | "mismatch"; steps: Step[]; score: Score;
};
export type Finding = {
  key: string; step: string; category: string; severity: "High" | "Medium" | "Low"; quality: string; overtime: boolean;
  detail: string; proposed: string; discussion: string;
};
export type TrackRow = { id: string; title: string; owner: string; due: string; status: string; finding: string; verification: string; overdue: boolean };
export type Tracking = { rows: TrackRow[]; open: number; overdue: number; closed: number; verified: number };
export type Detail = { run: Run; findings: Finding[]; tracking: Tracking; canAct: boolean; canAssign: boolean };
export type RunRow = {
  id: string; title: string; mode: string; status: string; scenario: string; version: number; startedAt: string; startedBy: string;
  completedAt: string | null; progress: string; pct: number | null; grade: string | null; signedOff: boolean;
  remainingMs: number | null; openActions: number; overdueActions: number;
};
export type StartBody = { scenario: string; mode: "self" | "facilitated"; title: string; participants: { name: string; role: string }[] };
export type Assignment = { finding: string; title: string; owner: string; due: string };

export class TabletopError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

async function call<T>(path: string, body?: unknown, fetcher: Fetcher = fetch): Promise<T> {
  const response = await fetcher("/api/tabletop/" + path, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as { code?: string; message?: string } | null;
    const fallback = response.status === 403 ? "Your role cannot do this." : response.status === 404 ? "This exercise was not found." : "The request failed. Try again.";
    throw new TabletopError(response.status, problem?.message || fallback, problem?.code);
  }
  return response.json() as Promise<T>;
}

const runPath = (id: string) => "runs/" + encodeURIComponent(id);
export const listScenarios = (fetcher?: Fetcher) => call<{ scenarios: Scenario[]; canStart: boolean }>("scenarios", undefined, fetcher);
export const listRuns = (fetcher?: Fetcher) => call<{ runs: RunRow[]; canStart: boolean }>("runs", undefined, fetcher);
export const startRun = (body: StartBody, fetcher?: Fetcher) => call<Detail>("runs", body, fetcher);
export const openRun = (id: string, fetcher?: Fetcher) => call<Detail>(runPath(id), undefined, fetcher);
export const answer = (id: string, step: number, choice: string | null, discussion: string, timedOut = false, fetcher?: Fetcher) =>
  call<Detail>(runPath(id) + "/respond", { step, choice, discussion, ...(timedOut ? { timedOut } : {}) }, fetcher);
export const control = (id: string, action: "pause" | "resume" | "extend" | "abandon" | "signoff", body: Record<string, unknown>, fetcher?: Fetcher) =>
  call<Detail>(runPath(id) + "/" + action, body, fetcher);
export const assign = (id: string, body: Assignment, fetcher?: Fetcher) => call<Detail & { id: string }>(runPath(id) + "/actions", body, fetcher);
export const reportUrl = (id: string) => "/api/tabletop/" + runPath(id) + "/report.md";

/** Participant rows from the free text box, one per line as "Name, role". */
export function parseParticipants(text: string): { name: string; role: string }[] {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const at = line.indexOf(",");
    return at < 0 ? { name: line, role: "" } : { name: line.slice(0, at).trim(), role: line.slice(at + 1).trim() };
  });
}

/** mm:ss countdown. Negative values show as 0:00. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

export const qualityLabel = (quality?: string) =>
  ({ best: "Expected practice", acceptable: "Workable", poor: "Risky", missed: "No decision" } as Record<string, string>)[quality ?? ""] ?? "";
