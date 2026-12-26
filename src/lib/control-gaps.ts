/**
 * Unified "What is missing" checklist for one control. Pure and synchronous,
 * so the Controls list, the playbook drawer and tests all agree.
 * Gaps cover: owner, cadence, linked evidence (missing or stale), tests
 * (never run, failing or overdue), a linked policy and open remediation.
 */

export type Row = Record<string, unknown>;
export type GapSeverity = "high" | "medium" | "low";
export type GapFix = "owner" | "cadence" | "evidence" | "test" | "task" | "policy" | "open-task";

export interface ControlGap {
  id: "owner" | "cadence" | "evidence-missing" | "evidence-stale" | "test-never" | "test-failed" | "test-overdue" | "policy-missing" | "policy-unapproved" | "task-open" | "task-overdue";
  severity: GapSeverity;
  title: string;
  detail: string;
  fix: GapFix;
  /** Button text for the one-click fix. */
  action: string;
  /** Where a link style fix goes, for example a policy or task. */
  href?: string;
}

export interface GapInput {
  control: Row;
  tests?: Row[];
  evidence?: Row[];
  mappings?: Row[];
  policies?: Row[];
  actions?: Row[];
  /** Words that suggest a policy covers this control, from its playbook. */
  policyKeywords?: string[];
  /** Cadence suggested by the playbook, used when the control has none. */
  suggestedCadenceDays?: number;
  now?: number;
}

export type ControlHealth = "Failing" | "Overdue" | "Needs evidence" | "Not tested" | "Needs owner" | "Attention" | "Healthy";

export interface GapReport {
  gaps: ControlGap[];
  health: ControlHealth;
  lastTested: string;
  nextDue: string;
  latestResult: string;
  cadenceDays: number;
  linkedEvidence: Row[];
  openActions: Row[];
  matchedPolicies: Row[];
  /** Done items out of the checks that apply. */
  score: { met: number; total: number };
}

const DAY = 86400000;
const str = (value: unknown) => typeof value === "string" ? value : value instanceof Date ? value.toISOString() : "";
const closed = (status: unknown) => /^(done|closed|complete|completed|resolved)$/i.test(str(status));
const order: Record<GapSeverity, number> = { high: 0, medium: 1, low: 2 };

/** Latest test timestamp for a control: the record field or the newest test row. */
export function lastTestOf(control: Row, tests: Row[] = []) {
  const id = str(control.id);
  // A scheduled assignment must not reset cadence or hide the last completed result.
  const times = tests.filter(t => str(t.control) === id && !(t.source === "assigned" && t.result === "Not run")).map(t => str(t.recordedAt) || str(t.at)).filter(Boolean);
  const stored = str(control["Last tested"]);
  return [stored, ...times].filter(v => Number.isFinite(Date.parse(v))).sort().at(-1) ?? "";
}

/** Result of the newest test, falling back to the stored result once a test date exists. */
export function latestResultOf(control: Row, tests: Row[] = []) {
  const id = str(control.id);
  const newest = tests.filter(t => str(t.control) === id && str(t.result) && !(t.source === "assigned" && t.result === "Not run"))
    .sort((a, b) => (str(a.recordedAt) || str(a.at)).localeCompare(str(b.recordedAt) || str(b.at))).at(-1);
  const stored = str(control["Test result"]);
  const storedAt = str(control["Last tested"]);
  if (newest && (!storedAt || (str(newest.recordedAt) || str(newest.at)) >= storedAt)) return str(newest.result);
  return lastTestOf(control, tests) ? stored || "Not run" : "Not run";
}

/** Evidence files linked to the control directly or through Evidence Mapping. */
export function linkedEvidenceOf(control: Row, evidence: Row[] = [], mappings: Row[] = []) {
  const id = str(control.id);
  const mapped = new Set(mappings.filter(m => str(m.Control) === id).map(m => str(m.Evidence)));
  return evidence.filter(f => str(f.Control) === id || mapped.has(str(f.id)));
}

function stale(file: Row, cadenceDays: number, now: number) {
  const freshness = str(file.freshness);
  if (freshness) return /^(stale|missing)$/i.test(freshness);
  const expires = Date.parse(str(file.expiresAt));
  if (Number.isFinite(expires)) return expires <= now;
  const at = Date.parse(str(file.uploadedAt) || str(file.updated));
  return Number.isFinite(at) && cadenceDays > 0 && at + cadenceDays * DAY < now;
}

/** Policies whose title mentions one of the keywords. */
export function matchingPolicies(policies: Row[] = [], keywords: string[] = []) {
  const words = keywords.map(k => k.toLowerCase()).filter(Boolean);
  if (!words.length) return [];
  return policies.filter(p => {
    const title = str(p.title).toLowerCase();
    return words.some(w => title.includes(w));
  });
}

export function controlGaps(input: GapInput): GapReport {
  const now = input.now ?? Date.now();
  const { control } = input;
  const tests = input.tests ?? [];
  const id = str(control.id);
  const gaps: ControlGap[] = [];
  let total = 0, met = 0;
  const check = (ok: boolean, gap: () => ControlGap) => {
    total++;
    if (ok) met++;
    else gaps.push(gap());
  };

  check(!!str(control.Owner).trim(), () => ({ id: "owner", severity: "high", fix: "owner", action: "Assign owner",
    title: "No owner assigned", detail: "Name the person accountable for this control so reminders and tasks reach someone." }));

  const cadenceDays = Number(str(control["Cadence days"])) || 0;
  check(cadenceDays > 0, () => ({ id: "cadence", severity: "low", fix: "cadence",
    action: input.suggestedCadenceDays ? "Use every " + input.suggestedCadenceDays + " days" : "Set cadence",
    title: "No test cadence", detail: "Set how often this control is tested so CISOKit can tell you when it is due." }));

  const linkedEvidence = linkedEvidenceOf(control, input.evidence, input.mappings);
  const effectiveCadence = cadenceDays || input.suggestedCadenceDays || 0;
  check(linkedEvidence.length > 0, () => ({ id: "evidence-missing", severity: "high", fix: "evidence", action: "Upload evidence",
    title: "No evidence linked", detail: "Attach a dated file or written attestation that shows this control working." }));
  if (linkedEvidence.length) {
    const fresh = linkedEvidence.filter(f => !stale(f, effectiveCadence, now));
    check(fresh.length > 0, () => ({ id: "evidence-stale", severity: "medium", fix: "evidence", action: "Upload a fresh version",
      title: "Evidence is out of date", detail: linkedEvidence.length === 1
        ? "The linked evidence is past its refresh date. Upload a current version."
        : "All " + linkedEvidence.length + " linked files are past their refresh date. Upload a current version." }));
  }

  const lastTested = lastTestOf(control, tests);
  const latestResult = latestResultOf(control, tests);
  const nextDue = lastTested && cadenceDays > 0 ? new Date(Date.parse(lastTested) + cadenceDays * DAY).toISOString() : "";
  if (!lastTested) {
    check(false, () => ({ id: "test-never", severity: "medium", fix: "test", action: "Record a test",
      title: "Never tested", detail: "Run the test procedure once and record the result with a short note." }));
  } else {
    check(!/^(failed|error)$/i.test(latestResult), () => ({ id: "test-failed", severity: "high", fix: "task",
      action: "Create remediation task", title: "Latest test " + latestResult.toLowerCase(),
      detail: "Open a remediation task with an owner and due date, then retest once it is fixed." }));
    check(!nextDue || Date.parse(nextDue) >= now, () => ({ id: "test-overdue", severity: "medium", fix: "test", action: "Record a test",
      title: "Test overdue", detail: "The last test was more than " + cadenceDays + " days ago. Retest and record the result." }));
  }

  const matchedPolicies = matchingPolicies(input.policies, input.policyKeywords);
  if (input.policies && input.policyKeywords?.length) {
    const approved = matchedPolicies.some(p => str(p["Review state"]) === "Approved");
    if (!matchedPolicies.length)
      check(false, () => ({ id: "policy-missing", severity: "low", fix: "policy", action: "Add a policy", href: "/policies",
        title: "No related policy", detail: "Write or adopt a short policy that says this control is expected." }));
    else
      check(approved, () => ({ id: "policy-unapproved", severity: "low", fix: "policy", action: "Review policy",
        href: "/policies#" + str(matchedPolicies[0].id),
        title: "Related policy not approved", detail: "\"" + str(matchedPolicies[0].title) + "\" is not approved yet. Approve it so people can acknowledge it." }));
  }

  const openActions = (input.actions ?? []).filter(a => str(a.control) === id && !closed(a.Status));
  for (const action of openActions.slice(0, 3)) {
    const due = Date.parse(str(action["Due date"]));
    const late = Number.isFinite(due) && due + DAY <= now;
    gaps.push({ id: late ? "task-overdue" : "task-open", severity: late ? "high" : "low", fix: "open-task",
      action: "Open task", href: "/actions#" + str(action.id),
      title: late ? "Remediation task overdue" : "Remediation task open",
      detail: str(action.title) + (str(action["Due date"]) ? ", due " + str(action["Due date"]) : "") });
  }

  gaps.sort((a, b) => order[a.severity] - order[b.severity]);
  const has = (gap: ControlGap["id"]) => gaps.some(g => g.id === gap);
  const health: ControlHealth = has("test-failed") ? "Failing"
    : has("test-overdue") || has("task-overdue") ? "Overdue"
    : has("evidence-missing") || has("evidence-stale") ? "Needs evidence"
    : has("test-never") ? "Not tested"
    : has("owner") ? "Needs owner"
    : gaps.length ? "Attention" : "Healthy";
  return { gaps, health, lastTested, nextDue, latestResult, cadenceDays, linkedEvidence, openActions, matchedPolicies,
    score: { met, total } };
}
