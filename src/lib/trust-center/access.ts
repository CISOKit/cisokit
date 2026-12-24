/**
 * Trust Center access helpers shared by the admin queue, the NDA gate and the
 * access log. The server decides access. These helpers only shape what the
 * SPA shows, so every function tolerates missing or malformed fields.
 */
export type TrustRow = Record<string, unknown>;

export const ACCESS_DURATIONS = [30, 90] as const;
export type AccessDuration = (typeof ACCESS_DURATIONS)[number];

const DAY = 86_400_000;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function normalizeEmail(value: unknown): string {
  return text(value).toLowerCase();
}

export function emailDomain(value: unknown): string {
  const email = normalizeEmail(value);
  const at = email.lastIndexOf("@");
  return at > 0 ? email.slice(at + 1) : "";
}

/** Pending requests wait for a decision. Preapproved ones matched an allowlist rule. */
export function isAwaitingDecision(request: TrustRow): boolean {
  return ["Pending", "Preapproved"].includes(text(request.Status));
}

/**
 * Splits requests into the admin queue and the decided history.
 * Preapproved requests sort first, then oldest first so nothing waits forever.
 */
export function splitQueue(requests: TrustRow[]): { queue: TrustRow[]; decided: TrustRow[] } {
  const stamp = (r: TrustRow) => text(r.updated) || text(r.created);
  const queue = requests
    .filter(isAwaitingDecision)
    .sort(
      (a, b) =>
        Number(text(b.Status) === "Preapproved") - Number(text(a.Status) === "Preapproved") ||
        stamp(a).localeCompare(stamp(b)),
    );
  const decided = requests.filter((r) => !isAwaitingDecision(r));
  return { queue, decided };
}

export type BadgeTone = "success" | "info" | "warning" | "muted";
export interface MatchBadge {
  label: string;
  tone: BadgeTone;
}

const MATCH_LABELS: Record<string, string> = {
  domain: "Allowlist: approved domain",
  email: "Allowlist: email",
  company: "Allowlist: company (review manually)",
};

/** Badges for the allowlist rule and CRM lookup recorded on a request. */
export function matchBadges(request: TrustRow): MatchBadge[] {
  const badges: MatchBadge[] = [];
  const match = text(request.match);
  if (match) {
    badges.push({
      label: MATCH_LABELS[match] ?? "Allowlist: " + match,
      tone: match === "company" ? "warning" : "success",
    });
  }
  const crm = request.crm;
  if (typeof crm === "string" && crm.trim()) {
    badges.push({ label: "CRM: " + crm.trim(), tone: "info" });
  } else if (crm && typeof crm === "object") {
    const record = crm as Record<string, unknown>;
    const parts = [text(record.source), text(record.stage) || text(record.status), text(record.account)]
      .filter(Boolean);
    if (parts.length) badges.push({ label: "CRM: " + parts.join(", "), tone: "info" });
  }
  if (!badges.length) badges.push({ label: "No allowlist or CRM match", tone: "muted" });
  return badges;
}

/** Restricted statements a request's email may receive. Mirrors the server rule. */
export function eligibleStatements(statements: TrustRow[], email: unknown): TrustRow[] {
  const who = normalizeEmail(email);
  return statements.filter(
    (s) =>
      text(s.Audience) === "NDA approved" &&
      (text(s.Readers) === "Every approved reader" || (!!who && normalizeEmail(s["Approved email"]) === who)),
  );
}

export type GrantState = "Active" | "Expired" | "Revoked";

/** State of a guest invite created by an approval. */
export function grantState(invite: TrustRow, now: number = Date.now()): GrantState {
  if (invite.revoked === true || invite.revoked === "true" || text(invite.revokedAt)) return "Revoked";
  const expires = Date.parse(text(invite.expires));
  if (!Number.isFinite(expires) || expires <= now) return "Expired";
  return "Active";
}

/** Whole days left on an active grant, rounded up. Zero when not active. */
export function daysLeft(invite: TrustRow, now: number = Date.now()): number {
  if (grantState(invite, now) !== "Active") return 0;
  return Math.ceil((Date.parse(text(invite.expires)) - now) / DAY);
}

/** Guest invites created for Trust Center access, active ones first. */
export function trustGrants(invites: TrustRow[], now: number = Date.now()): TrustRow[] {
  const rank: Record<GrantState, number> = { Active: 0, Expired: 1, Revoked: 2 };
  return invites
    .filter((i) => text(i.role) === "guest" && (!!text(i.request) || !!text(i.rule)))
    .sort((a, b) => rank[grantState(a, now)] - rank[grantState(b, now)]);
}

export interface AccessLogEntry {
  id: string;
  when: string;
  who: string;
  action: string;
  record: string;
}

const LOG_ACTIONS: Record<string, string> = {
  view: "Viewed statement",
  download: "Downloaded statement",
  acknowledge: "Accepted NDA",
  approve: "Approved request",
  decline: "Denied request",
  revoke: "Revoked access",
};
const LOG_KINDS = new Set(["trust", "trust-requests", "trust-rules", "invites"]);

/**
 * Trust Center audit log entries, newest first: who did what to which record
 * and when. Unrelated events and malformed rows are skipped.
 */
export function accessLog(events: TrustRow[], titles: Record<string, string> = {}): AccessLogEntry[] {
  return events
    .filter((e) => LOG_KINDS.has(text(e.kind)) && Object.hasOwn(LOG_ACTIONS, text(e.action)))
    .map((e, i) => {
      const record = text(e.record);
      return {
        id: text(e.id) || String(i),
        when: text(e.updated) || text(e.created) || text(e.at),
        who: text(e.actor) || "System",
        action: LOG_ACTIONS[text(e.action)],
        record: titles[record] || record,
      };
    })
    .sort((a, b) => b.when.localeCompare(a.when));
}

/** Current NDA version the server accepts. */
export { GUEST_AGREEMENT_VERSION as NDA_VERSION } from "../../../selfhost/guest-agreement.mjs";
