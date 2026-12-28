import { libraries } from "./libraries.mjs";
import { requirementCatalog } from "./catalog.mjs";

export const frameworkExamples = libraries.flatMap(({library, links}) =>
  links.flatMap(({ref, baseline}) => baseline.map(id => ({
    library, ref, requirement: requirementCatalog.find(row => row.id === id).title,
  }))));
export function frameworkRows(rows) {
  return frameworkExamples.flatMap(({ library, ref, requirement }) => {
    const row = rows.find(r => r.requirement === requirement);
    return row ? [{ ...row, library, ref }] : [];
  });
}

// Requirement coverage: map a control once and it counts for every requirement it is linked to.
// A platform diagnostic cannot establish that a business control passed.
const platform = new Set(["instance-sealed","storage-private","storage-versioned","key-rotation","export-recent"]);
const DAY = 86400000;
export const DEFAULT_CADENCE_DAYS = 365;

export function cadenceDays(control, fallback = DEFAULT_CADENCE_DAYS) {
  const days = Number(control?.["Cadence days"]);
  return Number.isInteger(days) && days >= 1 && days <= 3660 ? days : fallback;
}

// Require a real calendar day: Date.parse normalizes some impossible dates.
function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function needsReviewDate(row, today) {
  const date = row["Review date"];
  return !validDate(date) || date < today;
}

function timestamp(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== "string" || !validDate(value.slice(0, 10)) ||
      (value.length !== 10 && !/^T(?:[01]\d|2[0-3]):\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value.slice(10)))) return NaN;
  return Date.parse(value);
}

// Scheduled assignments have no execution time. On a tie, never let a pass
// hide a failure or a skipped check recorded at the same instant.
export function latestTests(tests) {
  const latest = new Map();
  for (const test of tests) {
    if (test.source === "assigned" && test.result === "Not run") continue;
    const time = timestamp(test.at);
    const prior = latest.get(test.control);
    if (Number.isFinite(time) && (!prior || time > prior.time ||
        (time === prior.time && prior.result === "Passed")))
      latest.set(test.control, { time, result: test.result });
  }
  return latest;
}

export function testHealth(control, latest, now = Date.now()) {
  const stored = timestamp(control["Last tested"]);
  const useHistory = latest && (!Number.isFinite(stored) || latest.time > stored ||
    (latest.time === stored && latest.result !== "Passed"));
  const time = useHistory ? latest.time : stored;
  const result = useHistory ? latest.result : control["Test result"];
  const diagnostic = platform.has(control.check);
  const dated = Number.isFinite(time) && time <= now;
  // Keep the public monitoring window for tests without an explicit cadence.
  const current = dated && now - time <= cadenceDays(control, 30) * DAY;
  const tested = !diagnostic && current && ["Passed", "Failed"].includes(result);
  const passed = tested && result === "Passed";
  const reason = diagnostic ? "Platform check only" : !result || result === "Not run" ? "Test not passed"
    : !dated ? "Test date missing or invalid" : !current ? "Test overdue"
    : !passed ? "Test not passed" : "Current pass";
  return { result, time, tested, passed, reason };
}

// Fresh until 75 percent of the cadence has passed, Due soon until the cadence ends, then Stale.
export function freshness(updated, days, now = Date.now()) {
  const at = timestamp(updated);
  if (!Number.isFinite(at) || at > now) return "Stale";
  const age = (now - at) / DAY;
  if (age > days) return "Stale";
  return age > days * 0.75 ? "Due soon" : "Fresh";
}

function evidenceCadence(file, controlDays) {
  if (!file["Cadence days"]) return controlDays ?? DEFAULT_CADENCE_DAYS;
  return Math.min(cadenceDays(file), controlDays ?? Infinity);
}

export function fileDeadlines(evidence, controls, mapping, now = Date.now()) {
  const cadence = new Map(controls.map(c => [c.id, cadenceDays(c)]));
  const days = new Map();
  function link(id, control) {
    if (cadence.has(control)) days.set(id, Math.min(days.get(id) ?? Infinity, cadence.get(control)));
  }
  for (const file of evidence) link(file.id, file.Control);
  for (const row of mapping) link(row.Evidence, row.Control);
  return evidence.map(file => {
    const start = file.uploadedAt || file.updated;
    const interval = evidenceCadence(file, days.get(file.id));
    const expiry = timestamp(start) + interval * DAY;
    return {
      ...file,
      expiresAt: file.object && Number.isFinite(expiry) ? new Date(expiry).toISOString() : null,
      freshness: file.object ? freshness(start, interval, now) : "Missing",
    };
  });
}

export function coverage({
  requirements = [],
  controls = [],
  crosswalk = [],
  evidence = [],
  mapping = [],
  exceptions = [],
  tests = [],
  now = Date.now(),
}) {
  evidence = evidence.filter(file=>!file.practice && !file.archivedAt && !file.supersededBy && file.source!=="replay");
  const byId = new Map(controls.map((c) => [c.id, c]));
  const evidenceFor = new Map();
  const link = (controlId, file) => {
    if (!byId.has(controlId)) return;
    if (!evidenceFor.has(controlId)) evidenceFor.set(controlId, new Set());
    evidenceFor.get(controlId).add(file);
  };
  const files = new Map(evidence.map((f) => [f.id, f]));
  for (const file of evidence) link(file.Control, file);
  for (const m of mapping) if (files.has(m.Evidence)) link(m.Control, files.get(m.Evidence));

  const fileState = { Fresh: 0, "Due soon": 0, Stale: 0 };
  for (const file of fileDeadlines(evidence, controls, mapping, now))
    fileState[file.object ? file.freshness : "Stale"]++;

  const latest = latestTests(tests);
  const controlState = new Map();
  for (const control of controls) {
    const linked = [...(evidenceFor.get(control.id) ?? [])];
    const fresh = linked.some((f) => f.object && freshness(f.uploadedAt || f.updated, evidenceCadence(f, cadenceDays(control)), now) !== "Stale");
    const accepted = exceptions.some(e=>e.Control===control.id && e.State==="Approved" && (e.expires_at ? Date.parse(e.expires_at) : Date.parse(e.Expires)+DAY)>now);
    const test = testHealth(control, latest.get(control.id), now);
    const ready = test.passed && fresh;
    controlState.set(control.id, {
      id: control.id,
      title: control.title,
      testResult: test.result, tested: test.tested, ready,
      reason: ready ? "Ready" : accepted ? "Approved exception" : !test.passed ? test.reason : "Evidence missing or stale",
      requirements: 0,
    });
  }

  const rows = requirements.map((requirement) => {
    const links = crosswalk.filter((r) => r.Requirement === requirement && controlState.has(r.Control));
    const states = [...new Set(links.map((l) => l.Control))].map((id) => controlState.get(id));
    for (const s of states) s.requirements++;
    const expired = states.every(s => s.reason !== "Approved exception" &&
      exceptions.some(e => e.State === "Approved" && e.Control === s.id && (e.expires_at ? Date.parse(e.expires_at) : Date.parse(e.Expires)+DAY) <= now));
    const status = states.some(s => s.ready) ? "Covered" : !states.length || expired ? "Gap" : "Partial";
    return { requirement, status, controls: states.map((s) => ({ id: s.id, title: s.title, tested: s.tested, ready: s.ready, reason: s.reason })) };
  });
  const totals = { Covered: 0, Partial: 0, Gap: 0 };
  for (const r of rows) totals[r.status]++;
  return { rows, totals, freshness: fileState, controls: [...controlState.values()] };
}

// Older snapshots may predate checks that are now in the catalog.
export function snapshotResults(checks = {}, catalog = []) {
  const definitions = new Map(catalog.map(check => [check.id, check]));
  const ids = new Set([...Object.keys(checks), ...definitions.keys()]);
  return [...ids].map(id => ({
    id,
    label: definitions.get(id)?.label ?? id.replaceAll("-", " "),
    collector: definitions.get(id)?.collector ?? "",
    result: checks[id]?.result || "Not run",
    detail: checks[id]?.detail ?? "No result recorded",
  }));
}

// Keep skipped work distinct from checks that lack a usable source.
export function summarizeChecks(checks) {
  const counts = { passed: 0, failed: 0, errored: 0, skipped: 0, unavailable: 0 };
  for (const check of checks) {
    if (check?.result === "Passed") counts.passed++;
    else if (check?.result === "Failed") counts.failed++;
    else if (check?.result === "Error") counts.errored++;
    else if (check?.result === "Skipped" || (check?.result === "Not run" &&
      !/unavailable|not connected|connection to run|runs on AWS|age unknown|larger than/i.test(check.detail || "")))
      counts.skipped++;
    else counts.unavailable++;
  }
  const complete = checks.length > 0 && counts.passed === checks.length;
  const status = counts.errored || counts.failed ? "Degraded" : complete ? "Operational" : "Unknown";
  const headline = !checks.length ? "No automated checks ran" : complete ? "All automated checks passed"
    : status === "Degraded" ? "Some automated checks need attention" : "Automated checks incomplete";
  const title = headline + " (" + Object.entries(counts).map(([name, n]) => n + " " + name).join(", ") + ")";
  return { counts, status, title };
}
