export type Target = { policy_key: string; control_id: string | null; subject: string; label: string };
export type ExceptionRow = Target & {
  id: string; status: string; starts_at: string; expires_at: string; rationale: string; compensating_controls: string;
  owner: string; approver: string; renewals: number; revoked_at?: string; revoked_by?: string; revocation_reason?: string;
};
export type AuditRow = {
  id: string; created_at: string; policy_key: string; subject: string; control_id: string | null; event_type: string;
  actor_label: string; decision: string | null; reason: string; exception_id: string | null; metadata: Record<string, unknown>;
};
const day = 86400000;

export function timing(row: Pick<ExceptionRow, "status" | "starts_at" | "expires_at">, now: number) {
  const left = Date.parse(row.expires_at) - now;
  const status = row.status === "revoked" ? "Revoked" : left <= 0 || row.status === "expired" ? "Expired"
    : Date.parse(row.starts_at) > now ? "Pending" : "Active";
  const soon = status === "Active" && left <= 7 * day;
  const countdown = left >= day ? Math.ceil(left / day) + "d" : left >= 3600000 ? Math.ceil(left / 3600000) + "h"
    : Math.ceil(left / 60000) + "m";
  return { status, soon, badge: status === "Active" ? "Active · " + countdown + " left" : status };
}

export function auditCsv(rows: AuditRow[]) {
  const keys: (keyof AuditRow)[] = ["id","created_at","event_type","policy_key","control_id","subject","decision",
    "exception_id","actor_label","reason","metadata"];
  const cell = (value: unknown) => {
    const raw = typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
    const safe = /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
    return '"' + safe.replaceAll('"','""') + '"';
  };
  return [keys.join(","), ...rows.map(row => keys.map(k => cell(row[k])).join(","))].join("\r\n");
}
