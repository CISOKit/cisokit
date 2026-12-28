/**
 * Types and requests for the vendor exposure and contract routes. Failures
 * carry the message the API wrote for people.
 */
export type Driver = { label: string; points: number };
export type ExposureProfile = {
  dataSensitivity: string; systemAccess: string; replaceability: string; fourthParties: boolean;
  services: string; dataLocation: string; at?: string; by?: string;
};
export type Exposure = { profile: ExposureProfile | null; level: string; points: number | null; drivers: Driver[]; missing: string[] };
export type ContractDetails = {
  start: string; end: string; autoRenews: boolean; noticeDays: number; annualValue: number | null;
  owner: string; reference: string; terms: string; exitPlan: string; at?: string; by?: string;
};
export type Contract = { details: ContractDetails | null; status: string; noticeBy: string; daysToEnd: number | null; daysToNotice: number | null; pending: string };
export type Renewal = { id: string; outcome: string; previousEnd: string; newEnd: string; note: string; at: string; by: string };
export type Decision = { id: string; decision: string; rationale: string; conditions: string; nextReview: string; round: number; at: string; by: string };
export type FindingUpdate = { from: string; to: string; note: string; at: string; by: string };
export type Finding = {
  id: string; title: string; severity: string; source: string; detail: string; due: string; status: string;
  createdAt: string; createdBy: string; updates: FindingUpdate[]; riskId?: string; escalatedAt?: string; escalatedBy?: string;
  open: boolean; overdue: boolean; risk: { id: string; title?: string; closed?: boolean; missing?: boolean } | null;
};
export type Assessment = {
  number: number; opened: string; questions: number; answered: number; accepted: number; followUp: number;
  withEvidence: number; reviewers: string[]; decisions: { decision: string; at: string; by: string }[];
};
export type Deadline = { vendor: string; title: string; kind: string; date: string; daysLeft: number; overdue: boolean; detail: string };
export type Workspace = {
  vendor: { id: string; title: string; tier: string; owner: string; decision: string; questionnaire: string; reviewDate: string };
  revision: string | null;
  exposure: Exposure;
  contract: Contract;
  renewals: Renewal[];
  decisions: Decision[];
  findings: Finding[];
  assessments: Assessment[];
  risks: { id: string; title: string; closed: boolean; finding: string; likelihood: string; impact: string; owner: string }[];
  timeline: { when: string; actor: string; action: string; detail?: string }[];
  deadlines: Deadline[];
  today: string;
};
export type MatrixVendor = { id: string; title: string; points: number | null; openFindings: number };
export type Portfolio = {
  today: string;
  matrix: { rows: string[]; columns: string[]; cells: Record<string, MatrixVendor[]> };
  deadlines: Deadline[];
  counts: { vendors: number; highTier: number; severe: number; unassessed: number; openFindings: number; seriousFindings: number;
    escalated: number; contractsDue: number; overdue: number };
};

const FALLBACK: Record<number, string> = {
  400: "Check the details and try again.",
  403: "Your role cannot change this vendor.",
  404: "This vendor no longer exists. Reload the page.",
  409: "This vendor changed. Reload and try again.",
};

export class VendorError extends Error {
  constructor(message: string, public status = 0, public fix?: { href: string; label: string }) { super(message); }
}

export async function vendorRequest<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/vendors/" + path, body === undefined ? { credentials: "same-origin" } : {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  } catch {
    throw new VendorError("Could not reach the server. Check your connection and try again.");
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as { message?: string; fix?: { href: string; label: string } } | null;
    const fix = problem?.fix?.href?.startsWith("/") && !problem.fix.href.startsWith("//") ? problem.fix : undefined;
    throw new VendorError(problem?.message || FALLBACK[response.status] || "Could not save. Try again.", response.status, fix);
  }
  return response.json() as Promise<T>;
}

/** Plain language countdown for a deadline. */
export function deadlineLabel(daysLeft: number | null): string {
  if (daysLeft === null) return "No date";
  if (daysLeft < 0) return Math.abs(daysLeft) + (daysLeft === -1 ? " day overdue" : " days overdue");
  if (daysLeft === 0) return "Today";
  return "In " + daysLeft + (daysLeft === 1 ? " day" : " days");
}

/** A short contract summary for the vendor drawer. */
export function contractSummary(contract: Contract): string {
  const d = contract.details;
  if (!d || (!d.start && !d.end)) return "No contract recorded.";
  if (!d.end) return "Started " + (d.start || "on an unknown date") + ". No end date recorded.";
  const parts = [(contract.daysToEnd ?? 0) < 0 ? "Ended " + d.end : "Ends " + d.end];
  if (d.noticeDays > 0) parts.push("notice by " + contract.noticeBy + " (" + d.noticeDays + " days)");
  parts.push(d.autoRenews ? "renews automatically" : "does not renew automatically");
  return parts.join(", ") + ".";
}

/** Matrix cell count label for screen readers. */
export const cellLabel = (row: string, column: string, count: number) =>
  `${row} tier, ${column.toLowerCase()} exposure: ${count} ${count === 1 ? "vendor" : "vendors"}`;

export const vendorHref = (id: string) => "/vendors#" + encodeURIComponent(id);
/** Open the record through the workspace table's deep-link controller. */
export const vendorRecordHref = (id: string) => "/vendors?record=" + encodeURIComponent(id);
export const riskHref = (id: string) => "/risks?risk=" + encodeURIComponent(id);
