/**
 * Vendor exposure rules: the illustrative exposure level and its drivers,
 * the tier by exposure matrix, contract timing and renewals, decisions,
 * findings, escalation mapping, assessment history and portfolio deadlines.
 * Synthetic data only.
 */
import { describe, it, expect } from "vitest";
import {
  UNASSESSED, addDays, assessmentHistory, contractState, deadlineRows, deadlines, decisionField, escalationRisk, exposureMatrix,
  exposureOf, findingView, hotCell, noticeBy, normalizeContract, normalizeDecision, normalizeExposure, normalizeFinding,
  normalizeFindingUpdate, normalizeRenewal, portfolio, suggestedAssessment,
} from "./uplift/vendors/exposure.mjs";
import { workspace } from "./uplift/vendors/routes.mjs";
import { cellLabel, contractSummary, deadlineLabel, riskHref, vendorHref } from "../src/selfhost/uplift/vendors/client.ts";

const day = "2026-06-15";
const profile = (extra = {}) => ({ dataSensitivity: "Confidential", systemAccess: "Read only", replaceability: "Moderate", fourthParties: false, ...extra });
const finding = (extra = {}) => ({ id: "f1", title: "No MFA for admins", severity: "High", source: "Questionnaire", detail: "Synthetic gap", due: "", status: "Open", ...extra });

describe("exposure", () => {
  it("validates factors without guessing missing ones", () => {
    expect(normalizeExposure({ dataSensitivity: "Restricted", services: " Payroll " }).value)
      .toEqual({ dataSensitivity: "Restricted", systemAccess: "", replaceability: "", fourthParties: false, services: "Payroll", dataLocation: "" });
    expect(normalizeExposure({ systemAccess: "Root" }).error.code).toBe("invalid-exposure");
    expect(normalizeExposure(null).error.code).toBe("invalid-exposure");
    expect(normalizeExposure({ services: "x".repeat(5000) }).error.code).toBe("invalid-exposure");
  });

  it("stays unassessed until data sensitivity and system access are recorded", () => {
    expect(exposureOf({})).toMatchObject({ level: UNASSESSED, points: null, missing: ["data sensitivity", "system access"] });
    expect(exposureOf({ exposure: { dataSensitivity: "Restricted" } }).missing).toEqual(["system access"]);
  });

  it("adds each recorded factor and the worst open finding, and lists every driver", () => {
    expect(exposureOf({ exposure: profile() })).toMatchObject({ level: "Moderate", points: 3 });
    const heavy = exposureOf({ exposure: profile({ dataSensitivity: "Restricted", systemAccess: "Privileged", fourthParties: true, replaceability: "Hard" }),
      findings: [finding({ severity: "Critical" }), finding({ id: "f2", severity: "High", status: "Resolved" })] });
    expect(heavy.points).toBe(3 + 3 + 1 + 1 + 3);
    expect(heavy.level).toBe("Severe");
    expect(heavy.drivers.map(d => d.label)).toEqual(["Handles restricted data", "Privileged access to your systems",
      "Relies on its own subprocessors", "Hard to replace", "Open critical finding"]);
    expect(exposureOf({ exposure: profile({ dataSensitivity: "None", systemAccess: "None" }) })).toMatchObject({ level: "Low", points: 0, drivers: [] });
    // A resolved finding no longer adds exposure.
    expect(exposureOf({ exposure: profile(), findings: [finding({ status: "Resolved" })] }).points).toBe(3);
    expect(exposureOf({ exposure: profile(), findings: [finding({ status: "Remediating" })] }).points).toBe(5);
  });

  it("places vendors on the tier by exposure matrix with drilldown entries", () => {
    const m = exposureMatrix([
      { id: "a", title: "Payroll", Tier: "Critical", exposure: profile({ dataSensitivity: "Restricted", systemAccess: "Privileged" }) },
      { id: "b", title: "Chat", Tier: "Low", exposure: profile({ dataSensitivity: "Internal", systemAccess: "None" }) },
      { id: "c", title: "Unknown" },
    ]);
    expect(m.rows).toEqual(["Critical", "High", "Medium", "Low", "Not tiered"]);
    expect(m.columns).toEqual(["Low", "Moderate", "High", "Severe", "Not assessed"]);
    expect(m.cells["Critical|High"]).toEqual([{ id: "a", title: "Payroll", points: 6, openFindings: 0 }]);
    expect(m.cells["Low|Low"].map(v => v.id)).toEqual(["b"]);
    expect(m.cells["Not tiered|Not assessed"].map(v => v.id)).toEqual(["c"]);
    expect(Object.values(m.cells).flat()).toHaveLength(3);
    expect(hotCell("Critical", "Severe")).toBe(true);
    expect(hotCell("Medium", "Severe")).toBe(false);
    expect(cellLabel("High", "Severe", 1)).toBe("High tier, severe exposure: 1 vendor");
  });
});

describe("contract", () => {
  it("validates dates, notice, value and order", () => {
    expect(normalizeContract({ start: "2026-01-01", end: "2027-01-01", noticeDays: "60", annualValue: "1200", autoRenews: true }).value)
      .toMatchObject({ start: "2026-01-01", end: "2027-01-01", noticeDays: 60, annualValue: 1200, autoRenews: true });
    expect(normalizeContract({ end: "2026-02-30" }).error.code).toBe("invalid-contract-date");
    expect(normalizeContract({ start: "2026-05-01", end: "2026-01-01" }).error.code).toBe("contract-order");
    expect(normalizeContract({ noticeDays: 1.5 }).error.code).toBe("invalid-notice");
    expect(normalizeContract({ noticeDays: 900 }).error.code).toBe("invalid-notice");
    expect(normalizeContract({ annualValue: -1 }).error.code).toBe("invalid-value");
    expect(normalizeContract({ autoRenews: "yes" }).error.code).toBe("invalid-contract");
    expect(normalizeContract({}).value).toMatchObject({ noticeDays: 0, annualValue: null, autoRenews: false });
  });

  it("derives notice deadlines and the renewal state on a given day", () => {
    const c = (end, extra = {}) => ({ contract: { start: "2025-01-01", end, noticeDays: 60, autoRenews: false, ...extra } });
    expect(noticeBy({ end: "2026-09-01", noticeDays: 60 })).toBe("2026-07-03");
    expect(contractState({}, day).status).toBe("Not recorded");
    expect(contractState({ contract: { start: "2026-01-01", end: "" } }, day).status).toBe("No end date");
    expect(contractState(c("2027-06-01"), day)).toMatchObject({ status: "Active", daysToEnd: 351 });
    expect(contractState(c("2026-09-01"), day)).toMatchObject({ status: "Notice due soon", noticeBy: "2026-07-03", daysToNotice: 18 });
    expect(contractState(c("2026-08-01"), day).status).toBe("Notice passed");
    expect(contractState(c("2026-08-01", { autoRenews: true }), day).status).toBe("Notice passed, renews automatically");
    expect(contractState(c("2026-08-01", { noticeDays: 0 }), day)).toMatchObject({ status: "Renewal due soon", daysToNotice: null });
    expect(contractState(c("2026-06-01"), day).status).toBe("Expired");
    expect(contractState(c("2026-06-01", { autoRenews: true }), day).status).toBe("Past end, confirm renewal");
    expect(contractState({ ...c("2026-08-01"), renewals: [{ outcome: "Not renewing" }] }, day)).toMatchObject({ status: "Ending", pending: "Not renewing" });
    expect(contractState({ ...c("2027-08-01"), renewals: [{ outcome: "Renewed" }] }, day).pending).toBe("");
    // A contract that ended on purpose needs no further action.
    expect(contractState({ ...c("2026-06-01"), renewals: [{ outcome: "Not renewing" }] }, day).status).toBe("Ended");
  });

  it("requires a later end date for a renewal and a plan for anything else", () => {
    const vendor = { contract: { end: "2026-09-01" } };
    expect(normalizeRenewal({ outcome: "Renewed", newEnd: "2027-09-01" }, vendor).value).toEqual({ outcome: "Renewed", previousEnd: "2026-09-01", newEnd: "2027-09-01", note: "" });
    expect(normalizeRenewal({ outcome: "Renewed", newEnd: "2026-08-01" }, vendor).error.code).toBe("renewal-end");
    expect(normalizeRenewal({ outcome: "Renewed" }, vendor).error.code).toBe("renewal-end");
    expect(normalizeRenewal({ outcome: "Not renewing" }, vendor).error.code).toBe("renewal-note");
    expect(normalizeRenewal({ outcome: "Not renewing", newEnd: "2027-01-01", note: "x" }, vendor).error.code).toBe("renewal-end");
    expect(normalizeRenewal({ outcome: "Renegotiating", note: "Price review" }, vendor).value.outcome).toBe("Renegotiating");
    expect(normalizeRenewal({ outcome: "Renewed", newEnd: "2027-01-01" }, {}).error.code).toBe("no-contract-end");
    expect(normalizeRenewal({ outcome: "Extended" }, vendor).error.code).toBe("invalid-renewal");
  });
});

describe("decisions and findings", () => {
  it("needs a rationale and blocks unconditional approval over serious open findings", () => {
    const vendor = { rounds: [{}, {}], findings: [finding()] };
    expect(normalizeDecision({ decision: "Approved" }, vendor).error.code).toBe("decision-rationale");
    expect(normalizeDecision({ decision: "Approved", rationale: "ok" }, vendor).error.code).toBe("open-findings");
    expect(normalizeDecision({ decision: "Approved with conditions", rationale: "ok" }, vendor).error.code).toBe("decision-conditions");
    expect(normalizeDecision({ decision: "Approved with conditions", rationale: "ok", conditions: "MFA by Q3", nextReview: "2026-09-30" }, vendor).value)
      .toEqual({ decision: "Approved with conditions", rationale: "ok", conditions: "MFA by Q3", nextReview: "2026-09-30", round: 2 });
    expect(normalizeDecision({ decision: "Approved", rationale: "ok" }, { findings: [finding({ severity: "Medium" })] }).value.round).toBe(0);
    expect(normalizeDecision({ decision: "Rejected", rationale: "No", nextReview: "soon" }, vendor).error.code).toBe("invalid-decision");
    expect(normalizeDecision({ decision: "Maybe", rationale: "x" }, vendor).error.code).toBe("invalid-decision");
    expect(["Approved", "Approved with conditions", "Rejected"].map(decisionField)).toEqual(["Approved", "Approved", "Rejected"]);
  });

  it("validates findings and their status changes", () => {
    expect(normalizeFinding({ title: " Weak backups ", severity: "Low", due: "2026-07-01" }).value)
      .toEqual({ title: "Weak backups", severity: "Low", source: "Other", detail: "", due: "2026-07-01" });
    expect(normalizeFinding({ title: "", severity: "Low" }).error.code).toBe("invalid-finding");
    expect(normalizeFinding({ title: "x", severity: "Urgent" }).error.code).toBe("invalid-finding");
    expect(normalizeFinding({ title: "x", severity: "Low", source: "Rumour" }).error.code).toBe("invalid-finding");
    const f = finding({ due: "2026-07-01" });
    expect(normalizeFindingUpdate({ status: "Resolved" }, f).error.code).toBe("finding-note");
    expect(normalizeFindingUpdate({ status: "Accepted", note: " " }, f).error.code).toBe("finding-note");
    expect(normalizeFindingUpdate({ status: "Open" }, f).error.code).toBe("no-change");
    expect(normalizeFindingUpdate({ status: "Remediating" }, f).value).toEqual({ status: "Remediating", note: "", due: "2026-07-01" });
    expect(normalizeFindingUpdate({ status: "Open", due: "" }, f).value.due).toBe("");
    expect(normalizeFindingUpdate({ status: "Closed" }, f).error.code).toBe("invalid-status");
  });

  it("reports overdue open findings and their linked risk", () => {
    const risks = [{ id: "r1", title: "Vendor MFA gap", closedAt: "x" }];
    expect(findingView(finding({ due: "2026-06-01", riskId: "r1" }), { risks, day })).toMatchObject({ open: true, overdue: true, risk: { id: "r1", closed: true } });
    expect(findingView(finding({ due: "2026-06-01", status: "Resolved" }), { day }).overdue).toBe(false);
    expect(findingView(finding({ riskId: "gone" }), { day }).risk).toEqual({ id: "gone", missing: true });
  });
});

describe("escalation", () => {
  it("starts likelihood from severity and impact from the higher of tier and exposure", () => {
    expect(suggestedAssessment({ Tier: "Medium", exposure: profile({ dataSensitivity: "Restricted", systemAccess: "Privileged" }) }, finding()))
      .toEqual({ likelihood: "High", impact: "High" });
    expect(suggestedAssessment({ Tier: "Critical" }, finding({ severity: "Critical" }))).toEqual({ likelihood: "Very High", impact: "Very High" });
    expect(suggestedAssessment({ Tier: "Low", exposure: profile() }, finding({ severity: "Low" }))).toEqual({ likelihood: "Low", impact: "Medium" });
    // Without a tier or exposure, impact is left for a person to choose.
    expect(suggestedAssessment({}, finding()).impact).toBe("");
  });

  it("builds a third party register record that links back to the vendor and finding", () => {
    const vendor = { id: "v1", title: "Synthetic Payroll Co", Tier: "High", Owner: "owner@example.test", contract: { end: "2026-09-01", noticeDays: 30 } };
    const risk = escalationRisk(vendor, finding({ due: "2026-07-15" }), { likelihood: "High", impact: "High", owner: "", actor: "lead@example.test" });
    expect(risk).toMatchObject({ title: "No MFA for admins (Synthetic Payroll Co)", Owner: "owner@example.test", Category: "Third party",
      "Risk source": "Vendor review", "Risk tier": "Finding", Priority: "High", "Remediation due date": "2026-07-15", "Review date": "2026-07-15",
      vendor: "v1", vendorFinding: "f1", createdBy: "lead@example.test", Response: "" });
    expect(risk.Description).toContain("Raised from a vendor review of Synthetic Payroll Co.");
    expect(risk.Description).toContain("Vendor tier: High.");
    expect(escalationRisk(vendor, finding(), { likelihood: "Low", impact: "Low", owner: "risk@example.test" }).Owner).toBe("risk@example.test");
  });
});

describe("history, deadlines and portfolio", () => {
  it("summarizes questionnaire rounds newest first with the decisions recorded after each", () => {
    const vendor = {
      rounds: [
        { number: 1, opened: "2026-01-01T00:00:00Z", items: [{ answer: "a", status: "Accepted", reviewer: "r@example.test" }, { answer: "", status: "Open" }] },
        { number: 2, opened: "2026-05-01T00:00:00Z", items: [{ answer: "a", status: "Accepted", evidence: "e1" }, { answer: "b", status: "Follow up" }] },
      ],
      decisions: [{ round: 1, decision: "Rejected", at: "t1", by: "x" }, { round: 2, decision: "Approved with conditions", at: "t2", by: "y" }],
    };
    const h = assessmentHistory(vendor);
    expect(h.map(r => r.number)).toEqual([2, 1]);
    expect(h[0]).toMatchObject({ questions: 2, answered: 2, accepted: 1, followUp: 1, withEvidence: 1, decisions: [{ decision: "Approved with conditions" }] });
    expect(h[1]).toMatchObject({ answered: 1, reviewers: ["r@example.test"], decisions: [{ decision: "Rejected" }] });
    expect(assessmentHistory({})).toEqual([]);
  });

  it("lists notice, contract end, review and finding dates inside the window, soonest first", () => {
    const vendors = [
      { id: "a", title: "Alpha", contract: { end: "2026-08-01", noticeDays: 30, autoRenews: true }, "Review date": "2026-06-01",
        findings: [finding({ due: "2026-07-01" }), finding({ id: "f2", due: "2026-06-20", status: "Resolved" })] },
      { id: "b", title: "Beta", contract: { end: "2027-08-01", noticeDays: 30 } },
      { id: "c", title: "Gamma", contract: { end: "2026-06-01", noticeDays: 30 }, renewals: [{ outcome: "Not renewing" }] },
      { id: "d", title: "Delta", contract: { end: "2026-06-10", noticeDays: 30 } },
    ];
    const list = deadlines(vendors, day);
    expect(list.map(d => [d.title, d.kind, d.date, d.daysLeft])).toEqual([
      ["Alpha", "Vendor review", "2026-06-01", -14],
      ["Delta", "Contract end", "2026-06-10", -5],
      ["Alpha", "Finding due", "2026-07-01", 16],
      ["Alpha", "Notice deadline", "2026-07-02", 17],
      ["Alpha", "Contract end", "2026-08-01", 47],
    ]);
    expect(list.find(d => d.kind === "Notice deadline").detail).toBe("Renews automatically unless notice is given");
    expect(deadlineRows(list)[0]).toEqual(["Vendor", "Deadline", "Date", "Days left", "Detail"]);
    const p = portfolio(vendors, day);
    expect(p.counts).toMatchObject({ vendors: 4, openFindings: 1, contractsDue: 2, overdue: 2, unassessed: 4 });
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });

  it("assembles the vendor workspace with linked risks and its own activity only", () => {
    const vendor = { id: "v1", title: "Alpha", Tier: "High", vendorRevision: "rev", findings: [finding({ riskId: "r1" })], decisions: [{ id: "d1" }, { id: "d2" }] };
    const ws = workspace(vendor, {
      risks: [{ id: "r1", title: "Risk", vendor: "v1", vendorFinding: "f1", Likelihood: "High", Impact: "High" }, { id: "r2", vendor: "other" }],
      events: [{ kind: "vendors", record: "v1", action: "finding", actor: "a", at: "2026-01-02T00:00:00Z" }, { kind: "vendors", record: "v2", action: "x" },
        { kind: "vendors", record: "v1", action: "decision", actor: "b", at: "2026-01-03T00:00:00Z" }],
      day,
    });
    expect(ws.revision).toBe("rev");
    expect(ws.risks.map(r => r.id)).toEqual(["r1"]);
    expect(ws.findings[0].risk).toMatchObject({ id: "r1", title: "Risk" });
    expect(ws.decisions.map(d => d.id)).toEqual(["d2", "d1"]);
    expect(ws.timeline.map(t => t.action)).toEqual(["decision", "finding"]);
    expect(ws.exposure.level).toBe(UNASSESSED);
  });
});

describe("browser helpers", () => {
  it("labels deadlines and summarizes contracts in plain language", () => {
    expect([-2, -1, 0, 1, 9, null].map(deadlineLabel)).toEqual(["2 days overdue", "1 day overdue", "Today", "In 1 day", "In 9 days", "No date"]);
    expect(contractSummary({ details: null, status: "Not recorded", noticeBy: "", daysToEnd: null, daysToNotice: null, pending: "" })).toBe("No contract recorded.");
    expect(contractSummary({ details: { start: "2026-01-01", end: "2026-09-01", noticeDays: 60, autoRenews: true }, noticeBy: "2026-07-03", daysToEnd: 10 }))
      .toBe("Ends 2026-09-01, notice by 2026-07-03 (60 days), renews automatically.");
    expect(contractSummary({ details: { start: "2026-01-01", end: "", noticeDays: 0 } })).toBe("Started 2026-01-01. No end date recorded.");
    expect(vendorHref("a b")).toBe("/vendors#a%20b");
    expect(riskHref("r1")).toBe("/risks?risk=r1");
  });
});
