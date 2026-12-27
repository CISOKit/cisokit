import { expect, it, vi, afterEach } from "vitest";
import { createHash } from "node:crypto";
import { can } from "./policy.mjs";
import { mountCarryForward } from "./uplift/audit-carry-forward/routes.mjs";
import { nextPeriod } from "../src/selfhost/uplift/audit-carry-forward/CarryForward";

afterEach(() => vi.useRealTimers());
const input = { start: "2028-01-01", end: "2028-03-31", title: "Quarterly review" };
const bytes = Buffer.from("synthetic snapshot");
const digest = createHash("sha256").update(bytes).digest("hex");

function fixture() {
  vi.useFakeTimers({ now: new Date("2028-01-02"), toFake: ["Date"] });
  const source = { id: "prior", title: "Last review", Control: "one", Scope: "Operations",
    "Auditor email": "review@example.test", "Period start": "2027-10-01", "Period end": "2027-12-31",
    closedAt: "2028-01-01", closure: { statement: "Complete" }, draw: {}, engagement: {
      lead: "Alex", controls: ["two"], milestones: { kickoff: "2027-10-01" }, revision: "old" } };
  const request = { id: "r", Audit: "prior", Control: "two", title: "Export", assignee: "Lee",
    "Due date": "2027-10-12", "Evidence request": "Provide the export", Status: "Accepted",
    Response: "Prior response", acceptedBy: "Review", acceptedDigest: digest, comments: ["prior"],
    sample: "draw", objectId: "obj", evidenceId: "file", evidenceDigest: digest };
  const file = { id: "file", title: "Inventory", object: "obj", digest, Control: "two",
    uploadedAt: "2027-12-30", uploadedBy: "owner@example.test" };
  const records = { audits: [source], controls: [{ id: "one", title: "Access", Owner: "Sam" }, { id: "two", title: "Assets" }],
    auditor: [request, { id: "s", Audit: "prior", title: "Report", Status: "Open" },
      { id: "gone", Audit: "prior", Status: "Withdrawn" }, { id: "other", Audit: "other" }],
    "evidence-vault": [file], "evidence-mapping": [], "evidence-reviews": [], events: [] };
  const store = {
    list: async kind => records[kind],
    lockRecord: vi.fn(async (kind, id) => records[kind].find(r => r.id === id)),
    put: vi.fn(async (kind, data) => {
      const id = kind + records[kind].length;
      records[kind].push({ ...data, id });
      return id;
    }),
  };
  const routes = {};
  const readObject = vi.fn(async () => bytes);
  mountCarryForward({ post: (path, guard, handler) => { routes[path] = { guard, handler }; } }, {
    db: { transaction: fn => fn(store) }, actorOf: u => u.role, readObject,
    adminOnly: (req, res, next) => can(req.user.role, "admin") ? next() : res.sendStatus(403),
  });
  async function call(create = false, body = input, role = "admin", id = "prior") {
    const { guard, handler } = routes["/api/audits/:id/carry-forward" + (create ? "" : "/preview")];
    const req = { params: { id }, body, user: { role } };
    const res = { status(code) { this.code = code; return this; }, json(value) { this.body = value; },
      sendStatus(code) { this.code = code; } };
    await guard(req, res, () => handler(req, res));
    return res;
  }
  return { records, store, request, file, call, readObject };
}

it("suggests full calendar quarters, leap months and custom day ranges", () => {
  expect(nextPeriod("2027-10-01", "2027-12-31")).toEqual({ start: input.start, end: input.end });
  expect(nextPeriod("2028-01-01", "2028-01-31").end).toBe("2028-02-29");
  expect(nextPeriod("2028-01-04", "2028-01-10").end).toBe("2028-01-17");
  expect(nextPeriod("", "")).toEqual({ start: "", end: "" });
});

it("previews without writes, resets decisions, preserves ownership and prevents a second creation", async () => {
  const { records, store, call } = fixture();
  const before = structuredClone(records);
  const { body } = await call();
  expect(body).toMatchObject({ controls: ["Access", "Assets"], lead: "Alex", skipped: 1 });
  expect(body.requests).toHaveLength(2);
  expect(body.requests[0]).toMatchObject({ owner: "Lee", due: "2028-01-12", evidence: "Inventory" });
  expect(body.requests[1].owner).toBe("Sam");
  expect(store.put).not.toHaveBeenCalled();
  const payload = { ...input, token: body.token, closedAt: "injected", requests: [] };
  const result = await call(true, payload);
  expect(result.code).toBe(201);
  const target = records.audits[1];
  expect(target).toMatchObject({ prior_audit_id: "prior", Scope: "Operations",
    engagement: { controls: ["two"], milestones: {}, lead: "Alex" } });
  for (const key of ["closedAt", "closure", "draw"]) expect(target).not.toHaveProperty(key);
  const copied = records.auditor.filter(r => r.Audit === result.body.id);
  expect(copied).toHaveLength(2);
  expect(copied[0]).toMatchObject({ Status: "Open", Response: "", assignee: "Lee", Control: "two",
    objectId: "obj", evidenceDigest: digest, priorRequestId: "r" });
  for (const key of ["acceptedBy", "acceptedDigest", "sample", "comments"]) expect(copied[0]).not.toHaveProperty(key);
  expect(records.audits[0]).toEqual(before.audits[0]);
  expect(records.auditor.slice(0,4)).toEqual(before.auditor);
  expect(records["evidence-vault"]).toEqual(before["evidence-vault"]);
  expect(await call(true, payload)).toMatchObject({ code: 409, body: { existing: target.id } });
  expect(records.events).toHaveLength(1);
  expect(records.audits).toHaveLength(2);
  expect(store.lockRecord.mock.calls[0]).toEqual(["audits", "prior"]);
});

it.each([{ archivedAt: "2027-12-31" }, { supersededBy: "new" }, { object: "changed" },
  { internalOnly: true }, { "Cadence days": "1" }, { digest: "changed" }, { practice: true }])
("flags an unusable reference and never transfers its object %j", async change => {
  const { call, file, records } = fixture();
  Object.assign(file, change);
  const { body } = await call();
  expect(body.requests[0].warning).toBeTruthy();
  await call(true, { ...input, token: body.token });
  expect(records.audits[1].carryForward.warnings).toHaveLength(1);
  expect(records.auditor[4]).not.toHaveProperty("objectId");
  expect(records.auditor[4]).not.toHaveProperty("evidenceId");
});

it("honors the current vault review and excludes receipts and returned requests", async () => {
  const { call, records, file, request, readObject } = fixture();
  file.updated = "2027-12-30T00:00:00.000Z";
  records["evidence-reviews"].push({ id: file.id, atVersion: file.updated, revision: "", digest, decision: "Needs changes" });
  expect((await call()).body.requests[0].warning).toMatch(/revision/);
  records["evidence-reviews"] = [];
  request.Status = "Returned";
  expect((await call()).body.requests[0].warning).toMatch(/revision/);
  request.form = "receipt";
  expect((await call()).body.requests[0].warning).toMatch(/receipt/);
  expect(readObject).not.toHaveBeenCalled();
});

it("rechecks the preview against sealed bytes, assignments and submitted dates", async () => {
  const { call, request, readObject, store } = fixture();
  const payload = { ...input, token: (await call()).body.token };
  expect((await call(true, input)).code).toBe(409);
  expect((await call(true, { ...payload, end: "2028-04-01" })).code).toBe(409);
  readObject.mockResolvedValueOnce(Buffer.from("different"));
  expect((await call(true, payload)).code).toBe(409);
  request.assignee = "Changed";
  expect((await call(true, payload)).code).toBe(409);
  expect(store.put).not.toHaveBeenCalled();
});

it("rejects invalid dates, overlaps, inaccessible audits and non-admins", async () => {
  const { call, store } = fixture();
  for (const create of [true, false])
    for (const role of ["editor", "viewer", "auditor", "guest"])
      expect((await call(create, input, role)).code).toBe(403);
  expect(store.lockRecord).not.toHaveBeenCalled();
  expect((await call(false, input, "admin", "absent")).code).toBe(404);
  for (const start of ["2028-02-30", "2027-12-31", "2028-04-01", ""])
    expect((await call(false, { ...input, start })).code).toBe(400);
  expect(store.put).not.toHaveBeenCalled();
});
