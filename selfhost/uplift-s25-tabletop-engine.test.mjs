import { describe, expect, it } from "vitest";
import {
  GRACE_MS, abandon, assignmentRequest, canAct, catalog, digestOf, elapsedMs, extend, findings, integrity, listRow, pause,
  reportMarkdown, respond, responsesFor, resume, score, signOff, startRequest, tracking, view,
} from "./uplift/tabletop/engine.mjs";
import { LIBRARY, currentScenarios, scenarioAt } from "./uplift/tabletop/scenarios.mjs";

const T0 = Date.parse("2026-12-01T09:00:00.000Z");
const actor = "lead@example.test";
const start = (body = {}) => {
  const built = startRequest({ scenario: "ransomware", mode: "facilitated", participants: [{ name: "Sam Rivera", role: "Incident lead" }], ...body }, actor, T0);
  expect(built.error).toBeUndefined();
  return { ...built.value, id: "11111111-1111-4111-8111-111111111111" };
};
const answerAll = (run, picks, gap = 10000) => {
  const rows = [];
  let at = T0;
  for (const pick of picks) {
    at += gap;
    const out = respond(run, run.id, { step: run.step, choice: pick, discussion: "" }, actor, at);
    expect(out.error).toBeUndefined();
    rows.push(out.value.response);
    run = { ...out.value.run, id: run.id };
  }
  return { run, rows };
};

describe("scenario library", () => {
  it("publishes one current version per key and keeps retired versions resolvable", () => {
    const current = currentScenarios();
    expect(new Set(current.map(s => s.key)).size).toBe(current.length);
    expect(current.find(s => s.key === "ransomware").version).toBe(2);
    expect(scenarioAt("ransomware", 1)).not.toBeNull();
    expect(scenarioAt("ransomware", 9)).toBeNull();
    for (const s of LIBRARY) for (const st of s.steps) {
      expect(st.seconds).toBeGreaterThan(0);
      expect(st.choices.filter(c => c.quality === "best")).toHaveLength(1);
      for (const c of st.choices) if (c.quality !== "best") expect(c.action.length).toBeGreaterThan(10);
    }
  });
  it("never sends choice ratings in the catalog", () => {
    const text = JSON.stringify(catalog());
    expect(text).not.toMatch(/"quality"|"feedback"|"action"/);
    expect(catalog().find(s => s.key === "ransomware").steps).toBe(4);
  });
});

describe("starting a run", () => {
  it("freezes the scenario and its digest", () => {
    const run = start();
    expect(run.scenarioVersion).toBe(2);
    expect(run.scenarioDigest).toBe(digestOf(scenarioAt("ransomware", 2)));
    expect(integrity(run)).toBe("verified");
    expect(integrity({ ...run, scenario: { ...run.scenario, title: "Edited" } })).toBe("mismatch");
  });
  it("rejects unknown scenarios, bad modes and participants in self guided runs", () => {
    expect(startRequest({ scenario: "nope" }, actor, T0).error.code).toBe("unknown-scenario");
    expect(startRequest({ scenario: "ransomware", mode: "solo" }, actor, T0).error.code).toBe("invalid-mode");
    expect(startRequest({ scenario: "ransomware", mode: "self", participants: [{ name: "A" }] }, actor, T0).error.code).toBe("invalid-participants");
    expect(startRequest({ scenario: "ransomware", participants: Array(21).fill({ name: "A" }) }, actor, T0).error.code).toBe("invalid-participants");
  });
  it("keeps a run on a retired version verified after a new version ships", () => {
    const old = structuredClone(scenarioAt("ransomware", 1));
    const run = { ...start(), scenarioVersion: 1, scenario: old, scenarioDigest: digestOf(old) };
    expect(integrity(run)).toBe("verified");
  });
});

describe("timed decisions", () => {
  it("scores choices, advances and completes on the last step", () => {
    const { run, rows } = answerAll(start(), ["declare", "shutdown", "pay", "staged"]);
    expect(run.status).toBe("Completed");
    expect(rows.map(r => r.points)).toEqual([10, 5, 0, 10]);
    const s = score(run, rows);
    expect(s).toMatchObject({ earned: 25, max: 40, pct: 63, grade: "Partly prepared" });
  });
  it("refuses a stale step and an early timeout, and accepts a real timeout as missed", () => {
    const run = start();
    expect(respond(run, run.id, { step: 1, choice: "declare" }, actor, T0 + 1000).error.code).toBe("stale-step");
    expect(respond(run, run.id, { step: 0, choice: null, timedOut: true }, actor, T0 + 60000).error.code).toBe("time-remaining");
    const out = respond(run, run.id, { step: 0, choice: null, timedOut: true }, actor, T0 + 180000);
    expect(out.value.response).toMatchObject({ quality: "missed", points: 0, choice: null, overtime: false });
    expect(respond(run, run.id, { step: 0, choice: "bogus" }, actor, T0).error.code).toBe("invalid-choice");
  });
  it("flags over time answers beyond the grace period", () => {
    const run = start();
    const out = respond(run, run.id, { step: 0, choice: "declare" }, actor, T0 + 180000 + GRACE_MS + 1000);
    expect(out.value.response.overtime).toBe(true);
    expect(findings({ ...out.value.run, id: run.id }, [out.value.response])[0]).toMatchObject({ key: "detect", severity: "Low" });
  });
  it("banks time across a pause so a paused run never loses time", () => {
    let run = start();
    run = pause(run, { step: 0 }, T0 + 30000).value;
    expect(elapsedMs(run, T0 + 600000)).toBe(30000);
    expect(respond(run, run.id, { step: 0, choice: "declare" }, actor, T0 + 600000).error.code).toBe("not-running");
    run = resume(run, { step: 0 }, T0 + 600000).value;
    expect(elapsedMs(run, T0 + 610000)).toBe(40000);
    expect(run.pausedAt).toBeUndefined();
  });
  it("lets facilitated runs extend the open step within limits", () => {
    let run = start();
    run = extend(run, { step: 0, seconds: 600 }).value;
    expect(view(run, [], { now: T0, actingUser: true }).steps[0].limitSeconds).toBe(780);
    expect(extend(run, { step: 0, seconds: 600 }).error.code).toBe("extension-limit");
    expect(extend(start({ mode: "self", participants: [] }), { step: 0, seconds: 60 }).error.code).toBe("not-facilitated");
    expect(extend(run, { step: 0, seconds: 5 }).error.code).toBe("invalid-extension");
  });
});

describe("views and permissions", () => {
  it("hides ratings on the open step and facilitator prompts from followers", () => {
    const run = start();
    const follower = view(run, [], { now: T0, actingUser: false }).steps[0];
    expect(follower.state).toBe("open");
    expect(JSON.stringify(follower)).not.toMatch(/"quality"|"feedback"/);
    expect(follower.facilitator).toEqual([]);
    expect(view(run, [], { now: T0, actingUser: true }).steps[0].facilitator.length).toBeGreaterThan(0);
    expect(view(run, [], { now: T0, actingUser: true }).steps[1]).not.toHaveProperty("narrative");
  });
  it("limits acting to the starter or an administrator", () => {
    const run = start();
    expect(canAct(run, { role: "editor" }, actor)).toBe(true);
    expect(canAct(run, { role: "editor" }, "other@example.test")).toBe(false);
    expect(canAct(run, { role: "admin" }, "other@example.test")).toBe(true);
    expect(canAct(run, { role: "viewer" }, actor)).toBe(false);
  });
  it("keeps the earliest response when a retry duplicates a step", () => {
    const a = { run: "r", stepIndex: 0, at: "2026-12-01T09:00:01.000Z", points: 10 };
    const b = { run: "r", stepIndex: 0, at: "2026-12-01T09:00:02.000Z", points: 0 };
    expect(responsesFor([b, a, { ...a, run: "x" }], "r")).toEqual([a]);
  });
});

describe("after-action", () => {
  it("raises findings, assigns them once and tracks them", () => {
    const { run, rows } = answerAll(start(), ["declare", "shutdown", "pay", "staged"]);
    const list = findings(run, rows);
    expect(list.map(f => [f.key, f.severity])).toEqual([["demand", "High"], ["scope", "Medium"]]);
    expect(list[0].proposed).toMatch(/ransom decision procedure/);
    const ok = assignmentRequest({ finding: "demand", owner: "cfo@example.test", due: "2027-01-15" }, run, rows, []);
    expect(ok.value).toMatchObject({ Status: "Open", Owner: "cfo@example.test", tabletopFinding: "demand" });
    expect(ok.value.title).toBe(list[0].proposed);
    expect(assignmentRequest({ finding: "demand", owner: "x", due: "2027-01-15" }, run, rows, [ok.value]).error.code).toBe("already-assigned");
    expect(assignmentRequest({ finding: "detect", owner: "x", due: "2027-01-15" }, run, rows, []).error.code).toBe("unknown-finding");
    expect(assignmentRequest({ finding: "demand", owner: "", due: "2027-01-15" }, run, rows, []).error.code).toBe("invalid-owner");
    expect(assignmentRequest({ finding: "demand", owner: "x", due: "2027-02-30" }, run, rows, []).error.code).toBe("invalid-due");
    const custom = assignmentRequest({ finding: "custom", title: "Refresh the contact list", owner: "x", due: "2027-01-15" }, run, rows, []);
    expect(custom.value.tabletopFinding).toMatch(/^custom-/);
    const track = tracking([{ id: "a", title: "t", Owner: "o", "Due date": "2026-12-01", Status: "Open" },
      { id: "b", title: "t", Owner: "o", "Due date": "2026-12-01", Status: "Done", closedAt: "x", verifiedAt: "y" }], "2026-12-20");
    expect(track).toMatchObject({ open: 1, overdue: 1, closed: 1, verified: 1 });
  });
  it("refuses assignment before completion and signs off once", () => {
    const run = start();
    expect(assignmentRequest({ finding: "custom", title: "x", owner: "o", due: "2027-01-01" }, run, [], []).error.code).toBe("not-complete");
    expect(signOff(run, { summary: "x" }, actor, T0).error.code).toBe("not-complete");
    const { run: done } = answerAll(run, ["declare", "segment", "counsel", "staged"]);
    const signed = signOff(done, { summary: "Strong session." }, actor, T0 + 60000).value;
    expect(signed.signedOffBy).toBe(actor);
    expect(signOff(signed, { summary: "Again" }, actor, T0).error.code).toBe("signed");
  });
  it("abandons with a reason and writes an escaped Markdown report", () => {
    const run = start({ title: "Q4 <script> drill" });
    expect(abandon(run, {}, actor, T0).error.code).toBe("invalid-reason");
    const ended = { ...abandon(run, { reason: "Fire alarm" }, actor, T0 + 5000).value, id: run.id };
    expect(ended.status).toBe("Abandoned");
    expect(abandon(ended, { reason: "again" }, actor, T0).error.code).toBe("closed");
    const v = view(ended, [], { now: T0, actingUser: false });
    expect(v.steps.every(s => s.state === "skipped")).toBe(true);
    const md = reportMarkdown(v, [], tracking([], "2026-12-01"));
    expect(md).toContain("Q4 \\<script\\> drill");
    expect(md).toContain("Not reached");
    expect(listRow(ended, [], T0)).toMatchObject({ status: "Abandoned", progress: "0/4", pct: null, remainingMs: null });
  });
});
