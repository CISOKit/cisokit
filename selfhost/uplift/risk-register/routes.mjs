/**
 * Enterprise Risk Register routes: recurring reviews, transfer and avoidance
 * completion, closure, reopening, risk remediation with independent
 * verification, a field level timeline and the register CSV export.
 *
 * Every route names its role check. Each mutation locks the record, compares
 * the revision the browser read, writes a history snapshot and an event in the
 * same transaction as the change.
 */
import { randomUUID } from "node:crypto";
import { can } from "../../policy.mjs";
import { sections } from "../../model.mjs";
import {
  acceptanceExpiry, acceptanceRationale, closureBlockers, completionBlockers, isActionClosed,
  lifecycleStatus, nextReviewDate, revisionChanges, riskAssessment, validDay, verificationState,
} from "../../risk-register.mjs";

export const NOTE_LIMIT = 2000;
export const TITLE_LIMIT = 300;
export const REVIEW_LOG_LIMIT = 50;
const RISK_FIELDS = ["title", ...sections.risks.slice(1)];
// Risk events written without a risk snapshot. Every other update event pairs with one snapshot.
const UNSNAPSHOTTED = new Set(["create", "remediation-added", "remediation-closed", "remediation-verified", "remediation-rejected"]);
const FORMULA = /^[\s\p{Cf}\p{Cc}]*[=+\-@\t\r\n]/u;

const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const optionalText = (value, max) => value === undefined || value === "" || (typeof value === "string" && value.length <= max);
const day = () => new Date().toISOString().slice(0, 10);
const strip = ({ id, updated, ...data }) => data;
const timeOf = row => {
  const value = row.at || row.updated;
  return value instanceof Date ? value.toISOString() : String(value ?? "");
};
const fail = (status, code, message, extra = {}) => ({ status, body: { code, message, ...extra } });

/** One CSV cell, quoted, with spreadsheet formulas neutralized. */
export function csvCell(value) {
  let s = value === null || value === undefined ? "" : String(value);
  s = s.replace(/\r\n?/g, "\n");
  if (FORMULA.test(s.normalize("NFKC"))) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}

export const EXPORT_COLUMNS = ["ID", "Title", "Description", "Category", "Risk tier", "Parent risk", "Priority", "Risk source",
  "Owner", "Treatment owner", "Lifecycle", "Response", "Treatment", "Likelihood", "Impact", "Inherent score", "Inherent level",
  "Residual likelihood", "Residual impact", "Residual score", "Residual level", "Acceptance status", "Acceptance rationale",
  "Acceptance expiry", "Accepted by", "Accepted at", "Transferred to", "Completed at", "Completed by", "Completion note",
  "Remediation due date", "Review date", "Review frequency", "Review state", "Last reviewed", "Last reviewed by",
  "Mitigating controls", "Linked evidence", "Remediation actions", "Open actions", "Overdue actions", "Awaiting verification",
  "Closed at", "Closed by", "Closure reason", "Updated"];

/** The register as CSV rows. Missing residual assessments export as Unassessed, never as a middle value. */
export function exportRows(risks, { actions = [], controls = [], evidence = [] } = {}, today = day()) {
  const titles = list => new Map(list.map(r => [r.id, r.title || r.id]));
  const riskTitles = titles(risks), controlTitles = titles(controls), evidenceTitles = titles(evidence);
  const names = (value, map) => String(value || "").split(",").map(s => s.trim()).filter(Boolean)
    .map(id => map.get(id) || "Missing record").join("; ");
  const rows = [...risks].sort((a, b) => (a.title || "").localeCompare(b.title || "")).map(r => {
    const a = riskAssessment(r, actions, today);
    return [r.id, r.title, r.Description, r.Category, r["Risk tier"], r["Parent risk"] ? riskTitles.get(r["Parent risk"]) || "Missing record" : "",
      r.Priority, r["Risk source"], r.Owner, r["Treatment owner"], a.lifecycle, r.Response, r.Treatment, r.Likelihood, r.Impact,
      a.inherentScore ?? "Unassessed", a.inherentLevel ?? "Unassessed", r["Residual likelihood"], r["Residual impact"],
      a.residualScore ?? "Unassessed", a.residualLevel ?? "Unassessed", a.acceptance ?? "",
      r.Response === "Accept" ? acceptanceRationale(r) : r["Acceptance rationale"], r.Response === "Accept" ? acceptanceExpiry(r) : r["Acceptance expiry"],
      r.acceptedBy, r.acceptedAt, r["Transferred to"], r.completedAt, r.completedBy, r.completionNote,
      r["Remediation due date"], r["Review date"], r["Review frequency"], a.reviewState ?? "Closed", r.lastReviewedAt, r.lastReviewedBy,
      names(r["Mitigating controls"], controlTitles), names(r["Linked evidence"], evidenceTitles),
      a.remediation.total, a.remediation.open, a.remediation.overdue, a.remediation.awaitingVerification,
      r.closedAt, r.closedBy, r.closureReason, timeOf({ updated: r.updated })];
  });
  return [EXPORT_COLUMNS, ...rows];
}

export function csvDocument(rows) {
  return "﻿" + rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/**
 * Risk events joined with the field changes from the history snapshot written in
 * the same transaction. Newest first.
 */
export function riskTimeline(id, { current, events = [], history = [] }) {
  const ordered = list => [...list].sort((a, b) => timeOf(a).localeCompare(timeOf(b)));
  const own = ordered(events.filter(e => e.kind === "risks" && e.record === id));
  const snapshots = ordered(history.filter(h => h.kind === "risks" && h.previous?.id === id));
  const states = [...snapshots.map(h => h.previous), current].filter(Boolean);
  const changes = snapshots.map((_, i) => revisionChanges(states[i], states[i + 1], RISK_FIELDS));
  const paired = own.filter(e => !UNSNAPSHOTTED.has(e.action));
  // Align from the most recent write so imported events without snapshots do not shift recent changes.
  const offset = changes.length - paired.length;
  const byEvent = new Map(paired.map((e, i) => [e, changes[i + offset] ?? []]));
  return own.map(e => ({
    when: timeOf(e), actor: e.actor || "System", action: e.action || "",
    ...(e.note ? { note: e.note } : {}), ...(e.detail ? { detail: e.detail } : {}),
    changes: byEvent.get(e) ?? [],
  })).reverse().slice(0, 200);
}

export function mountRiskRegister(app, { db, actorOf }) {
  const staffOnly = (req, res, next) => (can(req.user.role, "staff") ? next() : res.sendStatus(403));
  const writer = kind => (req, res, next) => (can(req.user.role, "write", kind) ? next() : res.sendStatus(403));
  const send = (res, outcome) => outcome.status === 200 ? res.json(outcome.body) : res.status(outcome.status).json(outcome.body);
  const stale = () => fail(409, "stale-risk", "This risk changed while you were working on it. Reload and try again.");

  // Locks the risk and checks the revision the browser read, then runs the change.
  const withRisk = (req, work) => db.transaction(async store => {
    const risk = await store.lockRecord("risks", req.params.id);
    if (!risk) return fail(404, "not-found", "This risk no longer exists.");
    if (!risk.revision || risk.revision !== req.body?.revision) return stale();
    return work(store, risk);
  });
  const saveRisk = async (store, risk, next, event) => {
    await store.put("history", { kind: "risks", previous: risk });
    const revision = randomUUID();
    await store.put("risks", { ...strip(next), revision }, risk.id);
    await store.put("events", { title: event.title, kind: "risks", record: risk.id, ...event });
    return { status: 200, body: { id: risk.id, revision } };
  };

  app.get("/api/risks/export.csv", staffOnly, async (req, res) => {
    if (!can(req.user.role, "read", "risks")) return res.sendStatus(403);
    const [risks, actions, controls, evidence] = await Promise.all(["risks", "actions", "controls", "evidence-vault"].map(k => db.list(k)));
    const wanted = typeof req.query.ids === "string" && req.query.ids ? new Set(req.query.ids.split(",").slice(0, 2000)) : null;
    const rows = exportRows(wanted ? risks.filter(r => wanted.has(r.id)) : risks, {
      actions: can(req.user.role, "read", "actions") ? actions : [],
      controls: can(req.user.role, "read", "controls") ? controls : [],
      evidence: can(req.user.role, "read", "evidence-vault") ? evidence : [],
    });
    res.set("Cache-Control", "no-store").type("text/csv; charset=utf-8")
      .attachment("risk-register-" + day() + ".csv").send(csvDocument(rows));
  });

  app.get("/api/risks/:id/timeline", staffOnly, async (req, res) => {
    if (!can(req.user.role, "read", "risks")) return res.sendStatus(403);
    const current = (await db.list("risks")).find(r => r.id === req.params.id);
    if (!current) return res.sendStatus(404);
    const [events, history] = await Promise.all([db.list("events"), db.list("history")]);
    res.json(riskTimeline(current.id, { current, events, history }));
  });

  // Records a periodic review and schedules the next one from the cadence or an explicit date.
  app.post("/api/risks/:id/review", writer("risks"), async (req, res) => {
    const { note, nextReview } = req.body ?? {};
    if (!text(note, NOTE_LIMIT)) return send(res, fail(400, "note-required", "Summarize what the review found."));
    if (nextReview !== undefined && nextReview !== "" && !validDay(nextReview))
      return send(res, fail(400, "invalid-date", "Enter the next review as a valid date."));
    const actor = actorOf(req.user), at = new Date().toISOString(), today = at.slice(0, 10);
    send(res, await withRisk(req, async (store, risk) => {
      if (risk.closedAt) return fail(409, "closed-risk", "This risk is closed. Reopen it before reviewing.");
      const next = nextReview || nextReviewDate(today, risk["Review frequency"]);
      if (!next) return fail(400, "next-review-required", "Choose a review frequency or enter the next review date.");
      if (next <= today) return fail(400, "invalid-date", "Schedule the next review after today.");
      const { inherentScore, residualScore } = riskAssessment(risk, [], today);
      const updated = { ...risk, "Review date": next, lastReviewedAt: at, lastReviewedBy: actor,
        reviews: [...(risk.reviews || []), { at, by: actor, note: note.trim(), inherentScore, residualScore, next }].slice(-REVIEW_LOG_LIMIT) };
      // An acceptance that expires on the review date needs a fresh approval when the date moves.
      if (risk.Response === "Accept" && !risk["Acceptance expiry"]) { delete updated.acceptedBy; delete updated.acceptedAt; }
      return saveRisk(store, risk, updated, { title: "Risk review", action: "review", actor, note: note.trim(), detail: "Next review " + next });
    }));
  });

  // Records that a transfer or avoidance decision has been carried out.
  app.post("/api/risks/:id/complete", writer("risks"), async (req, res) => {
    const { note } = req.body ?? {};
    if (!text(note, NOTE_LIMIT)) return send(res, fail(400, "note-required", "Describe how the decision was carried out."));
    const actor = actorOf(req.user), at = new Date().toISOString();
    send(res, await withRisk(req, async (store, risk) => {
      const blockers = completionBlockers(risk);
      if (blockers.length) return fail(409, "completion-blocked", blockers[0], { blockers });
      return saveRisk(store, risk, { ...risk, completedAt: at, completedBy: actor, completionNote: note.trim(), completedResponse: risk.Response },
        { title: "Risk " + (risk.Response === "Transfer" ? "transfer" : "avoidance") + " complete", action: "complete", actor, note: note.trim() });
    }));
  });

  app.post("/api/risks/:id/close", writer("risks"), async (req, res) => {
    const { reason } = req.body ?? {};
    if (!text(reason, NOTE_LIMIT)) return send(res, fail(400, "reason-required", "Explain why this risk can close."));
    const actor = actorOf(req.user), at = new Date().toISOString();
    send(res, await withRisk(req, async (store, risk) => {
      const [actions, risks] = await Promise.all([store.list("actions"), store.list("risks")]);
      const blockers = closureBlockers(risk, { actions, risks });
      if (blockers.length) return fail(409, "closure-blocked", blockers[0], { blockers });
      return saveRisk(store, risk, { ...risk, closedAt: at, closedBy: actor, closureReason: reason.trim(),
        closedLifecycle: lifecycleStatus(risk, actions, at.slice(0, 10)) }, { title: "Risk closed", action: "close", actor, note: reason.trim() });
    }));
  });

  app.post("/api/risks/:id/reopen", writer("risks"), async (req, res) => {
    const { reason } = req.body ?? {};
    if (!text(reason, NOTE_LIMIT)) return send(res, fail(400, "reason-required", "Explain why this risk is reopening."));
    const actor = actorOf(req.user), at = new Date().toISOString();
    send(res, await withRisk(req, async (store, risk) => {
      if (!risk.closedAt) return fail(409, "not-closed", "This risk is already open.");
      const { closedAt, closedBy, closureReason, closedLifecycle, acceptedBy, acceptedAt, ...open } = risk;
      // Reopening starts a fresh decision, so an earlier acceptance approval does not carry.
      open.closures = [...(risk.closures || []), { closedAt, closedBy, reason: closureReason, reopenedAt: at, reopenedBy: actor, reopenReason: reason.trim() }]
        .slice(-REVIEW_LOG_LIMIT);
      return saveRisk(store, risk, open, { title: "Risk reopened", action: "reopen", actor, note: reason.trim() });
    }));
  });

  // Adds a remediation action to an open risk with its own owner, deadline and verification criteria.
  app.post("/api/risks/:id/actions", writer("actions"), async (req, res) => {
    const body = req.body ?? {};
    if (!can(req.user.role, "write", "risks")) return res.sendStatus(403);
    if (!text(body.title, TITLE_LIMIT)) return send(res, fail(400, "title-required", "Name the remediation action."));
    if (!optionalText(body.Owner, TITLE_LIMIT) || !optionalText(body.Verification, NOTE_LIMIT))
      return send(res, fail(400, "invalid-action", "Shorten the owner or verification text."));
    if (body["Due date"] && !validDay(body["Due date"])) return send(res, fail(400, "invalid-date", "Enter the deadline as a valid date."));
    const actor = actorOf(req.user);
    send(res, await db.transaction(async store => {
      const risk = await store.lockRecord("risks", req.params.id);
      if (!risk) return fail(404, "not-found", "This risk no longer exists.");
      if (risk.closedAt) return fail(409, "closed-risk", "This risk is closed. Reopen it before adding remediation.");
      const action = { risk: risk.id, title: body.title.trim(), Owner: (body.Owner || "").trim(), "Due date": body["Due date"] || "",
        Status: "Open", Verification: (body.Verification || "").trim(), createdBy: actor };
      const id = await store.put("actions", action);
      await store.put("events", { title: "create actions", kind: "actions", action: "create", record: id, risk: risk.id, actor });
      await store.put("events", { title: "Risk remediation added", kind: "risks", action: "remediation-added", record: risk.id, actor, detail: action.title });
      return { status: 200, body: { id } };
    }));
  });

  // Closes any remediation action with a note. Verification stays a separate step.
  app.post("/api/remediation/:id/close", writer("actions"), async (req, res) => {
    const { note } = req.body ?? {};
    if (!text(note, NOTE_LIMIT)) return send(res, fail(400, "note-required", "Describe what was done to close this action."));
    const actor = actorOf(req.user), at = new Date().toISOString();
    send(res, await db.transaction(async store => {
      const action = await store.lockRecord("actions", req.params.id);
      if (!action) return fail(404, "not-found", "This action no longer exists.");
      if (isActionClosed(action.Status)) return fail(409, "already-closed", "This action is already closed.");
      await store.put("history", { kind: "actions", previous: action });
      const { verifiedAt, verifiedBy, verificationNote, ...rest } = strip(action);
      await store.put("actions", { ...rest, Status: "Done", closedAt: at, closedBy: actor, closureNote: note.trim() }, action.id);
      await store.put("events", { title: "Remediation closed", kind: "actions", action: "close", record: action.id, actor, note: note.trim() });
      if (action.risk) await store.put("events", { title: "Risk remediation closed", kind: "risks", action: "remediation-closed",
        record: action.risk, actor, detail: action.title });
      return { status: 200, body: { id: action.id } };
    }));
  });

  // Independent verification of a closed action. The person who closed it cannot verify it,
  // except the local operator, who is the single break-glass account.
  app.post("/api/remediation/:id/verify", writer("actions"), async (req, res) => {
    const { note, outcome } = req.body ?? {};
    if (!["verified", "rejected"].includes(outcome)) return send(res, fail(400, "invalid-outcome", "Choose verified or rejected."));
    if (!text(note, NOTE_LIMIT)) return send(res, fail(400, "note-required", "Record what you checked."));
    const actor = actorOf(req.user), at = new Date().toISOString();
    send(res, await db.transaction(async store => {
      const action = await store.lockRecord("actions", req.params.id);
      if (!action) return fail(404, "not-found", "This action no longer exists.");
      if (verificationState(action) !== "Awaiting verification")
        return fail(409, "not-awaiting-verification", isActionClosed(action.Status) ? "This action is already verified." : "Close the action before verifying it.");
      if (!req.user.local && action.closedBy && action.closedBy.toLowerCase() === actor.toLowerCase())
        return fail(403, "verifier-is-closer", "Ask someone other than the person who closed this action to verify it.");
      await store.put("history", { kind: "actions", previous: action });
      const log = [...(action.verificationLog || []), { at, by: actor, outcome, note: note.trim() }].slice(-REVIEW_LOG_LIMIT);
      const base = { ...strip(action), verificationLog: log };
      const next = outcome === "verified"
        ? { ...base, verifiedAt: at, verifiedBy: actor, verificationNote: note.trim() }
        : (({ closedAt, closedBy, closureNote, ...open }) => ({ ...open, Status: "Open" }))(base);
      await store.put("actions", next, action.id);
      await store.put("events", { title: "Remediation " + outcome, kind: "actions", action: outcome === "verified" ? "verify" : "reject",
        record: action.id, actor, note: note.trim() });
      if (action.risk) await store.put("events", { title: "Risk remediation " + outcome, kind: "risks",
        action: outcome === "verified" ? "remediation-verified" : "remediation-rejected", record: action.risk, actor, detail: action.title });
      return { status: 200, body: { id: action.id, state: verificationState(next) } };
    }));
  });
}

