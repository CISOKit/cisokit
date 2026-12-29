import { createHash, randomUUID } from "node:crypto";
import { requirementCatalog } from "../../catalog.mjs";
import { contentDigest, effectivePolicies, policyEligible, VERSION_KIND } from "../policies/lifecycle.mjs";

export const requirementLimit = 300;
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export async function snapshot(db, now) {
  const [working, versions, loaded] = await Promise.all(
    ["policies", VERSION_KIND, "framework-requirements"].map(kind => db.list(kind)));
  const policies = effectivePolicies(working, versions).filter(p => policyEligible(p, now)).sort(byId);
  const requirements = [...requirementCatalog, ...loaded].sort(byId);
  const requirementHash = hash(requirements.map(r => [r.id, r.code, r.title]));
  const inputHash = hash([requirementHash, policies.map(p => [p.id, contentDigest({
    policy: p.id, version: p.version, title: p.title, text: p["Policy text"],
  })])]);
  return { policies, working, inputHash, requirementHash, total: requirements.length, loaded };
}

export async function inputs(db, now, previous) {
  const { loaded, ...input } = await snapshot(db, now);
  // Each last-check timestamp is a persisted position in the rotation.
  // New or edited rows go first, then the least recently checked, tied by ID.
  const prior = new Map(allResults(previous).map(row => [row.requirementId, row]));
  const checked = r => {
    const old = prior.get(r.id);
    return old && old.title === r.title.slice(0, 300) && old.code === (r.code || r.id)
      ? old.checkedAt || previous.startedAt : "";
  };
  const selected = [...requirementCatalog, ...loaded.sort((a, b) =>
    checked(a).localeCompare(checked(b)) || byId(a, b)).slice(0, requirementLimit - requirementCatalog.length)].sort(byId);
  const selectedIds = new Set(selected.map(r => r.id));
  const carried = loaded.filter(r => !selectedIds.has(r.id) && checked(r))
    .map(r => ({ ...prior.get(r.id), checkedAt: checked(r) }));
  return { ...input, carried,
    requirements: selected.map(r => ({
      requirementId: r.id, title: r.title.slice(0, 300), code: r.code || r.id,
    })) };
}

export const allResults = run => [...(run?.results ?? []), ...(run?.carried ?? [])];

const ignored = new Set(["the", "with", "for", "from", "and", "are", "that", "this", "all", "our", "must", "shall"]);
function terms(text) {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(t => !ignored.has(t)));
}

export function passages(policies) {
  const rows = [];
  for (const policy of policies) {
    for (const paragraph of (policy["Policy text"] || "").split(/\r?\n\s*\r?\n/)) {
      const text = paragraph.trim();
      // Score only the visible citation so a match cannot hide beyond its end.
      for (let start = 0; start < text.length; start += 300) {
        const passage = text.slice(start, start + 300).trim();
        if (passage) rows.push({ policyId: policy.id, policyTitle: policy.title, passage, terms: terms(passage) });
      }
    }
  }
  return rows;
}

export function candidates(requirement, rows) {
  const words = [...terms(requirement.title)];
  const code = requirement.code.toLowerCase();
  const top = [];
  for (const row of rows) {
    const matches = words.filter(word => row.terms.has(word)).length;
    const named = code.length >= 3 && row.passage.toLowerCase().includes(code);
    const strong = matches >= 2 && matches * 3 >= words.length * 2;
    const score = matches * 2 + Number(named);
    if (!score || (top.length === 3 && top[2].score >= score)) continue;
    top.push({ ...row, score, status: strong ? "covered" : "partial" });
    top.sort((a, b) => b.score - a.score);
    if (top.length > 3) top.pop();
  }
  return top;
}

export function baseline(input) {
  const rows = passages(input.policies);
  return input.requirements.map(requirement => {
    const [support] = candidates(requirement, rows);
    return { ...requirement, method: "baseline", baselineStatus: support?.status ?? "gap", status: support?.status ?? "gap",
      policyId: support?.policyId ?? null, policyTitle: support?.policyTitle ?? null, passage: support?.passage ?? null };
  });
}

// A legacy enriched row has no recoverable baseline. Exclude it from comparisons.
const baselineOf = row => row.baselineStatus ?? (row.method === "ai" ? null : row.status);

export function summarize(results, previous) {
  const counts = { gap: 0, partial: 0, covered: 0 };
  const baselineCounts = { ...counts };
  const drift = { newGaps: [], resolvedGaps: [], regressions: [] };
  const before = new Map(allResults(previous).map(r => [r.requirementId, baselineOf(r)]));
  for (const row of results) {
    const id = row.requirementId, status = baselineOf(row);
    counts[row.status]++;
    if (!status) continue;
    baselineCounts[status]++;
    const prior = before.get(id);
    if (!previous || prior === null) continue;
    if (status === "gap" && prior !== "gap") drift.newGaps.push(id);
    if (status !== "gap" && prior === "gap") drift.resolvedGaps.push(id);
    if (prior === "covered" && status !== "covered") drift.regressions.push(id);
  }
  return { counts, baselineCounts, drift };
}

// Original draft prompts for the starter catalog. Loaded requirements use
// the same review and evidence obligations with their own subject and code.
const actions = {
  "REQ-01": "obtain the system owner's written authorization before granting access",
  "REQ-02": "disable accounts when employment ends and remove obsolete permissions after transfers",
  "REQ-03": "restore a backup in an isolated environment and verify that the restored records are usable",
  "REQ-04": "require encryption for stored sensitive records and for transfers between systems",
  "REQ-05": "assess each supplier's data handling before sharing internal information",
  "REQ-06": "assign an incident lead, record containment decisions and document follow-up work after recovery",
  "REQ-07": "restrict administrator rights to named accounts with a documented business need",
  "REQ-08": "compare account permissions with current job responsibilities and revoke unnecessary access",
  "REQ-09": "maintain a register of devices and services with a named owner for each entry",
  "REQ-10": "record test results, rollback steps and an independent approval before each production change",
  "REQ-11": "triage reported weaknesses, set repair deadlines and verify completed fixes",
  "REQ-12": "collect security events in a restricted log store and assign staff to investigate alerts",
  "REQ-13": "provide security training at onboarding and annually, recording attendance and follow-up",
  "REQ-14": "assign a reviewer and a review date to each policy and record approval before publication",
  "REQ-15": "document each material risk, its likely impact, the chosen response and a responsible owner",
  "REQ-16": "restrict key administration to designated staff and record each rotation and retirement",
  "REQ-17": "compare deployed settings with approved configurations and investigate deviations",
  "REQ-18": "exercise a service interruption scenario and record recovery times against agreed targets",
  "REQ-19": "block public access to evidence storage and review permissions for every authorized reader",
  "REQ-20": "retain prior file versions for the approved retention period and test recovery of overwritten files",
};

export function suggestion(runId, row) {
  const topic = row.title.slice(0, 220);
  const action = actions[row.requirementId] || "document the scope of " + topic + " and assign a person to verify it";
  return { suggestionId: randomUUID(), runId, requirementId: row.requirementId, policyId: null,
    summary: "Assign responsibility and record a recurring check for " + topic + ".",
    proposedText: topic + " (" + row.code + ")\nThe policy owner must " + action +
      ". Each quarter, record the date, reviewer, evidence and outcome of a check in the review register. " +
      "For each exception, assign a corrective action and due date and track it to closure.",
    state: "Open", source: "baseline", acceptedDraftPolicyId: null };
}
