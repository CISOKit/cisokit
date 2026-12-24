/**
 * Client side checks for the Trust Center allowlist and the public access
 * request form. They mirror `selfhost/trust-access.mjs` (trustRule) and
 * `selfhost/workflows.mjs` (trustRequest) so the form can explain a problem
 * before submitting. The server repeats every check and stays the authority.
 */
import type { TrustRow } from "@/lib/trust-center/access";

export const RULE_TYPES = ["domain", "email", "company"] as const;
export type RuleType = (typeof RULE_TYPES)[number];
export const RULE_MODES = ["manual", "auto"] as const;
export type RuleMode = (typeof RULE_MODES)[number];

export const RULE_TYPE_LABELS: Record<RuleType, string> = {
  domain: "Verified domain",
  email: "Email",
  company: "Company",
};
export const RULE_MODE_LABELS: Record<RuleMode, string> = {
  manual: "Manual review",
  auto: "Preapprove",
};

export interface AllowlistRule {
  type: RuleType;
  value: string;
  mode: RuleMode;
}

const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$/;
const EMAIL = /^[^@\s]+@[^@\s]+$/;

export type RuleCheck = { ok: true; rule: AllowlistRule } | { ok: false; error: string };

export function checkRule(input: { type?: unknown; value?: unknown; mode?: unknown }): RuleCheck {
  const type = input.type as RuleType;
  const mode = input.mode as RuleMode;
  if (!RULE_TYPES.includes(type)) return { ok: false, error: "Choose what to match by." };
  if (!RULE_MODES.includes(mode)) return { ok: false, error: "Choose manual review or preapprove." };
  const raw = typeof input.value === "string" ? input.value.trim() : "";
  if (!raw) return { ok: false, error: "Enter the value to match." };
  if (raw.length > 254) return { ok: false, error: "Use 254 characters or fewer." };
  const value = raw.toLowerCase();
  if (type === "email" && (!EMAIL.test(value) || !DOMAIN.test(value.split("@")[1] ?? ""))) {
    return { ok: false, error: "Enter a full email address, for example security@example.com." };
  }
  if (type === "domain") {
    if (value.includes("@")) return { ok: false, error: "Enter only the domain, for example example.com." };
    if (!DOMAIN.test(value)) return { ok: false, error: "Enter a domain such as example.com." };
  }
  // A company name is self asserted, so it can route a request but never preapprove it.
  if (type === "company" && mode === "auto") {
    return { ok: false, error: "Company names are self reported. Use manual review, or match an administrator-approved domain." };
  }
  return { ok: true, rule: { type, value, mode } };
}

/** Active rules sorted for display: email, then domain, then company, then by value. */
export function activeRules(rules: TrustRow[]): (AllowlistRule & { id: string })[] {
  const order: Record<RuleType, number> = { email: 0, domain: 1, company: 2 };
  return rules
    .filter((r) => r.active !== false && typeof r.id === "string")
    .map((r) => ({ id: r.id as string, ...checkRule(r) }))
    .filter((r): r is { id: string; ok: true; rule: AllowlistRule } => r.ok)
    .map((r) => ({ id: r.id, ...r.rule }))
    .sort((a, b) => order[a.type] - order[b.type] || a.value.localeCompare(b.value));
}

export interface AccessRequestInput {
  name?: string;
  email?: string;
  company?: string;
  reason?: string;
  documents?: string;
}

/** Body for `POST /api/public/request`. Field names follow the server. */
export interface AccessRequestBody {
  email: string;
  title: string;
  reason?: string;
  name?: string;
  documents?: string;
}

export type RequestCheck =
  | { ok: true; body: AccessRequestBody }
  | { ok: false; errors: Partial<Record<keyof AccessRequestInput, string>> };

const trim = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function checkAccessRequest(input: AccessRequestInput): RequestCheck {
  const errors: Partial<Record<keyof AccessRequestInput, string>> = {};
  const email = trim(input.email);
  const company = trim(input.company);
  const name = trim(input.name);
  const reason = trim(input.reason);
  const documents = trim(input.documents);
  if (!EMAIL.test(email) || !DOMAIN.test((email.split("@")[1] ?? "").toLowerCase())) {
    errors.email = "Enter your work email.";
  }
  if (!company) errors.company = "Enter your company.";
  else if (company.length > 200) errors.company = "Use 200 characters or fewer.";
  if (name.length > 500) errors.name = "Use 500 characters or fewer.";
  if (documents.length > 500) errors.documents = "Use 500 characters or fewer.";
  if (reason.length > 2000) errors.reason = "Use 2000 characters or fewer.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    body: {
      email,
      title: company,
      ...(reason ? { reason } : {}),
      ...(name ? { name } : {}),
      ...(documents ? { documents } : {}),
    },
  };
}
