/**
 * Control playbooks: original, plain-English, vendor-neutral guidance that
 * explains what a control is and how a small team can comply with it.
 * Nothing here quotes a standard. Guidance is written for this product.
 */

export type PlaybookDomain =
  | "access-control"
  | "mfa"
  | "encryption"
  | "logging"
  | "vulnerability"
  | "backup"
  | "incident"
  | "change"
  | "vendor"
  | "policy-training"
  | "network"
  | "asset"
  | "endpoint-physical"
  | "risk"
  | "data-handling"
  | "privacy"
  | "secure-development"
  | "ai-governance"
  | "people"
  | "governance"
  | "general";

/** Rough effort for a first pass, so people can plan their week. */
export type EffortLevel = "quick" | "moderate" | "significant";

export interface PlaybookStep {
  /** Stable within a playbook. Used as the checklist progress key. */
  id: string;
  /** Imperative and short, for example "List every system that holds company data". */
  title: string;
  /** One or two sentences on how to do it. */
  detail: string;
  /** What to keep as proof once the step is done. */
  evidence?: string;
}

export interface ControlPlaybook {
  id: string;
  domain: PlaybookDomain;
  /** Human label for the domain, for example "Access control". */
  label: string;
  /** What the control is, in one sentence. */
  summary: string;
  /** Why it matters, in one sentence a busy founder will read. */
  why: string;
  effort: { level: EffortLevel; estimate: string };
  /** Suggested test cadence in days, used when the control has none. */
  cadenceDays: number;
  steps: PlaybookStep[];
  /** Examples of evidence an auditor would accept. */
  evidence: string[];
  auditorQuestions: [string, string];
  /** Common mistakes to avoid. */
  pitfalls: string[];
  /** Words that suggest a policy covers this domain, for example "access". */
  policyKeywords: string[];
}

export type PlaybookMatch = "key" | "check" | "title" | "requirement" | "domain" | "fallback";

export interface ResolvedPlaybook {
  playbook: ControlPlaybook;
  match: PlaybookMatch;
}

/** The control fields the resolver reads. Every field is optional. */
export interface PlaybookSubject {
  id?: string;
  key?: string;
  check?: string;
  title?: string;
  procedure?: string;
  /** Requirement titles linked through the crosswalk. */
  requirements?: string[];
  /** Explicit domain, for example from a saved setting. */
  domain?: string;
}
