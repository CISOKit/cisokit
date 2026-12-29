import { validPeriod, versionsFor } from "../../audit-period.mjs";
import { fileDeadlines } from "../../coverage.mjs";
import { freshnessBasis } from "../evidence-preview/inventory.mjs";

const deductions = { blocker: 60, major: 20, minor: 5 };
const present = value => typeof value === "string" && !!value.trim();
const terms = text => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.filter(
  word => !["the", "and", "for", "from", "with", "this", "that", "file", "evidence"].includes(word)));

export function grade(findings, previous) {
  if (previous === "missing") return { verdict: "missing", score: 0 };
  const score = Math.max(0, 100 - findings.reduce((sum, item) => sum + deductions[item.severity], 0));
  const has = severity => findings.some(item => item.severity === severity);
  const verdict = previous === "stale" ? "stale"
    : previous === "insufficient" || has("blocker") ? "insufficient"
    : previous === "partial" || score < 80 || has("major") ? "partial" : "sufficient";
  return { score, verdict };
}

export function linkedControls(row, controls, mapping) {
  const ids = new Set([row.Control, ...mapping.filter(m => m.Evidence === row.id).map(m => m.Control)]);
  return controls.filter(control => control.id && ids.has(control.id));
}

function periodsFor(row, controls, audits, requests) {
  const requested = new Set(requests.filter(r => r.evidenceId === row.id).map(r => r.Audit));
  const ids = new Set(controls.map(c => c.id));
  return audits.filter(a => a["Period start"] && validPeriod(a) &&
    (requested.has(a.id) || ids.has(a.Control)));
}

/** Public rubric v1. All inputs are tenant-scoped, and only the current review counts. */
export function rubricVerdict(row, { controls = [], mapping = [], audits = [], requests = [],
  history = [], review, now = Date.now() } = {}) {
  const findings = [], satisfies = [];
  const issue = (severity, title, why, fix) => findings.push({ severity, title, why, fix, source: "rubric" });
  const result = state => ({ rubricVersion: "1", ...grade(findings, state), findings, satisfies });
  if (!row?.object && row?.form !== "attestation") {
    issue("blocker", "No artifact attached", "There is no artifact to inspect.",
      "Attach the source export or seal a written attestation.");
    return result("missing");
  }
  const linked = linkedControls(row, controls, mapping);
  const version = versionsFor(row, history).find(v => v.Object === row.object);
  satisfies.push(row.form === "attestation" ? "Written attestation recorded."
    : "File attached" + (version ? " (version " + version.Version + ")" : "") + ".");

  // A written statement can have its own clock even on older rows without an object.
  const dated = row.object ? row : { ...row, object: true };
  const [{ freshness }] = fileDeadlines([dated], linked, mapping, now);
  const { cadenceDays } = freshnessBasis(row, linked, mapping);
  const window = cadenceDays + "-day cadence";
  if (freshness === "Stale") issue("blocker", "Older than the required cadence",
    "The upload date is invalid or outside the " + window + ".", "Collect a new dated artifact and upload it as a new version.");
  else if (freshness === "Due soon") issue("minor", "Renewal due soon",
    "The last quarter of the " + window + " has started.", "Schedule a new export before the deadline.");
  else satisfies.push("Within the " + window + ".");

  const periods = periodsFor(row, linked, audits, requests);
  if (periods.length) {
    const time = new Date(row.uploadedAt || row.updated).getTime();
    const day = Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : "";
    const outside = periods.find(a => {
      const start = a["Period start"], end = a["Period end"];
      return day < start || day > end || ((row["Period start"] || row["Period end"]) &&
        (!validPeriod(row) || row["Period start"] < start || row["Period end"] > end));
    });
    if (outside) issue("major", "Outside the audit period",
      "The upload or stated dates do not fit " + outside["Period start"] + " through " + outside["Period end"] + " (UTC).",
      "Provide a dated export for that period or select the matching historical version.");
    else satisfies.push("Dates fall within the linked audit periods.");
  }

  for (const [key, label, fix] of [
    ["Description", "description", "Describe the source, scope and reporting period."],
    ["Owner", "owner", "Assign a person who can explain this artifact."],
    ["filename", "filename", "Provide a named source file."],
    ["digest", "digest", "Upload a new version to record its fingerprint."],
  ]) {
    if (!present(row[key])) issue("minor", "Missing " + label, "The record lacks a traceable " + label + ".", fix);
  }
  if (!linked.length) issue("major", "Not mapped to a control",
    "The intended control is unclear.", "Link the artifact to the control it demonstrates.");
  else {
    const words = terms([row.title, row.Description, row.filename].join(" "));
    const unmatched = linked.filter(c => ![...terms([c.title, c["Test procedure"]].join(" "))].some(w => words.has(w)));
    if (unmatched.length) issue("major", "Weak control relevance",
      "No matching terms for " + unmatched.length + " of " + linked.length + " linked controls.",
      "Explain which test steps the artifact demonstrates or correct its links.");
    else satisfies.push("The description, title or filename shares terms with each linked control.");
  }

  if (!present(row.uploadedBy)) issue("minor", "Uploader unknown",
    "The origin cannot be traced to an uploader.", "Record who collected and uploaded the artifact.");
  else if (review?.reviewer && review.reviewer.trim().toLowerCase() === row.uploadedBy.trim().toLowerCase())
    issue("major", "Uploader also reviewed the artifact", "This review lacks independence.",
      "Ask a second person to inspect the evidence.");
  else if (review?.reviewer) satisfies.push("The recorded reviewer differs from the uploader.");
  if (row.practice || ["replay", "practice"].includes(row.source)) issue("major", "Practice evidence",
    "A simulated run cannot demonstrate live operation.", "Collect a production export for the audit window.");
  if (!present(row.digest) && !row.signature && (!row.source || row.source === "manual"))
    issue("major", "Unverified manual upload", "No signature or fingerprint ties the file to its source.",
      "Upload a fresh export and verify its recorded fingerprint.");
  else if (present(row.digest)) satisfies.push("A fingerprint is recorded.");
  return result(freshness === "Stale" ? "stale" : undefined);
}
