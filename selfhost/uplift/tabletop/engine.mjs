/**
 * Tabletop run engine. Pure functions over plain records so the routes, tests and
 * report share one set of rules.
 *
 * Records:
 *   tabletop-runs        one mutable row per run: frozen scenario copy, position, timer, status
 *   tabletop-responses   one immutable row per answered step, stored with the run as blind index lookup
 *   actions              after-action items, ordinary Remediation rows linked by tabletop and tabletopFinding
 *
 * The server owns the clock. A step's elapsed time is the time already banked before
 * a pause plus the time since the step was last presented, so a pause or a closed tab
 * never counts against the team once the run is paused.
 */
import { createHash, randomUUID } from "node:crypto";
import { validDate } from "../../audit-period.mjs";
import { isActionClosed, verificationState } from "../../risk-register.mjs";
import { currentScenarios, scenarioAt } from "./scenarios.mjs";

export const RUN_KIND = "tabletop-runs";
export const RESPONSE_KIND = "tabletop-responses";
export const POINTS = { best: 10, acceptable: 5, poor: 0, missed: 0 };
export const STEP_POINTS = POINTS.best;
/** Answers this long past the limit are still recorded but flagged as over time. */
export const GRACE_MS = 5000;
/** A timed out step may be closed this early to absorb clock drift between browser and server. */
const EARLY_MS = 2000;
export const MAX_PARTICIPANTS = 20;
export const MAX_EXTENSION_SECONDS = 900;
export const MODES = ["self", "facilitated"];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const fail = (status, code, message) => ({ error: { status, code, message } });
const text = (value, max) => typeof value === "string" && value.trim().length <= max ? value.trim() : null;
const iso = at => new Date(at).toISOString();

/** Stable digest of a scenario version. Key order is the library's own declaration order. */
export function digestOf(scenario) {
  return createHash("sha256").update(JSON.stringify(scenario)).digest("hex");
}

/** Library summary for the hub. Choice quality never leaves the server before a step is answered. */
export function catalog() {
  return currentScenarios().map(s => ({
    key: s.key, version: s.version, title: s.title, summary: s.summary, difficulty: s.difficulty,
    minutes: s.minutes, steps: s.steps.length, categories: [...new Set(s.steps.map(st => st.category))],
    decisionSeconds: s.steps.reduce((sum, st) => sum + st.seconds, 0),
  }));
}

/** Validates a start request and builds the new run row. */
export function startRequest(body, actor, now) {
  const { scenario: key, mode = "self", title = "", participants = [] } = body ?? {};
  const latest = currentScenarios().find(s => s.key === key);
  if (!latest) return fail(400, "unknown-scenario", "Choose a scenario from the library.");
  if (!MODES.includes(mode)) return fail(400, "invalid-mode", "Choose self guided or facilitated.");
  const name = text(title, 120);
  if (name === null) return fail(400, "invalid-title", "Use a title of 120 characters or fewer.");
  if (!Array.isArray(participants) || participants.length > MAX_PARTICIPANTS)
    return fail(400, "invalid-participants", "List up to " + MAX_PARTICIPANTS + " participants.");
  const people = [];
  for (const p of participants) {
    const person = text(p?.name, 80), role = text(p?.role ?? "", 80);
    if (!person || role === null) return fail(400, "invalid-participants", "Give each participant a name of 80 characters or fewer.");
    people.push({ name: person, role });
  }
  if (mode === "self" && people.length) return fail(400, "invalid-participants", "Participants are recorded only in facilitated runs.");
  const at = iso(now);
  const scenario = structuredClone(latest);
  return { value: {
    title: name || latest.title + " " + at.slice(0, 10), scenarioKey: latest.key, scenarioVersion: latest.version,
    scenario, scenarioDigest: digestOf(scenario), mode, facilitator: actor, startedBy: actor, participants: people,
    status: "In progress", step: 0, stepStartedAt: at, stepElapsedMs: 0, extensions: {}, startedAt: at,
    revision: randomUUID(),
  } };
}

/**
 * Integrity of the frozen scenario copy: verified when it matches its own digest and
 * the published library version, mismatch otherwise. A retired version that is no
 * longer in the library is still verified by its stored digest.
 */
export function integrity(run) {
  if (!run?.scenario || digestOf(run.scenario) !== run.scenarioDigest) return "mismatch";
  const published = scenarioAt(run.scenarioKey, run.scenarioVersion);
  if (published && digestOf(published) !== run.scenarioDigest) return "mismatch";
  return "verified";
}

export const currentStep = run => run.scenario.steps[run.step] ?? null;
export const limitMs = (run, step = currentStep(run)) => step ? (step.seconds + (run.extensions?.[step.key] ?? 0)) * 1000 : 0;
export function elapsedMs(run, now) {
  const running = run.status === "In progress" ? Math.max(0, now - Date.parse(run.stepStartedAt)) : 0;
  return (run.stepElapsedMs ?? 0) + running;
}

/** Who may act on a run. Facilitated runs answer to their facilitator; administrators may always take over. */
export const canAct = (run, user, actor) => user?.role === "admin" || (user?.role === "editor" && run.startedBy === actor);

function open(run, status, code) {
  if (run.status !== status) return fail(409, code, status === "In progress"
    ? (run.status === "Paused" ? "This run is paused. Resume it first." : "This run is " + run.status.toLowerCase() + ".")
    : "This run is not paused.");
  return null;
}
function sameStep(run, body) {
  if (body?.step !== run.step) return fail(409, "stale-step", "Another session has moved this run on. Reload to see the current step.");
  return null;
}

/** Records one decision. Returns the immutable response row and the run's next state. */
export function respond(run, id, body, actor, now) {
  const blocked = open(run, "In progress", "not-running") ?? sameStep(run, body);
  if (blocked) return blocked;
  if (integrity(run) !== "verified") return fail(409, "scenario-mismatch", "The stored scenario does not match its digest.");
  const step = currentStep(run);
  const elapsed = elapsedMs(run, now), limit = limitMs(run, step);
  const discussion = text(body.discussion ?? "", 2000);
  if (discussion === null) return fail(400, "invalid-notes", "Keep notes to 2000 characters.");
  let picked = null;
  if (body.choice === null) {
    if (body.timedOut !== true || elapsed < limit - EARLY_MS) return fail(400, "time-remaining", "Choose an option. Time has not run out yet.");
  } else {
    picked = step.choices.find(c => c.key === body.choice);
    if (!picked) return fail(400, "invalid-choice", "Choose one of the listed options.");
  }
  const quality = picked?.quality ?? "missed";
  const response = {
    title: "Tabletop decision", run: id, stepIndex: run.step, stepKey: step.key, choice: picked?.key ?? null, quality,
    points: POINTS[quality], maxPoints: STEP_POINTS, elapsedSeconds: Math.round(elapsed / 1000), limitSeconds: limit / 1000,
    overtime: elapsed > limit + GRACE_MS, discussion, actor, at: iso(now), scenarioVersion: run.scenarioVersion,
  };
  const last = run.step + 1 >= run.scenario.steps.length;
  const next = { ...run, step: run.step + 1, stepStartedAt: iso(now), stepElapsedMs: 0, revision: randomUUID() };
  if (last) Object.assign(next, { status: "Completed", completedAt: iso(now) });
  return { value: { response, run: next, completed: last } };
}

export function pause(run, body, now) {
  const blocked = open(run, "In progress", "not-running") ?? sameStep(run, body);
  if (blocked) return blocked;
  return { value: { ...run, status: "Paused", stepElapsedMs: elapsedMs(run, now), pausedAt: iso(now), revision: randomUUID() } };
}

export function resume(run, body, now) {
  const blocked = open(run, "Paused", "not-paused") ?? sameStep(run, body);
  if (blocked) return blocked;
  const { pausedAt, ...rest } = run;
  return { value: { ...rest, status: "In progress", stepStartedAt: iso(now), revision: randomUUID() } };
}

/** Facilitators may give the room more time on the open step. */
export function extend(run, body) {
  if (run.mode !== "facilitated") return fail(409, "not-facilitated", "Only facilitated runs can extend a decision timer.");
  if (!["In progress", "Paused"].includes(run.status)) return fail(409, "not-running", "This run is " + run.status.toLowerCase() + ".");
  const blocked = sameStep(run, body);
  if (blocked) return blocked;
  const seconds = body.seconds;
  if (!Number.isInteger(seconds) || seconds < 30 || seconds > 600) return fail(400, "invalid-extension", "Extend by 30 to 600 seconds.");
  const key = currentStep(run).key, total = (run.extensions?.[key] ?? 0) + seconds;
  if (total > MAX_EXTENSION_SECONDS) return fail(409, "extension-limit", "This step already has the most extra time allowed.");
  return { value: { ...run, extensions: { ...run.extensions, [key]: total }, revision: randomUUID() } };
}

export function abandon(run, body, actor, now) {
  if (["Completed", "Abandoned"].includes(run.status)) return fail(409, "closed", "This run is already " + run.status.toLowerCase() + ".");
  const reason = text(body?.reason, 500);
  if (!reason) return fail(400, "invalid-reason", "Give a short reason of 500 characters or fewer.");
  return { value: { ...run, status: "Abandoned", abandonedAt: iso(now), abandonedBy: actor, abandonReason: reason,
    stepElapsedMs: elapsedMs(run, now), revision: randomUUID() } };
}

/** Facilitator sign off on a completed run. Once only. */
export function signOff(run, body, actor, now) {
  if (run.status !== "Completed") return fail(409, "not-complete", "Sign off after the last decision.");
  if (run.signedOffAt) return fail(409, "signed", "This report is already signed off.");
  const summary = text(body?.summary, 4000);
  if (!summary) return fail(400, "invalid-summary", "Write a summary of 4000 characters or fewer.");
  return { value: { ...run, summary, signedOffBy: actor, signedOffAt: iso(now), revision: randomUUID() } };
}

/** One response per step: the earliest recorded wins, so a retried request cannot rewrite history. */
export function responsesFor(rows, id) {
  const byStep = new Map();
  for (const r of rows.filter(r => r.run === id).sort((a, b) => a.at.localeCompare(b.at)))
    if (!byStep.has(r.stepIndex)) byStep.set(r.stepIndex, r);
  return [...byStep.values()].sort((a, b) => a.stepIndex - b.stepIndex);
}

export function score(run, responses) {
  const max = run.scenario.steps.length * STEP_POINTS;
  const earned = responses.reduce((sum, r) => sum + r.points, 0);
  const pct = max ? Math.round((earned / max) * 100) : 0;
  return { earned, max, pct, grade: grade(pct), overtime: responses.filter(r => r.overtime).length,
    missed: responses.filter(r => r.quality === "missed").length,
    seconds: responses.reduce((sum, r) => sum + r.elapsedSeconds, 0) };
}

export function grade(pct) {
  if (pct >= 85) return "Well prepared";
  if (pct >= 65) return "Mostly prepared";
  if (pct >= 45) return "Partly prepared";
  return "Significant gaps";
}

const minutes = seconds => Math.max(1, Math.round(seconds / 60)) + " minute" + (Math.round(seconds / 60) > 1 ? "s" : "");

/** After-action findings: every step answered below best, missed or decided over time. */
export function findings(run, responses) {
  const out = [];
  for (const r of responses) {
    const step = run.scenario.steps[r.stepIndex];
    if (!step || (r.quality === "best" && !r.overtime)) continue;
    const picked = step.choices.find(c => c.key === r.choice);
    const severity = ["poor", "missed"].includes(r.quality) ? "High" : r.quality === "acceptable" ? "Medium" : "Low";
    const proposed = picked?.action ||
      (r.quality === "missed" ? "Agree who decides " + step.category.toLowerCase() + " questions and document the first move for this situation."
        : "Rehearse the " + step.title.toLowerCase() + " decision so the team can make it within " + minutes(r.limitSeconds) + ".");
    const detail = r.quality === "missed"
      ? "No decision was made within " + minutes(r.limitSeconds) + "."
      : "Chose: " + picked.label + ". " + picked.feedback + (r.overtime ? " The decision took " + minutes(r.elapsedSeconds) + " against a target of " + minutes(r.limitSeconds) + "." : "");
    out.push({ key: step.key, step: step.title, category: step.category, severity, quality: r.quality, overtime: r.overtime,
      detail, proposed, discussion: r.discussion || "" });
  }
  const rank = { High: 0, Medium: 1, Low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export const findingKeys = (run, responses) => new Set(findings(run, responses).map(f => f.key));

/** Validates an after-action assignment against the run's findings. */
export function assignmentRequest(body, run, responses, existing) {
  if (run.status !== "Completed") return fail(409, "not-complete", "Assign follow up after the last decision.");
  const { finding, title, owner, due } = body ?? {};
  const custom = finding === "custom";
  const known = findings(run, responses).find(f => f.key === finding);
  if (!custom && !known) return fail(400, "unknown-finding", "Choose a finding from this report.");
  if (!custom && existing.some(a => a.tabletopFinding === finding))
    return fail(409, "already-assigned", "This finding already has a remediation action.");
  const name = text(title ?? "", 200) || (known ? known.proposed.slice(0, 200) : "");
  if (!name) return fail(400, "invalid-title", "Give the action a title of 200 characters or fewer.");
  const person = text(owner, 254);
  if (!person) return fail(400, "invalid-owner", "Assign an owner.");
  if (typeof due !== "string" || !validDate(due)) return fail(400, "invalid-due", "Choose a due date.");
  if (existing.length >= 50) return fail(409, "too-many", "This run already has 50 follow up actions.");
  return { value: { title: name, Owner: person, "Due date": due, Status: "Open", Verification: "",
    tabletopFinding: custom ? "custom-" + randomUUID().slice(0, 8) : finding } };
}

/** Tracking view of the Remediation rows raised from a run. */
export function tracking(actions, today) {
  const rows = actions.map(a => ({
    id: a.id, title: a.title, owner: a.Owner || "", due: a["Due date"] || "", status: a.Status || "",
    finding: a.tabletopFinding || "", verification: verificationState(a),
    overdue: !isActionClosed(a.Status) && !!a["Due date"] && a["Due date"] < today,
  }));
  return { rows, open: rows.filter(r => r.verification === "Open").length, overdue: rows.filter(r => r.overdue).length,
    closed: rows.filter(r => r.verification !== "Open").length, verified: rows.filter(r => r.verification === "Verified").length };
}

const reveal = st => ({ key: st.key, title: st.title, category: st.category, seconds: st.seconds, narrative: st.narrative,
  question: st.question, facilitator: st.facilitator, choices: st.choices.map(({ action, ...c }) => c) });

/**
 * What the browser may see. Answered steps reveal every option with its rating.
 * The open step shows options without ratings. Facilitator prompts appear on the
 * open step only for the people who can run it, and on every step once closed.
 */
export function view(run, responses, { now, actingUser }) {
  const closed = ["Completed", "Abandoned"].includes(run.status);
  const steps = run.scenario.steps.map((st, index) => {
    const response = responses.find(r => r.stepIndex === index) ?? null;
    if (response || closed) return { index, state: response ? "answered" : "skipped", ...reveal(st), response };
    if (index !== run.step) return { index, state: "upcoming", key: st.key, title: st.title, category: st.category, seconds: st.seconds };
    const limit = limitMs(run, st), elapsed = elapsedMs(run, now);
    return { index, state: "open", key: st.key, title: st.title, category: st.category, seconds: st.seconds,
      narrative: st.narrative, question: st.question, choices: st.choices.map(c => ({ key: c.key, label: c.label })),
      facilitator: run.mode === "facilitated" && actingUser ? st.facilitator : [],
      limitSeconds: limit / 1000, elapsedMs: elapsed, remainingMs: limit - elapsed };
  });
  return {
    id: run.id, title: run.title, mode: run.mode, status: run.status, step: run.step, startedAt: run.startedAt,
    startedBy: run.startedBy, facilitator: run.facilitator, participants: run.participants ?? [],
    completedAt: run.completedAt ?? null, pausedAt: run.pausedAt ?? null, abandonedAt: run.abandonedAt ?? null,
    abandonReason: run.abandonReason ?? "", summary: run.summary ?? "", signedOffBy: run.signedOffBy ?? null,
    signedOffAt: run.signedOffAt ?? null,
    scenario: { key: run.scenarioKey, version: run.scenarioVersion, title: run.scenario.title, summary: run.scenario.summary,
      difficulty: run.scenario.difficulty, digest: run.scenarioDigest },
    integrity: integrity(run), steps, score: score(run, responses),
  };
}

/** Index row for the run list. */
export function listRow(run, responses, now) {
  const s = score(run, responses);
  const step = currentStep(run);
  return { id: run.id, title: run.title, mode: run.mode, status: run.status, scenario: run.scenario.title,
    version: run.scenarioVersion, startedAt: run.startedAt, startedBy: run.startedBy, completedAt: run.completedAt ?? null,
    progress: responses.length + "/" + run.scenario.steps.length, pct: run.status === "Completed" ? s.pct : null,
    grade: run.status === "Completed" ? s.grade : null, signedOff: !!run.signedOffAt,
    remainingMs: step && ["In progress", "Paused"].includes(run.status) ? limitMs(run, step) - elapsedMs(run, now) : null };
}

const md = value => String(value ?? "").replace(/[\\`*_[\]<>|#]/g, "\\$&").replace(/\r?\n/g, " ");

/** Markdown after-action report. */
export function reportMarkdown(v, findingRows, track) {
  const lines = [
    "# After-action report: " + md(v.title), "",
    "Scenario: " + md(v.scenario.title) + " (version " + v.scenario.version + ")",
    "Mode: " + (v.mode === "facilitated" ? "Facilitated" : "Self guided"),
    "Facilitator: " + md(v.facilitator),
    "Started: " + v.startedAt + (v.completedAt ? " | Completed: " + v.completedAt : ""),
    "Status: " + v.status + (v.integrity === "verified" ? "" : " | Scenario integrity mismatch"),
    "Score: " + v.score.earned + " of " + v.score.max + " (" + v.score.pct + "%), " + v.score.grade,
    "Decision time: " + minutes(v.score.seconds) + ", " + v.score.overtime + " over time, " + v.score.missed + " missed", "",
  ];
  if (v.participants.length) {
    lines.push("## Participants", "");
    for (const p of v.participants) lines.push("- " + md(p.name) + (p.role ? ", " + md(p.role) : ""));
    lines.push("");
  }
  if (v.summary) lines.push("## Facilitator summary", "", md(v.summary), "", "Signed off by " + md(v.signedOffBy) + " on " + v.signedOffAt, "");
  lines.push("## Decisions", "");
  for (const st of v.steps) {
    if (st.state === "upcoming" || st.state === "open") continue;
    const picked = st.choices.find(c => c.key === st.response?.choice);
    lines.push("### " + (st.index + 1) + ". " + md(st.title) + " (" + md(st.category) + ")", "",
      "Decision: " + (picked ? md(picked.label) + " [" + picked.quality + "]" : st.response ? "No decision in time" : "Not reached"));
    if (st.response) lines.push("Time: " + st.response.elapsedSeconds + "s of " + st.response.limitSeconds + "s" + (st.response.overtime ? " (over time)" : ""));
    if (st.response?.discussion) lines.push("Notes: " + md(st.response.discussion));
    lines.push("");
  }
  lines.push("## Findings", "");
  if (!findingRows.length) lines.push("No findings. Every decision met the expected practice in time.", "");
  for (const f of findingRows) lines.push("- " + f.severity + ": " + md(f.step) + ". " + md(f.proposed));
  lines.push("", "## Follow up actions", "");
  if (!track.rows.length) lines.push("None assigned yet.");
  for (const a of track.rows) lines.push("- " + md(a.title) + " | Owner " + md(a.owner) + " | Due " + a.due + " | " + md(a.status) + " | " + a.verification + (a.overdue ? " | Overdue" : ""));
  lines.push("", "Synthetic practice exercise. Scores are illustrative and describe this session only.", "");
  return lines.join("\n");
}
