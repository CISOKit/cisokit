/**
 * Matches any control to a playbook so every control has concrete
 * step-by-step guidance. Order: known starter key, collector check,
 * explicit domain, title words, linked requirements, test procedure words,
 * then the general fallback.
 */
import { domainKeywords, knownControls, playbooks, requirementDomains } from "./catalog";
import type { ControlPlaybook, PlaybookDomain, PlaybookSubject, ResolvedPlaybook } from "./types";

const isDomain = (value: string | undefined): value is PlaybookDomain =>
  !!value && Object.prototype.hasOwnProperty.call(playbooks, value);

/** First domain whose keywords appear in the text, or null. */
export function domainFromText(text: string | undefined): PlaybookDomain | null {
  if (!text) return null;
  return domainKeywords.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

export function resolvePlaybook(subject: PlaybookSubject): ResolvedPlaybook {
  const pick = (domain: PlaybookDomain, match: ResolvedPlaybook["match"]): ResolvedPlaybook =>
    ({ playbook: playbooks[domain], match });
  const key = subject.key?.trim();
  if (key && knownControls[key.toUpperCase()]) return pick(knownControls[key.toUpperCase()], "key");
  if (key && knownControls[key]) return pick(knownControls[key], "key");
  const check = subject.check?.trim();
  if (check && knownControls[check]) return pick(knownControls[check], "check");
  if (isDomain(subject.domain) && subject.domain !== "general") return pick(subject.domain, "domain");
  const fromTitle = domainFromText(subject.title);
  if (fromTitle) return pick(fromTitle, "title");
  // A control linked to several requirements takes the domain most of them share.
  const votes = new Map<PlaybookDomain, number>();
  for (const requirement of subject.requirements ?? []) {
    const domain = requirementDomains[requirement] ?? domainFromText(requirement);
    if (domain) votes.set(domain, (votes.get(domain) ?? 0) + 1);
  }
  const top = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top) return pick(top[0], "requirement");
  const fromProcedure = domainFromText(subject.procedure) ?? domainFromText(check);
  if (fromProcedure) return pick(fromProcedure, "title");
  return pick("general", "fallback");
}

export function allPlaybooks(): ControlPlaybook[] {
  return Object.values(playbooks);
}

/** Effort and summary for compact surfaces such as an info popover. */
export function playbookBrief(subject: PlaybookSubject) {
  const { playbook } = resolvePlaybook(subject);
  return {
    label: playbook.label,
    summary: playbook.summary,
    how: playbook.steps.slice(0, 3).map(s => s.title),
    effort: playbook.effort,
  };
}
