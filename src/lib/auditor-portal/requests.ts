/**
 * Auditor Portal helpers. The server scopes rows to the signed-in auditor
 * and audit. These helpers group and label what it returned. Sealed evidence
 * files and mapping receipts are always kept apart: a receipt says a control
 * is mapped and a file is still missing, so it is never counted as evidence.
 */
export type AuditorRow = Record<string, unknown>;

export type DrawKind = "file" | "receipt";

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Which draw produced a request row. */
export function drawKind(row: AuditorRow): DrawKind {
  const mode = text(row.mode).toLowerCase();
  if (mode === "requests" || mode === "receipt") return "receipt";
  if (mode === "files" || mode === "file") return "file";
  return /receipt|missing/i.test(text(row.Method)) ? "receipt" : "file";
}

export const DRAW_LABELS: Record<DrawKind, string> = {
  file: "Sealed evidence file",
  receipt: "Mapping receipt, file still missing",
};

export function isResponded(row: AuditorRow): boolean {
  if (row.Status === "Returned") return false;
  return text(row.Status) === "Responded" || !!text(row.Response);
}

export interface AuditGroup {
  audit: string;
  title: string;
  files: AuditorRow[];
  receipts: AuditorRow[];
  open: number;
  responded: number;
}

/**
 * Groups request rows by audit, files before receipts, open before
 * responded. `auditTitles` maps audit ids to names when the caller has them.
 */
export function groupRequests(rows: AuditorRow[], auditTitles: Record<string, string> = {}): AuditGroup[] {
  const groups = new Map<string, AuditGroup>();
  for (const row of rows) {
    const audit = text(row.Audit) || "unassigned";
    let group = groups.get(audit);
    if (!group) {
      group = {
        audit,
        title: auditTitles[audit] || (audit === "unassigned" ? "Not linked to an audit" : "Audit " + audit.slice(0, 8)),
        files: [],
        receipts: [],
        open: 0,
        responded: 0,
      };
      groups.set(audit, group);
    }
    (drawKind(row) === "receipt" ? group.receipts : group.files).push(row);
    if (isResponded(row)) group.responded += 1;
    else group.open += 1;
  }
  const byOpenFirst = (a: AuditorRow, b: AuditorRow) => Number(isResponded(a)) - Number(isResponded(b));
  return [...groups.values()].map((g) => ({
    ...g,
    files: [...g.files].sort(byOpenFirst),
    receipts: [...g.receipts].sort(byOpenFirst),
  }));
}

export interface PortalSummary {
  audits: number;
  /** Requests drawn from sealed uploaded evidence files. */
  files: { open: number; responded: number };
  /** Requests drawn from mapping receipts whose file is still missing. */
  receipts: { open: number; responded: number };
}

/**
 * Totals across every audit, kept separate per draw mode so the portal
 * never blends sealed evidence files with mapping receipts.
 */
export function portalSummary(groups: AuditGroup[]): PortalSummary {
  const tally = (rows: AuditorRow[]) => {
    const responded = rows.filter(isResponded).length;
    return { open: rows.length - responded, responded };
  };
  const files = tally(groups.flatMap((g) => g.files));
  const receipts = tally(groups.flatMap((g) => g.receipts));
  return { audits: groups.length, files, receipts };
}

/** Validates an auditor response before it is sent. Returns an error message or null. */
export function responseProblem(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "Enter a response before sending.";
  // Matches the API limit on POST /api/auditor/:id/respond.
  if (value.length > 16000) return "Keep the response under 16000 characters.";
  return null;
}
