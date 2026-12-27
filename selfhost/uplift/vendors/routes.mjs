/**
 * Vendor exposure and contract routes: the portfolio matrix and deadlines,
 * a per vendor workspace, exposure and contract details, renewals, decisions,
 * findings and escalation of a finding into the Risk Register.
 *
 * Every route names its role check. Staff read. Vendor writers change vendor
 * details. Escalation also needs Risk Register write access. Each mutation
 * locks the vendor, compares the revision the browser read, writes a history
 * snapshot and an event in the same transaction as the change.
 */
import { randomUUID } from "node:crypto";
import { can } from "../../policy.mjs";
import { levels } from "../../model.mjs";
import { vendorStatus } from "../../workflows.mjs";
import { csvDocument } from "../risk-register/routes.mjs";
import {
  LIMITS, assessmentHistory, contractState, decisionField, deadlineRows, deadlines, escalationRisk, exposureOf,
  findingView, normalizeContract, normalizeDecision, normalizeExposure, normalizeFinding, normalizeFindingUpdate,
  normalizeRenewal, portfolio, suggestedAssessment, today,
} from "./exposure.mjs";

// Keys these routes own on a vendor record. The generic form carries them forward.
export const VENDOR_KEYS = ["vendorRevision", "exposure", "contract", "renewals", "decisions", "findings"];
// Keys these routes set on a risk escalated from a vendor finding.
export const RISK_LINK_KEYS = ["vendor", "vendorFinding"];
const EVENT_LIMIT = 100;

const strip = ({ id, updated, ...data }) => data;
const fail = (status, code, message, extra = {}) => ({ status, body: { code, message, ...extra } });
const timeOf = value => (value instanceof Date ? value.toISOString() : String(value ?? ""));
const list = value => (Array.isArray(value) ? value : []);

export function workspace(vendor, { risks = [], events = [], day = today() } = {}) {
  const linked = risks.filter(r => r.vendor === vendor.id);
  return {
    vendor: { id: vendor.id, title: vendor.title || "", tier: vendor.Tier || "", owner: vendor.Owner || "",
      decision: vendor.Decision || "", questionnaire: vendor["Questionnaire status"] || "", reviewDate: (vendor["Review date"] || "").slice(0, 10) },
    revision: vendor.vendorRevision ?? null,
    exposure: { profile: vendor.exposure || null, ...exposureOf(vendor) },
    contract: { details: vendor.contract || null, ...contractState(vendor, day) },
    renewals: [...list(vendor.renewals)].reverse(),
    decisions: [...list(vendor.decisions)].reverse(),
    findings: list(vendor.findings).map(f => findingView(f, { risks, day }))
      .sort((a, b) => Number(b.open) - Number(a.open) || (a.due || "9999").localeCompare(b.due || "9999")),
    assessments: assessmentHistory(vendor),
    risks: linked.map(r => ({ id: r.id, title: r.title, closed: !!r.closedAt, finding: r.vendorFinding || "", likelihood: r.Likelihood, impact: r.Impact, owner: r.Owner || "" })),
    timeline: events.filter(e => e.kind === "vendors" && e.record === vendor.id)
      .map(e => ({ when: timeOf(e.at || e.updated), actor: e.actor || "System", action: e.action || "", ...(e.detail ? { detail: e.detail } : {}) }))
      .sort((a, b) => b.when.localeCompare(a.when)).slice(0, EVENT_LIMIT),
    deadlines: deadlines([vendor], day),
    today: day,
  };
}

export function mountVendorExposure(app, { db, actorOf }) {
  const staffOnly = (req, res, next) => (can(req.user.role, "staff") && can(req.user.role, "read", "vendors") ? next() : res.sendStatus(403));
  const vendorWriter = (req, res, next) => (can(req.user.role, "write", "vendors") ? next() : res.sendStatus(403));
  const riskWriter = (req, res, next) => (can(req.user.role, "write", "risks") ? next() : res.sendStatus(403));
  const send = (res, outcome) => res.status(outcome.status).json(outcome.body);

  // Locks the vendor and checks the revision the browser read, then runs the change.
  const withVendor = (req, work) => db.transaction(async store => {
    const vendor = await store.lockRecord("vendors", req.params.id);
    if (!vendor) return fail(404, "missing-vendor", "This vendor no longer exists.");
    if ((req.body?.revision ?? null) !== (vendor.vendorRevision ?? null))
      return fail(409, "stale-vendor", "This vendor changed while you were working on it. Reload and try again.");
    return work(store, vendor);
  });
  const save = async (store, vendor, next, event, body = {}) => {
    await store.put("history", { kind: "vendors", previous: vendor });
    const revision = randomUUID();
    await store.put("vendors", { ...strip(next), vendorRevision: revision }, vendor.id);
    await store.put("events", { title: event.action + " vendors", kind: "vendors", record: vendor.id, ...event });
    return { status: 200, body: { id: vendor.id, revision, ...body } };
  };
  const stamp = actor => ({ at: new Date().toISOString(), by: actor });
  const trim = entries => entries.slice(-LIMITS.log);

  app.get("/api/vendors/portfolio", staffOnly, async (req, res) => {
    res.set("Cache-Control", "private, no-store").json(portfolio(await db.list("vendors")));
  });

  app.get("/api/vendors/deadlines.csv", staffOnly, async (req, res) => {
    res.set("Cache-Control", "private, no-store").type("text/csv; charset=utf-8")
      .attachment("vendor-deadlines-" + today() + ".csv").send(csvDocument(deadlineRows(deadlines(await db.list("vendors")))));
  });

  app.get("/api/vendors/:id/workspace", staffOnly, async (req, res) => {
    const vendor = (await db.list("vendors")).find(v => v.id === req.params.id);
    if (!vendor) return res.sendStatus(404);
    const [risks, events] = await Promise.all([
      can(req.user.role, "read", "risks") ? db.list("risks") : [],
      db.list("events"),
    ]);
    res.set("Cache-Control", "private, no-store").json(workspace(vendor, { risks, events }));
  });

  app.post("/api/vendors/:id/exposure", vendorWriter, async (req, res) => {
    const actor = actorOf(req.user);
    const { value, error } = normalizeExposure(req.body?.profile);
    if (error) return send(res, { status: 400, body: error });
    send(res, await withVendor(req, (store, vendor) => {
      const next = { ...vendor, exposure: { ...value, ...stamp(actor) } };
      return save(store, vendor, next, { action: "exposure", actor, detail: "Exposure " + exposureOf(next).level.toLowerCase() }, { level: exposureOf(next).level });
    }));
  });

  app.post("/api/vendors/:id/contract", vendorWriter, async (req, res) => {
    const actor = actorOf(req.user);
    const { value, error } = normalizeContract(req.body?.contract);
    if (error) return send(res, { status: 400, body: error });
    send(res, await withVendor(req, (store, vendor) => {
      const next = { ...vendor, contract: { ...value, ...stamp(actor) } };
      return save(store, vendor, next, { action: "contract", actor, detail: value.end ? "Contract ends " + value.end : "Contract details saved" },
        { status: contractState(next).status });
    }));
  });

  app.post("/api/vendors/:id/renewal", vendorWriter, async (req, res) => {
    const actor = actorOf(req.user);
    send(res, await withVendor(req, (store, vendor) => {
      const { value, error } = normalizeRenewal(req.body, vendor);
      if (error) return { status: 400, body: error };
      // A renewal starts the next term where the last one ended. The log keeps the earlier end date.
      const contract = value.outcome === "Renewed" ? { ...vendor.contract, start: vendor.contract.end, end: value.newEnd } : vendor.contract;
      const renewals = trim([...list(vendor.renewals), { id: randomUUID(), ...value, ...stamp(actor) }]);
      const next = { ...vendor, contract, renewals };
      return save(store, vendor, next, { action: "renewal", actor, detail: value.outcome + (value.newEnd ? " to " + value.newEnd : "") },
        { status: contractState(next).status });
    }));
  });

  app.post("/api/vendors/:id/decision", vendorWriter, async (req, res) => {
    const actor = actorOf(req.user);
    send(res, await withVendor(req, (store, vendor) => {
      const { value, error } = normalizeDecision(req.body, vendor);
      if (error) return { status: 400, body: error };
      const decisions = trim([...list(vendor.decisions), { id: randomUUID(), ...value, ...stamp(actor) }]);
      const next = { ...vendor, decisions, Decision: decisionField(value.decision), ...(value.nextReview && { "Review date": value.nextReview }) };
      // The questionnaire state reads the decision, matching the questionnaire route.
      next["Questionnaire status"] = vendorStatus(list(vendor.rounds).at(-1)?.items, next.Decision);
      if (next["Questionnaire status"] === "Reviewed" && vendor["Questionnaire status"] !== "Reviewed") next.reviewedAt = new Date().toISOString();
      return save(store, vendor, next, { action: "decision", actor, detail: value.decision }, { questionnaire: next["Questionnaire status"] });
    }));
  });

  app.post("/api/vendors/:id/findings", vendorWriter, async (req, res) => {
    const actor = actorOf(req.user);
    const { value, error } = normalizeFinding(req.body);
    if (error) return send(res, { status: 400, body: error });
    send(res, await withVendor(req, (store, vendor) => {
      if (list(vendor.findings).length >= LIMITS.findings) return fail(409, "too-many-findings", "This vendor has the most findings allowed. Close or archive earlier ones.");
      const id = randomUUID(), at = new Date().toISOString();
      const finding = { id, ...value, status: "Open", createdAt: at, createdBy: actor, updates: [] };
      return save(store, vendor, { ...vendor, findings: [...list(vendor.findings), finding] },
        { action: "finding", actor, detail: value.severity + ": " + value.title }, { finding: id });
    }));
  });

  app.post("/api/vendors/:id/findings/:fid", vendorWriter, async (req, res) => {
    const actor = actorOf(req.user);
    send(res, await withVendor(req, (store, vendor) => {
      const finding = list(vendor.findings).find(f => f.id === req.params.fid);
      if (!finding) return fail(404, "missing-finding", "This finding no longer exists.");
      const { value, error } = normalizeFindingUpdate(req.body, finding);
      if (error) return { status: 400, body: error };
      const updated = { ...finding, status: value.status, due: value.due,
        updates: trim([...list(finding.updates), { from: finding.status, to: value.status, note: value.note, ...stamp(actor) }]) };
      const findings = list(vendor.findings).map(f => (f.id === finding.id ? updated : f));
      return save(store, vendor, { ...vendor, findings }, { action: "finding-" + value.status.toLowerCase(), actor, detail: finding.title });
    }));
  });

  app.post("/api/vendors/:id/findings/:fid/escalate", vendorWriter, riskWriter, async (req, res) => {
    const actor = actorOf(req.user);
    const { likelihood, impact, owner } = req.body ?? {};
    if ([likelihood, impact].some(v => v !== undefined && v !== "" && !levels.includes(v)) ||
        !(owner === undefined || (typeof owner === "string" && owner.length <= LIMITS.short)))
      return send(res, fail(400, "invalid-escalation", "Choose likelihood and impact from the list."));
    send(res, await withVendor(req, async (store, vendor) => {
      const finding = list(vendor.findings).find(f => f.id === req.params.fid);
      if (!finding) return fail(404, "missing-finding", "This finding no longer exists.");
      if (!["Open", "Remediating"].includes(finding.status)) return fail(409, "finding-closed", "Only an open finding can be escalated.");
      if (finding.riskId && await store.lockRecord("risks", finding.riskId))
        return fail(409, "already-escalated", "This finding is already in the Risk Register.", { fix: { href: "/risks?risk=" + finding.riskId, label: "Open the risk" } });
      const suggested = suggestedAssessment(vendor, finding);
      const chosen = { likelihood: likelihood || suggested.likelihood, impact: impact || suggested.impact };
      if (!levels.includes(chosen.likelihood) || !levels.includes(chosen.impact))
        return fail(400, "impact-required", "Set the vendor tier or exposure, or choose an impact for this risk.");
      const risk = { ...escalationRisk(vendor, finding, { ...chosen, owner: typeof owner === "string" ? owner.trim() : "", actor }), revision: randomUUID() };
      const riskId = await store.put("risks", risk);
      await store.put("events", { title: "create risks", kind: "risks", action: "create", record: riskId, actor, detail: "Escalated from vendor " + (vendor.title || vendor.id) });
      const findings = list(vendor.findings).map(f => (f.id === finding.id ? { ...f, riskId, escalatedAt: new Date().toISOString(), escalatedBy: actor } : f));
      return save(store, vendor, { ...vendor, findings }, { action: "escalate", actor, detail: finding.title }, { risk: riskId });
    }));
  });
}
