/**
 * Policy authoring and campaigns: lifecycle rules and the real Express routes.
 * Persistence, identity and storage are synthetic fixtures.
 */
import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { seal, open } from "./crypto.mjs";
import { testAddress } from "./test-address.mjs";
import { sections, choices, optionalChoices, derived } from "./model.mjs";
import { policyTypes, suggestPolicyType, validatePolicyTypes } from "./libraries.mjs";
import { draftQuestions } from "./questionnaire-drafter.mjs";
import {
  applyNamedApprover, campaignProgress, campaignRecipients, contentDigest, currentPublication, effectivePolicies,
  lifecycleStage, policyEligible, snapshotOf,
} from "./uplift/policies/lifecycle.mjs";
import { draftFields } from "./uplift/policies/routes.mjs";

describe("model and library", () => {
  it("adds lifecycle fields after the existing policy keys without renaming any", () => {
    expect(sections.policies.slice(0, 5)).toEqual(["Policies", "Owner", "Policy text", "Review state", "Review date"]);
    for (const field of ["Approver", "Classification", "Policy type", "Review frequency"]) expect(sections.policies).toContain(field);
    for (const field of ["Classification", "Policy type", "Review frequency"]) expect(optionalChoices).toContain(field);
    expect(choices.Classification).toEqual(["Public", "Internal", "Confidential", "Restricted"]);
    expect(choices["Policy type"]).toEqual(policyTypes.map(t => t.type));
    expect(choices["Review state"]).toEqual(["Draft", "In review", "Approved"]);
    for (const kind of ["policy-versions", "policy-campaigns"]) {
      expect(derived).toContain(kind);
      expect(Object.hasOwn(sections, kind)).toBe(false);
    }
  });

  it("links policy types to known baseline requirements and suggests a type from the title", () => {
    expect(() => validatePolicyTypes(policyTypes)).not.toThrow();
    expect(() => validatePolicyTypes([...policyTypes, { type: "Bad", requirements: ["REQ-999"] }])).toThrow();
    expect(() => validatePolicyTypes([...policyTypes, policyTypes[0]])).toThrow();
    expect(policyTypes.find(t => t.type === "Access control").requirements).toContain("REQ-01");
    expect(suggestPolicyType("Password and sign-in policy")).toBe("Authentication");
    expect(suggestPolicyType("Vendor management policy")).toBe("Vendor management");
    expect(suggestPolicyType("Something else")).toBe("");
  });
});

describe("lifecycle rules", () => {
  const policy = { id: "p1", title: "Access control policy", version: 2, "Policy text": "Owners approve access.", "Review state": "Approved",
    editedBy: "author", approvals: [{ actor: "reviewer", at: "2026-01-01T00:00:00Z" }], approvedBy: "reviewer" };

  it("binds the digest to the policy, version, title and exact text", () => {
    const base = { policy: "p1", version: 2, title: "T", text: "Body" };
    const digest = contentDigest(base);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    for (const change of [{ policy: "p2" }, { version: 3 }, { title: "T2" }, { text: "Body " }])
      expect(contentDigest({ ...base, ...change })).not.toBe(digest);
    expect(snapshotOf(policy).digest).toBe(contentDigest({ policy: "p1", version: 2, title: policy.title, text: policy["Policy text"] }));
  });

  it("keeps the published version in force while a revision is drafted", () => {
    const snapshot = { ...snapshotOf(policy), id: "v2" };
    const revising = { ...policy, version: 3, "Review state": "Draft", "Policy text": "New words" };
    expect(currentPublication(revising, [snapshot])).toBe(snapshot);
    expect(lifecycleStage(revising, snapshot, "2026-06-01")).toBe("Revision draft");
    expect(lifecycleStage({ ...revising, "Review state": "In review" }, snapshot, "2026-06-01")).toBe("Revision in review");
    // An approved policy without a recorded snapshot still counts as published.
    const legacy = currentPublication(policy, []);
    expect(legacy).toMatchObject({ version: 2, virtual: true, backfilled: true });
    expect(currentPublication({ ...policy, "Review state": "Draft" }, [])).toBeNull();
  });

  it("derives renewal stages from the next review date", () => {
    expect(lifecycleStage({ "Review state": "Draft" }, null, "2026-06-01")).toBe("Draft");
    expect(lifecycleStage({ "Review state": "In review" }, null, "2026-06-01")).toBe("In review");
    expect(lifecycleStage({ "Review state": "Approved", "Review date": "2026-12-01" }, {}, "2026-06-01")).toBe("Published");
    expect(lifecycleStage({ "Review state": "Approved", "Review date": "2026-06-20" }, {}, "2026-06-01")).toBe("Renewal due");
    expect(lifecycleStage({ "Review state": "Approved", "Review date": "2026-05-31" }, {}, "2026-06-01")).toBe("Renewal overdue");
  });

  it("holds final approval until the named approver has approved", () => {
    const state = { "Review state": "Approved", approvals: [{ actor: "other@x.test" }], approvedBy: "other@x.test" };
    expect(applyNamedApprover(state, { Approver: "Named@x.test" })).toMatchObject({ "Review state": "In review", waitingFor: "Named@x.test" });
    expect(applyNamedApprover({ ...state, approvals: [...state.approvals, { actor: "named@x.test" }] }, { Approver: "Named@x.test" })["Review state"]).toBe("Approved");
    expect(applyNamedApprover(state, { Approver: "" })["Review state"]).toBe("Approved");
    expect(applyNamedApprover(state, { Approver: "named@x.test" }, true)["Review state"]).toBe("Approved");
  });

  it("selects active recipients once and counts version bound acknowledgements", () => {
    const people = [
      { title: "Bea", Email: testAddress("bea"), Team: "Ops", Status: "Active" },
      { title: "Al", Email: testAddress("al"), Team: "Eng", Status: "Active" },
      { title: "Al twin", Email: testAddress("AL"), Team: "Eng", Status: "Active" },
      { title: "Gone", Email: testAddress("gone"), Team: "Ops", Status: "Left" },
      { title: "No email", Email: "", Team: "Ops" },
    ];
    expect(campaignRecipients(people).map(r => r.name)).toEqual(["Al", "Bea"]);
    expect(campaignRecipients(people, { audience: "team", team: "Ops" }).map(r => r.name)).toEqual(["Bea"]);
    const campaign = { policy: "p1", version: 2, status: "Open", dueDate: "2026-05-01", recipients: campaignRecipients(people) };
    const acks = [{ policy: "p1", version: 2, actor: testAddress("AL") }, { policy: "p1", version: 1, actor: testAddress("bea") },
      { policy: "p2", version: 2, actor: testAddress("bea") }];
    expect(campaignProgress(campaign, acks, "2026-06-01")).toMatchObject({ total: 2, acknowledged: 1, percent: 50, overdue: true, complete: false });
    expect(campaignProgress({ ...campaign, status: "Closed" }, acks, "2026-06-01").overdue).toBe(false);
  });

  it("validates draft fields with a reason", () => {
    expect(draftFields({ title: "  Name  ", "Policy text": "a\r\nb  " }).data).toMatchObject({ title: "Name", "Policy text": "a\nb" });
    expect(draftFields({ title: "" }).problem.body.code).toBe("invalid-title");
    expect(draftFields({ title: "x", Approver: "not an email" }).problem.body.code).toBe("invalid-approver");
    expect(draftFields({ title: "x", Classification: "Secret" }).problem.body.code).toBe("invalid-choice");
    expect(draftFields({ title: "x", "Review date": "2026-02-30" }).problem.body.code).toBe("invalid-review-date");
    expect(draftFields({ title: "x", "Policy text": "a".repeat(16001) }).problem.body.code).toBe("text-too-long");
    expect(draftFields({ title: 7 }).problem.status).toBe(400);
  });

  it("applies one policy eligibility rule to questionnaire drafting and the AI advisor", () => {
    const now = Date.parse("2026-06-01T12:00:00Z");
    expect(policyEligible({ "Review state": "Approved" }, now)).toBe(true);
    expect(policyEligible({ "Review state": "Approved", "Review date": "2026-06-01" }, now)).toBe(true);
    expect(policyEligible({ "Review state": "Approved", "Review date": "2026-05-31" }, now)).toBe(false);
    expect(policyEligible({ "Review state": "In review" }, now)).toBe(false);
    // The lifecycle rule matches the drafter's own filter on the same approval fields.
    const question = [{ question: "Do you encrypt customer data at rest?" }];
    for (const extra of [{}, { "Review date": "2026-06-01" }, { "Review date": "2026-05-31" }, { "Review state": "In review" }]) {
      const row = { id: "p1", title: "Encryption policy", "Review state": "Approved", "Policy text": "Encrypt customer data at rest.", ...extra };
      const cited = draftQuestions(question, { policies: [row] }, now)[0].policies.length > 0;
      expect(cited).toBe(policyEligible(row, now));
    }
    const published = { ...snapshotOf({ id: "11111111-1111-4111-8111-111111111111", title: "Encryption policy", version: 1,
      "Policy text": "Encrypt customer data at rest and in transit." }), id: "v1" };
    const working = [{ id: published.policy, title: "Encryption policy draft", version: 2, "Review state": "Draft", "Policy text": "Rewrite" }];
    const [effective] = effectivePolicies(working, [published]);
    expect(effective).toMatchObject({ "Review state": "Approved", version: 1, title: "Encryption policy", revisionState: "Draft" });
    const [row] = draftQuestions([{ question: "Do you encrypt customer data at rest?" }], { policies: effectivePolicies(working, [published]) }, now);
    expect(row.policies.map(p => p.title)).toEqual(["Encryption policy"]);
    expect(draftQuestions([{ question: "Do you encrypt customer data at rest?" }], { policies: working }, now)[0].policies).toEqual([]);
  });
});

// Real Express routes on loopback. Persistence, storage and collectors are fixtures.
const tenant = randomUUID(), key = randomBytes(32), objects = new Map(), rows = new Map(), sessions = new Map();
const bucket = kind => rows.get(kind) ?? rows.set(kind, new Map()).get(kind);
const db = {
  policies: {lock:async () => {},list:async () => [],history:async () => [],change:vi.fn(async () => ({ok:true}))},
  reserveLogin: async () => true,
  resetLogin: async () => {},
  list: async kind => [...bucket(kind).values()].map(r => structuredClone(r)),
  lockRecord: async (kind, id) => (bucket(kind).has(id) ? structuredClone(bucket(kind).get(id)) : null),
  put: async (kind, data, id = randomUUID()) => { bucket(kind).set(id, structuredClone({ ...data, id, updated: new Date() })); return id; },
  removeRecord: async (kind, id) => bucket(kind).delete(id),
  transaction: async work => work(db),
  withCollectionLock: async work => work(db),
  remember: async (kind, id, value) => sessions.set(kind + id, value),
  recall: async (kind, id, consume) => {
    const value = sessions.get(kind + id);
    if (consume) sessions.delete(kind + id);
    return value && { ...value };
  },
};
vi.mock("./db.mjs", () => ({
  tenant, secret: () => randomUUID(),
  initialize: async () => ({ version: 1, key, keys: new Map([[1, key]]) }), repository: () => db,
  tx: async work => work({ query: async (sql, args) => ({ rows: [await db.lockRecord(...args)] }) }),
}));
vi.mock("./runtime.mjs", () => ({ collectorContext: () => ({}) }));
vi.mock("./monitor.mjs", () => ({ collect: async () => {} }));
vi.mock("./storage.mjs", () => ({
  check: async () => {}, inspect: async () => null,
  upload: async (ring, id, bytes) => objects.set(id, seal(key, [tenant, "objects", id, 1], bytes)),
  download: async (ring, id) => open(key, [tenant, "objects", id, 1], objects.get(id)),
}));
// Directory roles come from the synthetic address local part, ignoring any suffix after a dot.
vi.mock("./auth.mjs", async original => ({ ...await original(), roleFor: async (env, store, email) => email.split("@")[0].split(".")[0] }));

let server, app, apiBase, origin;
const people = ["operator", "admin", "admin.second", "editor", "viewer", "auditor", "guest"];
const sid = Object.fromEntries(people.map(r => [r, randomUUID()]));
const email = who => testAddress(who);
beforeAll(async () => {
  server = createServer((req, res) => app(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  apiBase = origin + "/api/";
  vi.stubEnv("PUBLIC_ORIGIN", origin);
  vi.stubEnv("SAMPLE_WORKSPACE", "off");
  vi.stubEnv("TRUST_CRM_URL", "");
  vi.stubEnv("SSO_PROVIDER", "local");
  vi.stubEnv("ADMIN_HASH", ["s1", randomBytes(16).toString("hex"), randomBytes(32).toString("hex")].join(":"));
});
beforeEach(async () => {
  const { createApi } = await import("./api.mjs");
  app = await createApi();
  rows.clear(); objects.clear(); sessions.clear();
  await db.remember("session", sid.operator, { local: true });
  for (const who of people.slice(1)) await db.remember("session", sid[who], { email: email(who) });
  await db.put("company", { title: "Synthetic Co", approvalCount: "1" }, "00000000-0000-4000-8000-000000000001");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve => server.close(resolve));
});
it("restricts exception writes to admins and attributes them to the session", async () => {
  for (const as of ["editor","viewer","auditor","guest"]) {
    for (const action of ["grant","renew","revoke"])
      await call("policy-exceptions/"+action,{as,body:{},status:403});
    for (const path of ["policy-exceptions","policy-audit"])
      await call(path,{as,status:["editor","viewer"].includes(as) ? 200 : 403});
  }
  expect(db.policies.change).not.toHaveBeenCalled();
  const {targets} = await call("policy-exceptions");
  const body = {...targets[0],actor:"spoof",approver:"spoof",event_type:"exception_auto_expired"};
  await call("policy-exceptions/grant",{as:"admin",body});
  expect(db.policies.change).toHaveBeenCalledWith("grant",body,email("admin"),targets[0]);
  const Control = await db.put("controls",{title:"Review",Owner:"Team"});
  const approval = {Control,State:"Approved",Reason:"Review",compensating_controls:"Weekly check"};
  await call("data/exceptions",{body:{...approval,Expires:new Date(Date.now()+366*86400000).toISOString().slice(0,10)},status:400});
  const {id} = await call("data/exceptions",{body:{...approval,Expires:new Date(Date.now()+86400000).toISOString().slice(0,10)}});
  expect(db.policies.change).toHaveBeenCalledWith("grant",expect.objectContaining({owner:"Team"}),"Operator",
    expect.objectContaining({control_id:Control,policy_key:"manual-control"}),id);
  await call("policy-exceptions/revoke",{body:{id,revocation_reason:"Retired"}});
  expect(await db.lockRecord("exceptions",id)).toMatchObject({State:"Revoked"});
});

async function call(path, { body, as = "operator", status = 200 } = {}) {
  const response = await fetch(apiBase + path, { method: body === undefined ? "GET" : "POST",
    headers: { origin, cookie: "sid=" + sid[as], "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = response.headers.get("content-type") || "";
  const parsed = type.includes("json") ? await response.json() : await response.text();
  expect(response.status, path + " " + JSON.stringify(parsed)).toBe(status);
  return parsed;
}
const workspace = (as = "operator") => call("policies/workspace", { as });
const find = async (id, as) => (await workspace(as)).policies.find(p => p.id === id);
const policyRow = id => bucket("policies").get(id);
const policyEvents = id => [...bucket("events").values()].filter(e => e.kind === "policies" && e.record === id);
const draft = { title: "Access control policy", Owner: "Security lead", Classification: "Internal", "Policy type": "Access control",
  "Review frequency": "Annual", "Policy text": "# Access\n\nOwners approve access before it is granted." };
async function publish(as = "editor", approver = "admin", extra = {}) {
  const { id } = await call("policies", { as, body: { ...draft, ...extra } });
  await call("policies/" + id + "/submit", { as, body: { revision: policyRow(id).revision } });
  const result = await call("policies/" + id + "/approve", { as: approver, body: { revision: policyRow(id).revision, note: "Reviewed" } });
  return { id, result };
}

describe("policy lifecycle routes", () => {
  it("names a role check on every route and mounts after the session gate", () => {
    const api = readFileSync(new URL("./api.mjs", import.meta.url), "utf8").replace(/\r/g, "");
    const gate = api.indexOf("app.use((req, res, next) => (req.user ? next() : res.sendStatus(401)))");
    expect(api.indexOf("mountPolicyLifecycle(app")).toBeGreaterThan(gate);
    const source = readFileSync(new URL("./uplift/policies/routes.mjs", import.meta.url), "utf8").replace(/\r/g, "");
    const found = [...source.matchAll(/app\.(get|post|put|patch|delete|all)\(\s*"([^"]+)"/g)];
    expect(found.map(m => m[1] + " " + m[2]).sort()).toEqual([
      "get /api/policies/:id/versions", "get /api/policies/:id/versions/:version/markdown", "get /api/policies/workspace",
      "post /api/policies", "post /api/policies/:id/acknowledge", "post /api/policies/:id/approve", "post /api/policies/:id/campaigns",
      "post /api/policies/:id/campaigns/:campaign/close", "post /api/policies/:id/draft", "post /api/policies/:id/renew",
      "post /api/policies/:id/return", "post /api/policies/:id/submit"]);
    for (const m of found) expect(source.slice(m.index, m.index + 80), m[2]).toMatch(/staffOnly|writer|adminOnly/);
  });

  it("keeps outside roles and viewers out of authoring", async () => {
    for (const as of ["auditor", "guest"]) {
      await call("policies/workspace", { as, status: 403 });
      await call("policies", { as, body: draft, status: 403 });
    }
    await call("policies", { as: "viewer", body: draft, status: 403 });
    const { id } = await call("policies", { as: "editor", body: draft });
    await call("policies/" + id + "/draft", { as: "viewer", body: { ...draft, revision: policyRow(id).revision }, status: 403 });
    await call("policies/" + id + "/submit", { as: "editor", body: { revision: policyRow(id).revision } });
    await call("policies/" + id + "/approve", { as: "editor", body: { revision: policyRow(id).revision }, status: 403 });
    await call("policies/" + id + "/versions", { as: "auditor", status: 403 });
    expect((await workspace("viewer")).policies).toHaveLength(1);
  });

  it("authors a Markdown draft, rejects stale saves and requires an owner before review", async () => {
    const { id, revision } = await call("policies", { as: "editor", body: { ...draft, Owner: "" } });
    expect(policyRow(id)).toMatchObject({ "Review state": "Draft", version: 1, editedBy: email("editor"), Classification: "Internal",
      "Policy type": "Access control", "Policy text": draft["Policy text"] });
    expect((await call("policies/" + id + "/submit", { as: "editor", body: { revision }, status: 400 })).code).toBe("owner-required");
    expect((await call("policies/" + id + "/draft", { as: "editor", body: { ...draft, revision: "stale" }, status: 409 })).code).toBe("stale-policy");
    const saved = await call("policies/" + id + "/draft", { as: "editor", body: { ...draft, revision } });
    expect(saved.version).toBe(1);
    expect((await call("policies/" + id + "/draft", { as: "editor", body: { ...draft, revision: saved.revision }, status: 409 })).code).toBe("no-change");
    expect((await call("policies/" + id + "/draft", { as: "editor", body: { ...draft, Approver: email("editor"), revision: saved.revision } })));
    expect((await call("policies/" + id + "/submit", { as: "editor", body: { revision: policyRow(id).revision }, status: 400 })).code).toBe("approver-is-author");
    const summary = await find(id);
    expect(summary).toMatchObject({ stage: "Draft", published: null, requirements: ["REQ-01", "REQ-02", "REQ-07", "REQ-08"] });
  });

  it("publishes only after independent approval and the named approver, and records an immutable snapshot", async () => {
    const { id } = await call("policies", { as: "admin", body: { ...draft, Approver: email("admin.second") } });
    await call("policies/" + id + "/submit", { as: "admin", body: { revision: policyRow(id).revision } });
    expect((await call("policies/" + id + "/approve", { as: "admin", body: { revision: policyRow(id).revision }, status: 403 })).code)
      .toBe("author-cannot-approve");
    // Approval from someone other than the named approver is recorded but does not publish.
    const local = await call("policies/" + id + "/approve", { as: "operator", body: { revision: policyRow(id).revision } });
    expect(local["Review state"]).toBe("Approved");
    expect(bucket("policy-versions").size).toBe(1);

    const second = await call("policies", { as: "editor", body: { ...draft, title: "Change management policy", Approver: email("admin.second") } });
    await call("policies/" + second.id + "/submit", { as: "editor", body: { revision: policyRow(second.id).revision } });
    const waiting = await call("policies/" + second.id + "/approve", { as: "admin", body: { revision: policyRow(second.id).revision } });
    expect(waiting).toMatchObject({ "Review state": "In review" });
    expect(waiting.message).toMatch(/named approver/);
    expect((await call("policies/" + second.id + "/approve", { as: "admin", body: { revision: policyRow(second.id).revision }, status: 409 })).code)
      .toBe("already-approved");
    const done = await call("policies/" + second.id + "/approve", { as: "admin.second", body: { revision: policyRow(second.id).revision, note: "Signed off" } });
    expect(done["Review state"]).toBe("Approved");
    const snapshot = [...bucket("policy-versions").values()].find(v => v.policy === second.id);
    expect(snapshot).toMatchObject({ version: 1, publishedBy: email("admin.second"), Approver: email("admin.second"),
      "Policy text": draft["Policy text"], digest: done.digest });
    expect(snapshot.approvals.map(a => a.actor)).toEqual([email("admin"), email("admin.second")]);
    expect(policyRow(second.id)["Review date"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(policyEvents(second.id).map(e => e.action)).toEqual(["create", "submit", "approve", "approve", "publish"]);
    await call("data/policy-versions", { as: "editor", body: { title: "Forged" }, status: 404 });
  });

  it("requires two distinct approvers when the workspace asks for two", async () => {
    await db.put("company", { title: "Synthetic Co", approvalCount: "2" }, "00000000-0000-4000-8000-000000000001");
    const { id, result } = await publish("editor", "admin");
    expect(result["Review state"]).toBe("In review");
    expect(result.message).toMatch(/1 more approval/);
    expect(bucket("policy-versions").size).toBe(0);
    const done = await call("policies/" + id + "/approve", { as: "admin.second", body: { revision: policyRow(id).revision } });
    expect(done["Review state"]).toBe("Approved");
  });

  it("returns a review to draft with a reason", async () => {
    const { id } = await call("policies", { as: "editor", body: draft });
    await call("policies/" + id + "/submit", { as: "editor", body: { revision: policyRow(id).revision } });
    await call("policies/" + id + "/return", { as: "admin", body: { revision: policyRow(id).revision, note: "" }, status: 400 });
    await call("policies/" + id + "/return", { as: "admin", body: { revision: policyRow(id).revision, note: "Add the review cadence" } });
    expect(policyRow(id)).toMatchObject({ "Review state": "Draft", returnNote: "Add the review cadence", returnedBy: email("admin"), approvals: [] });
  });

  it("starts a new draft when a published policy changes and keeps acknowledgements on their version", async () => {
    const { id, result } = await publish();
    const first = await find(id, "viewer");
    expect(first).toMatchObject({ stage: "Published", published: { version: 1, digest: result.digest, recorded: true } });
    await call("policies/" + id + "/acknowledge", { as: "viewer", body: { version: 1, digest: "0".repeat(64) }, status: 409 });
    expect((await call("policies/" + id + "/acknowledge", { as: "viewer", body: { version: 1, digest: result.digest } })).ok).toBe(true);
    expect((await call("policies/" + id + "/acknowledge", { as: "viewer", body: { version: 1, digest: result.digest } })).already).toBe(true);
    await call("policies/" + id + "/acknowledge", { as: "auditor", body: { version: 1, digest: result.digest }, status: 403 });

    // Details only: no new version.
    const details = await call("policies/" + id + "/draft", { as: "editor", body: { ...draft, Owner: "Platform lead", revision: policyRow(id).revision } });
    expect(details).toMatchObject({ version: 1, "Review state": "Approved" });
    // Text change: version 2 starts as a draft while version 1 stays in force.
    const revised = await call("policies/" + id + "/draft", { as: "editor",
      body: { ...draft, "Policy text": draft["Policy text"] + "\n\n- Review access each quarter.", changeNote: "Quarterly reviews", revision: policyRow(id).revision } });
    expect(revised).toMatchObject({ version: 2, "Review state": "Draft" });
    const during = await find(id, "viewer");
    expect(during).toMatchObject({ stage: "Revision draft", version: 2, published: { version: 1, digest: result.digest }, acknowledged: 1 });
    // People can still acknowledge the version in force during the revision.
    await call("policies/" + id + "/acknowledge", { as: "editor", body: { version: 1, digest: result.digest } });
    await call("policies/" + id + "/acknowledge", { as: "editor", body: { version: 2, digest: result.digest }, status: 409 });

    await call("policies/" + id + "/submit", { as: "editor", body: { revision: policyRow(id).revision } });
    const v2 = await call("policies/" + id + "/approve", { as: "admin", body: { revision: policyRow(id).revision } });
    expect(v2.digest).not.toBe(result.digest);
    const versions = await call("policies/" + id + "/versions", { as: "viewer" });
    expect(versions.map(v => [v.version, v.inForce, v.acknowledged])).toEqual([[2, true, 0], [1, false, 2]]);
    expect(versions[0].changeNote).toBe("Quarterly reviews");
    expect(versions[1]["Policy text"]).toBe(draft["Policy text"]);
    const old = await call("policies/" + id + "/acknowledge", { as: "admin", body: { version: 1, digest: result.digest }, status: 409 });
    expect(old.code).toBe("not-current");
    const acks = [...bucket("acknowledgements").values()].filter(a => a.policy === id);
    expect(acks.map(a => [a.version, a.actor, a.digest])).toEqual([[1, email("viewer"), result.digest], [1, email("editor"), result.digest]]);
    const markdown = await call("policies/" + id + "/versions/1/markdown", { as: "viewer" });
    expect(markdown).toContain("SHA-256: " + result.digest);
    expect(markdown).toContain("Owners approve access before it is granted.");
  });

  it("runs an acknowledgement campaign with durable progress and closes or supersedes it", async () => {
    for (const [name, team, status] of [["viewer", "Ops", "Active"], ["editor", "Eng", "Active"], ["departed", "Ops", "Left"]])
      await db.put("people", { title: name, Email: email(name), Team: team, Status: status });
    await call("policies", { as: "editor", body: draft }).then(async ({ id }) => {
      expect((await call("policies/" + id + "/campaigns", { as: "editor", body: { audience: "everyone", dueDate: "2099-01-01" }, status: 409 })).code)
        .toBe("not-published");
    });
    const { id, result } = await publish();
    await call("policies/" + id + "/campaigns", { as: "viewer", body: { audience: "everyone", dueDate: "2099-01-01" }, status: 403 });
    await call("policies/" + id + "/campaigns", { as: "editor", body: { audience: "everyone", dueDate: "2000-01-01" }, status: 400 });
    expect((await call("policies/" + id + "/campaigns", { as: "editor", body: { audience: "team", team: "Nobody", dueDate: "2099-01-01" }, status: 400 })).code)
      .toBe("no-recipients");
    const started = await call("policies/" + id + "/campaigns", { as: "editor", body: { audience: "everyone", dueDate: "2099-01-01" } });
    expect(started.recipients).toBe(2);
    expect((await call("policies/" + id + "/campaigns", { as: "editor", body: { audience: "everyone", dueDate: "2099-01-01" }, status: 409 })).code)
      .toBe("campaign-open");

    let mine = await workspace("viewer");
    expect(mine.mine).toEqual([expect.objectContaining({ policy: id, version: 1, digest: result.digest, dueDate: "2099-01-01", campaign: started.id })]);
    expect(mine.teams).toEqual(["Eng", "Ops"]);
    await call("policies/" + id + "/acknowledge", { as: "viewer", body: { version: 1, digest: result.digest } });
    mine = await workspace("viewer");
    expect(mine.mine).toEqual([]);
    expect(mine.acknowledgedByMe).toEqual([expect.objectContaining({ policy: id, version: 1 })]);
    const summary = mine.policies.find(p => p.id === id);
    expect(summary.campaign.progress).toMatchObject({ total: 2, acknowledged: 1, percent: 50 });
    expect(summary.campaign.progress.pending.map(p => p.email)).toEqual([email("editor")]);
    expect([...bucket("acknowledgements").values()][0]).toMatchObject({ campaign: started.id, digest: result.digest });

    const closed = await call("policies/" + id + "/campaigns/" + started.id + "/close", { as: "editor", body: {} });
    expect(closed).toMatchObject({ acknowledged: 1, pending: 1 });
    expect(bucket("policy-campaigns").get(started.id)).toMatchObject({ status: "Closed", summary: { total: 2, acknowledged: 1, pending: 1 } });
    await call("policies/" + id + "/campaigns/" + started.id + "/close", { as: "editor", body: {}, status: 409 });

    // A new version supersedes an open campaign for the earlier version.
    const again = await call("policies/" + id + "/campaigns", { as: "admin", body: { audience: "team", team: "Eng", dueDate: "2099-02-01" } });
    expect(again.recipients).toBe(1);
    await call("policies/" + id + "/draft", { as: "editor", body: { ...draft, "Policy text": "Changed", revision: policyRow(id).revision } });
    await call("policies/" + id + "/submit", { as: "editor", body: { revision: policyRow(id).revision } });
    await call("policies/" + id + "/approve", { as: "admin", body: { revision: policyRow(id).revision } });
    expect(bucket("policy-campaigns").get(again.id).status).toBe("Superseded");
  });

  it("renews a published policy without changing its version or acknowledgements", async () => {
    const { id, result } = await publish();
    await call("policies/" + id + "/acknowledge", { as: "viewer", body: { version: 1, digest: result.digest } });
    await call("policies/" + id + "/renew", { as: "editor", body: { revision: policyRow(id).revision, note: "Still accurate" }, status: 403 });
    await call("policies/" + id + "/renew", { as: "admin", body: { revision: policyRow(id).revision, note: "" }, status: 400 });
    await call("policies/" + id + "/renew", { as: "admin", body: { revision: policyRow(id).revision, note: "x", nextReview: "2001-01-01" }, status: 400 });
    await call("policies/" + id + "/renew", { as: "admin", body: { revision: policyRow(id).revision, note: "Still accurate", nextReview: "2099-03-01" } });
    expect(policyRow(id)).toMatchObject({ version: 1, "Review state": "Approved", "Review date": "2099-03-01", lastReviewedBy: email("admin") });
    expect(policyRow(id).renewals).toEqual([expect.objectContaining({ note: "Still accurate", version: 1, next: "2099-03-01" })]);
    await call("policies/" + id + "/renew", { as: "admin", body: { revision: policyRow(id).revision, note: "Annual" } });
    expect(policyRow(id).renewals).toHaveLength(2);
    expect((await find(id)).acknowledged).toBe(1);
    expect(policyEvents(id).filter(e => e.action === "renew")).toHaveLength(2);
  });

  it("records the snapshot when the record form moves an approved policy back to draft", async () => {
    // A policy approved before snapshots existed: approved through the record route, then edited there.
    const { id } = await call("data/policies", { body: { ...draft, "Review state": "Draft" } });
    await call("data/policies", { body: { ...draft, id, "Review state": "In review" } });
    await call("data/policies", { body: { ...draft, id, "Review state": "Approved" } });
    const published = [...bucket("policy-versions").values()];
    expect(published).toEqual([expect.objectContaining({ policy: id, version: 1, publishedBy: "Operator" })]);
    expect(policyRow(id).revision).toMatch(/^[0-9a-f-]{36}$/);
    const acknowledged = await call("acknowledge", { as: "viewer", body: { id, version: 1 } });
    expect(acknowledged.ok).toBe(true);
    await call("data/policies", { body: { ...draft, id, "Policy text": "Edited", "Review state": "Draft" } });
    expect(policyRow(id)).toMatchObject({ version: 2, "Review state": "Draft", Classification: "Internal", "Policy type": "Access control" });
    const summary = await find(id);
    expect(summary).toMatchObject({ stage: "Revision draft", published: { version: 1 }, acknowledged: 1 });
    // An older client that leaves out lifecycle fields keeps their saved values.
    const { Classification, "Policy type": type, Approver, "Review frequency": frequency, ...older } = draft;
    await call("data/policies", { body: { ...older, id, "Policy text": "Edited again", "Review state": "Draft" } });
    expect(policyRow(id)).toMatchObject({ Classification, "Policy type": type, "Review frequency": frequency });
  });

  it("applies the named approver rule to the record route as well", async () => {
    const { id } = await call("data/policies", { as: "editor", body: { ...draft, Approver: email("admin.second"), "Review state": "In review" } });
    await call("data/policies", { as: "admin", body: { ...draft, id, Approver: email("admin.second"), "Review state": "Approved" } });
    expect(policyRow(id)["Review state"]).toBe("In review");
    expect(bucket("policy-versions").size).toBe(0);
    await call("data/policies", { as: "admin.second", body: { ...draft, id, Approver: email("admin.second"), "Review state": "Approved" } });
    expect(policyRow(id)["Review state"]).toBe("Approved");
    expect(bucket("policy-versions").size).toBe(1);
  });

  it("backfills a snapshot when an acknowledgement arrives for a policy approved before versions were recorded", async () => {
    const id = await db.put("policies", { ...draft, "Review state": "Approved", version: 3, editedBy: "earlier", approvedBy: "earlier reviewer" });
    const summary = await find(id, "viewer");
    expect(summary.published).toMatchObject({ version: 3, recorded: false });
    await call("policies/" + id + "/acknowledge", { as: "viewer", body: { version: 3, digest: summary.published.digest } });
    expect([...bucket("policy-versions").values()]).toEqual([expect.objectContaining({ policy: id, version: 3, backfilled: true })]);
    expect((await find(id, "viewer")).published.recorded).toBe(true);
  });
});
