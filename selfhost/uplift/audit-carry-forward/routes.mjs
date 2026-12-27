import { createHash, randomUUID } from "node:crypto";
import { validDate, validPeriod } from "../../audit-period.mjs";
import { fileDeadlines } from "../../coverage.mjs";
import { verifiedBytes } from "../../auditor-attachments.mjs";
import { reviewFields } from "../evidence-storage/review.mjs";
import { addDays, daysBetween, engagementOf, requestOwner, scopeControls, stageOf } from "../audits/engagement.mjs";

const fail = (status, message, extra) => ({ status, body: { message, ...extra } });
const date = value => typeof value === "string" && validDate(value);

async function reference(row, file, audit, readObject) {
  const start = audit["Period start"], end = audit["Period end"];
  if (!row.evidenceId && !row.objectId && !row.attachment) return {};
  if (["requests", "receipt"].includes(row.mode) || row.form === "receipt")
    return { warning: "Mapping receipt only. Collect the missing evidence." };
  if (audit.practice || (row["Auditor email"] && row["Auditor email"] !== audit["Auditor email"]))
    return { warning: "Confirm the audience before sharing evidence again." };
  if (!file || file.archivedAt || file.supersededBy || file.practice || file.source === "replay" ||
      file.internal || file.internalOnly || file.staffOnly || !file.uploadedBy ||
      !["file", "attestation"].includes(file.form || "file"))
    return { warning: "Evidence unavailable for reuse." };
  if (!file.object || file.object !== row.objectId || !file.digest || file.digest !== row.evidenceDigest ||
      (row.acceptedDigest && row.acceptedDigest !== file.digest))
    return { warning: "The evidence version changed. Review the current file." };
  if (stageOf(row) === "revision" || file.decision === "Needs changes")
    return { warning: "Evidence needs revision." };
  if (file.freshness === "Stale" || !file.expiresAt || file.expiresAt.slice(0,10) < start ||
      Date.parse(file.uploadedAt || file.updated) >= Date.parse(end) + 86400000)
    return { warning: "Stale or outside the new period. Collect fresh evidence." };
  if (!await verifiedBytes(row, readObject).catch(() => null))
    return { warning: "The stored file could not be verified." };
  return {
    pin: { evidenceId: file.id, objectId: file.object, evidenceDigest: file.digest,
      form: file.form || "file", mode: "files", Sample: file.title },
    expires: file.expiresAt.slice(0,10),
  };
}

// Both operations use the same projection. No client-supplied request or object IDs are trusted.
export async function carryForward(store, sourceId, input, actor, readObject, create) {
  const source = await store.lockRecord("audits", sourceId);
  if (!source) return fail(404, "Audit unavailable.");
  const { start, end, title, token } = input || {};
  if (!date(start) || !date(end) || start > end || !validPeriod(source) ||
      (source["Period end"] && start <= source["Period end"]))
    return fail(400, "Choose a valid period after the source audit.");
  if (typeof title !== "string" || !title.trim() || title.length > 300)
    return fail(400, "Enter an audit title of up to 300 characters.");
  const existing = (await store.list("audits")).find(a =>
    ((a.prior_audit_id || a.priorAuditId) === sourceId && a["Period start"] === start && a["Period end"] === end) ||
    (a.carryForward?.source === sourceId && a.carryForward.start === start && a.carryForward.end === end));
  if (existing) return fail(409, "This period has already been created.", { existing: existing.id });

  const controls = await store.list("controls");
  const scope = scopeControls(source);
  const rows = (await store.list("auditor")).filter(r => r.Audit === sourceId)
    .sort((a,b) => a.id.localeCompare(b.id));
  const active = rows.filter(r => stageOf(r) !== "withdrawn");
  if (!source.Control || scope.some(id => !controls.some(c => c.id === id)) ||
      active.some(r => r.Control && !scope.includes(r.Control)))
    return fail(409, "Check the source audit controls and request scope before continuing.");
  if (active.length && !source["Auditor email"]) return fail(409, "The source audit needs an auditor email.");

  const { lead, objectives, responseDays } = engagementOf(source);
  const audit = { title: title.trim(), Control: source.Control, Scope: source.Scope || "",
    Frequency: source.Frequency || "", "Auditor email": source["Auditor email"] || "",
    "Period start": start, "Period end": end, "Due date": "", prior_audit_id: sourceId,
    engagement: { lead, objectives, responseDays, controls: scope.slice(1), milestones: {} },
    ...(source.practice && { practice: true }) };
  const ids = [...new Set(active.map(r => r.evidenceId).filter(Boolean))].sort();
  const vault = [];
  for (const id of ids) {
    const file = await store.lockRecord("evidence-vault", id, true);
    if (file) vault.push(file);
  }
  const review = await reviewFields(store, actor, true);
  const files = new Map(fileDeadlines(vault, controls, await store.list("evidence-mapping"))
    .map(f => [f.id, { ...f, decision: review(f).decision }]));
  const requests = [];
  for (const row of active) {
    const { pin, warning, expires } = await reference(row, files.get(row.evidenceId), audit, readObject);
    const offset = date(row["Due date"]) && date(source["Period start"])
      ? daysBetween(source["Period start"], row["Due date"]) : responseDays;
    const due = addDays(start, Math.max(0, offset));
    requests.push({ source: row.id, warning, expires, data: {
      title: row.title, "Evidence request": row["Evidence request"] || "", Control: row.Control || source.Control,
      assignee: requestOwner(row, source, controls), "Auditor email": audit["Auditor email"],
      "Due date": date(due) ? due : "", Status: "Open", Response: "", Sample: "",
      Method: "Carried forward for a new review", ...pin,
    } });
  }
  const names = scope.map(id => controls.find(c => c.id === id).title);
  const skipped = rows.length - active.length;
  const revision = createHash("sha256").update(JSON.stringify({ audit, names, requests, skipped })).digest("hex");
  if (!create) return { status: 200, body: { token: revision, controls: names, skipped,
    scope: audit.Scope, lead, auditor: audit["Auditor email"], objectives,
    requests: requests.map(({ data, warning, expires }) => ({ title: data.title, owner: data.assignee,
      description: data["Evidence request"], control: names[scope.indexOf(data.Control)],
      due: data["Due date"], evidence: data.Sample, expires, warning })) } };
  if (token !== revision) return fail(409, "The preview changed. Review the period again before creating it.");

  const at = new Date().toISOString();
  const warnings = requests.filter(r => r.warning).map(r => ({ title: r.data.title, reason: r.warning }));
  const id = await store.put("audits", { ...audit,
    engagement: { ...audit.engagement, revision: randomUUID(), updatedBy: actor, updatedAt: at },
    carryForward: { source: sourceId, start, end, warnings, at, actor } });
  for (const request of requests)
    await store.put("auditor", { ...request.data, Audit: id, priorRequestId: request.source });
  await store.put("events", { title: "Carry forward audit", kind: "audits", action: "carry-forward",
    record: id, actor, source: sourceId, requests: requests.length, flagged: warnings.length });
  return { status: 201, body: { id } };
}

export function mountCarryForward(app, { db, adminOnly, actorOf, readObject }) {
  const handle = create => async (req, res) => {
    const result = await db.transaction(store =>
      carryForward(store, req.params.id, req.body, actorOf(req.user), readObject, create));
    res.status(result.status).json(result.body);
  };
  app.post("/api/audits/:id/carry-forward/preview", adminOnly, handle(false));
  app.post("/api/audits/:id/carry-forward", adminOnly, handle(true));
}
