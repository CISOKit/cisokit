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

export function cadenceDays(control) {
  const days = Number(control?.["Cadence days"]);
  return Number.isInteger(days) && days >= 1 && days <= 3660 ? days : DEFAULT_CADENCE_DAYS;
}

// Fresh until 75 percent of the cadence has passed, Due soon until the cadence ends, then Stale.
export function freshness(updated, days, now = Date.now()) {
  const at = Date.parse(updated);
  if (!Number.isFinite(at)) return "Stale";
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
    const expiry = Date.parse(start) + interval * DAY;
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

  const controlState = new Map();
  for (const control of controls) {
    const linked = [...(evidenceFor.get(control.id) ?? [])];
    const fresh = linked.some((f) => f.object && freshness(f.uploadedAt || f.updated, evidenceCadence(f, cadenceDays(control)), now) !== "Stale");
    const accepted = exceptions.some(e=>e.Control===control.id && e.State==="Approved" && Date.parse(e.Expires)+DAY>now);
    const passed = !platform.has(control.check) && control["Test result"] === "Passed";
    controlState.set(control.id, {
      id: control.id,
      title: control.title,
      ready: passed && fresh,
      reason: accepted && !(passed && fresh) ? "Approved exception" : platform.has(control.check) ? "Platform check only" : !passed ? "Test not passed" : !fresh ? "Evidence missing or stale" : "Ready",
      requirements: 0,
    });
  }

  const rows = requirements.map((requirement) => {
    const links = crosswalk.filter((r) => r.Requirement === requirement && controlState.has(r.Control));
    const states = [...new Set(links.map((l) => l.Control))].map((id) => controlState.get(id));
    for (const s of states) s.requirements++;
    const expired = states.every(s => s.reason !== "Approved exception" &&
      exceptions.some(e => e.State === "Approved" && e.Control === s.id && Date.parse(e.Expires)+DAY <= now));
    const status = states.some(s => s.ready) ? "Covered" : !states.length || expired ? "Gap" : "Partial";
    return { requirement, status, controls: states.map((s) => ({ id: s.id, title: s.title, ready: s.ready, reason: s.reason })) };
  });
  const totals = { Covered: 0, Partial: 0, Gap: 0 };
  for (const r of rows) totals[r.status]++;
  return { rows, totals, freshness: fileState, controls: [...controlState.values()] };
}
