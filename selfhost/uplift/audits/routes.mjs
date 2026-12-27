/**
 * Audit engagement routes: plan and scope, the request board and its CSV,
 * request creation, assignment, withdrawal and verified closure.
 *
 * Every route names its role check. Staff read the board. Only an
 * administrator changes an engagement, matching the audits and auditor
 * record kinds. Mutations lock the request before its audit, the same order
 * acceptance and discussion use, so closure serializes with every review.
 */
import { createHash, randomUUID } from "node:crypto";
import { can } from "../../policy.mjs";
import { validDate } from "../../audit-period.mjs";
import { csvDocument } from "../risk-register/routes.mjs";
import {
  LIMITS, addDays, boardRows, buildBoard, closureBlockers, closureRecord, engagementOf, isResolved,
  normalizeEngagement, scopeControls, stageOf, validText,
} from "./engagement.mjs";

const day = () => new Date().toISOString().slice(0, 10);
const strip = ({ id, updated, ...data }) => data;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

export function mountAuditEngagement(app, { db, actorOf, lockedEvidenceIds, readObject }) {
  const staffOnly = (req, res, next) => (can(req.user.role, "staff") && can(req.user.role, "read", "audits") ? next() : res.sendStatus(403));
  const adminOnly = (req, res, next) => (can(req.user.role, "admin") ? next() : res.sendStatus(403));
  const send = (res, result) => res.status(result.status).json(result.body ?? { ok: true });
  const fail = (status, code, message, extra = {}) => ({ status, body: { code, message, ...extra } });

  async function boardFor(id) {
    const audit = (await db.list("audits")).find(a => a.id === id);
    if (!audit) return null;
    const [requests, controls, vault, history, samples] = await Promise.all(
      ["auditor", "controls", "evidence-vault", "history", "audit-samples"].map(k => db.list(k)));
    return buildBoard(audit, requests.filter(r => r.Audit === audit.id), { controls, vault, history, samples, today: day() });
  }

  app.get("/api/audits/:id/board", staffOnly, async (req, res) => {
    const board = await boardFor(req.params.id);
    if (!board) return res.sendStatus(404);
    res.set("Cache-Control", "private, no-store").json(board);
  });

  app.get("/api/audits/:id/board.csv", staffOnly, async (req, res) => {
    const board = await boardFor(req.params.id);
    if (!board) return res.sendStatus(404);
    res.set("Cache-Control", "private, no-store").type("text/csv").attachment("audit-requests.csv").send(csvDocument(boardRows(board)));
  });

  app.post("/api/audits/:id/engagement", adminOnly, async (req, res) => {
    const actor = actorOf(req.user);
    const result = await db.transaction(async store => {
      const audit = await store.lockRecord("audits", req.params.id);
      if (!audit) return fail(404, "missing-audit", "Audit unavailable.");
      if (audit.closedAt) return fail(409, "audit-closed", "This audit is closed.");
      const current = engagementOf(audit);
      if ((req.body?.expectedRevision ?? null) !== current.revision)
        return fail(409, "stale-engagement", "Someone changed this engagement. Reload before saving.");
      const { value, error } = normalizeEngagement(req.body, { controls: await store.list("controls"), audit });
      if (error) return { status: 400, body: error };
      const kept = new Set([audit.Control, ...value.controls]);
      const inUse = (await store.list("auditor")).filter(r => r.Audit === audit.id && r.Control && !kept.has(r.Control));
      if (inUse.length) return fail(409, "control-in-use", "Requests still use a control you removed. Move or withdraw them first.");
      const engagement = { ...value, revision: randomUUID(), updatedBy: actor, updatedAt: new Date().toISOString() };
      await store.put("history", { kind: "audits", previous: audit });
      await store.put("audits", { ...strip(audit), engagement }, audit.id);
      await store.put("events", { title: "plan audits", action: "plan", kind: "audits", record: audit.id, actor });
      return { status: 200, body: { revision: engagement.revision } };
    });
    send(res, result);
  });

  app.post("/api/audits/:id/requests", adminOnly, async (req, res) => {
    const actor = actorOf(req.user);
    const { title, request, control, due, assignee } = req.body ?? {};
    if (!validText(title, LIMITS.title) || !validText(request, LIMITS.request))
      return send(res, fail(400, "invalid-request", "Enter a title and what the auditor needs."));
    if ((due && !validDate(due)) || (assignee && !validText(assignee, LIMITS.assignee)))
      return send(res, fail(400, "invalid-request", "Check the due date and owner."));
    const result = await db.transaction(async store => {
      const audit = await store.lockRecord("audits", req.params.id);
      if (!audit) return fail(404, "missing-audit", "Audit unavailable.");
      if (audit.closedAt) return fail(409, "audit-closed", "This audit is closed.");
      if (!audit["Auditor email"]) return fail(409, "no-auditor", "Enter the auditor email on the audit first.");
      const scoped = control || audit.Control;
      if (!scopeControls(audit).includes(scoped)) return fail(400, "out-of-scope", "Choose a control in this engagement's scope.");
      const id = await store.put("auditor", {
        title: title.trim(), Audit: audit.id, "Auditor email": audit["Auditor email"], "Evidence request": request.trim(),
        Sample: "", Method: "Requested by the audit lead", Response: "", Status: "Open",
        "Due date": due || addDays(day(), engagementOf(audit).responseDays), assignee: (assignee || "").trim(), Control: scoped,
      });
      await store.put("events", { title: "request auditor", action: "create", kind: "auditor", record: id, actor });
      return { status: 200, body: { id } };
    });
    send(res, result);
  });

  // Request first, then its audit, matching acceptance and discussion.
  async function withRequest(store, req, work) {
    const row = await store.lockRecord("auditor", req.params.rid);
    if (!row || row.Audit !== req.params.id) return fail(404, "missing-request", "Request unavailable.");
    const audit = await store.lockRecord("audits", row.Audit);
    if (!audit) return fail(404, "missing-audit", "Audit unavailable.");
    if (audit.closedAt) return fail(409, "audit-closed", "This audit is closed.");
    if (isResolved(row)) return fail(409, "request-resolved", "This request is already accepted or withdrawn.");
    return work(row, audit);
  }

  app.post("/api/audits/:id/requests/:rid/plan", adminOnly, async (req, res) => {
    const actor = actorOf(req.user);
    const { due, assignee, control } = req.body ?? {};
    if ((due !== undefined && due !== "" && !validDate(due)) || !(assignee === undefined || assignee === "" || validText(assignee, LIMITS.assignee)))
      return send(res, fail(400, "invalid-plan", "Check the due date and owner."));
    const result = await db.transaction(store => withRequest(store, req, async (row, audit) => {
      if (control !== undefined && !scopeControls(audit).includes(control))
        return fail(400, "out-of-scope", "Choose a control in this engagement's scope.");
      const patch = {
        ...(due !== undefined && { "Due date": due }),
        ...(assignee !== undefined && { assignee: assignee.trim() }),
        ...(control !== undefined && { Control: control }),
      };
      await store.put("history", { kind: "auditor", previous: row });
      await store.put("auditor", { ...strip(row), ...patch }, row.id);
      await store.put("events", { title: "assign auditor", action: "assign", kind: "auditor", record: row.id, actor });
      return { status: 200 };
    }));
    send(res, result);
  });

  app.post("/api/audits/:id/requests/:rid/withdraw", adminOnly, async (req, res) => {
    const actor = actorOf(req.user);
    const reason = req.body?.reason;
    if (!validText(reason, LIMITS.reason)) return send(res, fail(400, "reason-required", "Enter why this request is withdrawn."));
    const result = await db.transaction(store => withRequest(store, req, async row => {
      const at = new Date().toISOString();
      const comments = [...(row.comments || []), { author: actor, role: req.user.role, at, message: reason.trim(), action: "withdraw" }];
      await store.put("history", { kind: "auditor", previous: row });
      await store.put("auditor", { ...strip(row), Status: "Withdrawn", withdrawnAt: at, withdrawnBy: actor, withdrawnReason: reason.trim(), comments }, row.id);
      await store.put("events", { title: "withdraw auditor", action: "withdraw", kind: "auditor", record: row.id, actor, reason: reason.trim() });
      return { status: 200 };
    }));
    send(res, result);
  });

  /**
   * Close only when every request is accepted or withdrawn and every accepted
   * file still matches its recorded SHA-256 in storage. The closure record and
   * its digest travel with the audit into the pack manifest.
   */
  app.post("/api/audits/:id/verified-close", adminOnly, async (req, res) => {
    const actor = actorOf(req.user);
    const statement = req.body?.statement;
    if (!validText(statement, LIMITS.reason)) return send(res, fail(400, "statement-required", "Enter a closing statement."));
    const result = await db.transaction(async store => {
      const audit = await store.lockRecord("audits", req.params.id);
      if (!audit) return fail(404, "missing-audit", "Audit unavailable.");
      const rows = (await store.list("auditor")).filter(r => r.Audit === audit.id);
      const blockers = closureBlockers(audit, rows);
      if (blockers.length) return fail(409, audit.closedAt ? "audit-closed" : "closure-blocked", "Resolve these items before closing.", { blockers });
      let verified = 0;
      for (const row of rows.filter(r => stageOf(r) === "accepted")) {
        let ok = false;
        try { ok = sha(await readObject(row.objectId)) === row.evidenceDigest; } catch { ok = false; }
        if (!ok) return fail(409, "closure-blocked", "Resolve these items before closing.",
          { blockers: [{ code: "unverified", request: row.id, message: (row.title || "A request") + " no longer matches its recorded SHA-256." }] });
        verified++;
      }
      // Same evidence locks, in the same order, as the existing closure route.
      for (const id of [...await lockedEvidenceIds(store, audit.id)].sort()) await store.lockRecord("evidence-vault", id);
      const at = new Date().toISOString();
      const closure = closureRecord(audit, rows, { actor, at, statement: statement.trim(), verified });
      await store.put("history", { kind: "audits", previous: audit });
      await store.put("audits", { ...strip(audit), closedAt: at, closedBy: actor, closure }, audit.id);
      await store.put("events", { title: "close audits", action: "close", kind: "audits", record: audit.id, actor, verified: true, sha256: closure.sha256 });
      return { status: 200, body: { closure } };
    });
    send(res, result);
  });
}
