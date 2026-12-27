import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import express from "express";
import { once } from "node:events";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { can } from "./policy.mjs";
import { fields, parseCsv, suggest, validMapping } from "./uplift/bulk-pbc/csv.mjs";
import { mountBulkPbc } from "./uplift/bulk-pbc/routes.mjs";
import { BulkPbc, errorReport } from "../src/selfhost/uplift/bulk-pbc/BulkPbc";
import { csvDocument } from "../src/lib/csv-cell";

const id = "00000000-0000-4000-8000-000000000020";
const csv = 'Description,Subject,Deadline,Assigned to,Control,Status\r\n"Send ""signed"",\r\nfinal list",Roster,2028-02-29,Sam,Identity,Accepted\r\nCheck logs,Review,,,,Returned';
const mapping = suggest(parseCsv(csv).headers);
let audit, saved, server, base, failWrite, locks;
const db = {
  async transaction(work) {
    const pending = [];
    const result = await work({
      async lockRecord(kind, key) {
        locks++;
        return kind === "audits" && key === id ? audit : null;
      },
      async list(kind) {
        if (kind === "controls") return [{ id: "c1", title: "Logs" }, { id: "c2", title: "Identity" }, { id: "c3", title: "Other" }];
        return saved.filter(r => r.kind === kind).map(r => r.data);
      },
      async put(kind, data) {
        if (failWrite && pending.length === 3) throw Error("Synthetic write failure");
        const key = String(pending.length + 1);
        pending.push({ kind, data, key });
        return key;
      },
    });
    saved.push(...pending);
    return result;
  },
};
beforeAll(async () => {
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.user = { role: req.get("role"), email: "lead@example.test" };
    next();
  });
  mountBulkPbc(app, { db, actorOf: user => user.email,
    adminOnly: (req, res, next) => can(req.user.role, "admin") ? next() : res.sendStatus(403) });
  app.use((err, req, res, next) => res.sendStatus(500));
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + server.address().port;
});
afterAll(() => new Promise(resolve => server.close(resolve)));
beforeEach(() => {
  audit = { id, title: "Winter review", "Auditor email": "reviewer@example.test", Control: "c1", engagement: { controls: ["c2"] } };
  saved = [];
  failWrite = false;
  locks = 0;
});
function post(op = "preview", body = {}, role = "admin", target = id) {
  return fetch(base + "/api/audits/" + target + "/pbc/" + op, {
    method: "POST", headers: { role, "Content-Type": "application/json" },
    body: JSON.stringify({ csv, mapping, ...body }),
  });
}
async function result(...args) {
  const response = await post(...args);
  expect(response.status).toBe(200);
  return response.json();
}

it("reads BOM, quoted commas, escaped quotes, multiline cells, blank lines and trailing cells", () => {
  const file = parseCsv("\uFEFF\r\n" + csv);
  expect(file.records.map(r => r.line)).toEqual([3, 5]);
  expect(file.records[0].cells[0]).toBe('Send "signed",\nfinal list');
  expect(mapping).toEqual([1, 0, 2, 3, 4, -1, -1]);
  expect(validMapping(mapping, 6)).toBe(true);
  expect(validMapping([1, 1, ...mapping.slice(2)], 6)).toBe(false);
  expect(suggest(parseCsv(csvDocument([fields, ["One", "Two"]])).headers)).toEqual([0,1,2,3,4,5,6]);
});
it("rejects malformed CSV, binary input, oversized files and excessive rows", () => {
  for (const input of ['a,b\n"open,b', 'a,b\n"a"x,b', 'a,b\na"b,c', "a,b\nx,\0", "a,b", "a,\nx,y",
    "a,b\n" + "x,y\n".repeat(501), "a,b\n" + "é".repeat(524288)]) expect(() => parseCsv(input)).toThrow();
});
it("renders the entry point and neutralizes spreadsheet formulas in downloadable errors", () => {
  const html = renderToStaticMarkup(createElement(BulkPbc, { audit, refresh: async () => {} }));
  expect(html).toContain("Download CSV template");
  expect(html).toContain("Winter review");
  const report = errorReport([{ line: 4, data: { title: "=1+1" }, errors: ["Bad date"] }]);
  expect(parseCsv(report).records[0].cells).toEqual(["4", "'=1+1", "Bad date"]);
});
it("denies non-admin reads and writes before accessing records", async () => {
  for (const role of ["editor", "auditor", "guest", "viewer"]) {
    for (const op of ["preview", "commit"]) expect((await post(op, {}, role)).status).toBe(403);
  }
  expect(locks).toBe(0);
  expect((await post("preview", {}, "admin", id.slice(0, -1) + "1")).status).toBe(404);
  expect((await post("commit", { mapping: [0, 0] })).status).toBe(400);
});
it("previews without writes, resolves scoped controls, logs every creation and blocks replay", async () => {
  saved.push({ kind: "auditor", data: { Audit: "other", title: "Roster" } });
  const { revision, rows } = await result();
  expect(saved).toHaveLength(1);
  expect(rows[1].data.Control).toBe("c1");
  expect(rows[1].data["Due date"]).toMatch(/^\d{4}-\d\d-\d\d$/);
  const commit = await result("commit", { revision, Status: "Accepted", Audit: "other" });
  expect(commit.created).toBe(2);
  expect(saved[1].data).toMatchObject({ Audit: id, title: "Roster", Control: "c2", Status: "Open",
    Response: "", assignee: "Sam", "Auditor email": audit["Auditor email"], "Due date": "2028-02-29" });
  expect(saved[2].data).toMatchObject({ batch: commit.batch, record: saved[1].key, actor: "lead@example.test", line: 2 });
  expect(saved[4].data.line).toBe(4);
  expect((await result("commit", { revision })).rows[0].errors.join()).toMatch(/already exists/);
  expect(saved).toHaveLength(5);
});
it("reports date, scope, length, missing values, ragged rows and normalized duplicates without partial saves", async () => {
  const bad = csv + "\n,  rOsTeR ,2027-02-29,,Other\n" + "x".repeat(4001) + ",,,,,";
  const preview = await result("preview", { csv: bad });
  expect(preview.revision).toBeNull();
  const errors = preview.rows[2].errors.join();
  for (const pattern of [/Duplicate/, /date/, /control/, /columns/, /evidence/]) expect(errors).toMatch(pattern);
  expect(preview.rows[3].errors.join()).toMatch(/4000.*title/);
  expect((await result("commit", { csv: bad, revision: null })).problem).toBeTruthy();
  expect(saved).toEqual([]);
});
it("requires fresh review after edits, reassignment and closure", async () => {
  const { revision } = await result();
  expect((await result("commit", { revision, csv: csv.replace("Roster", "Staff") })).problem).toBeTruthy();
  audit["Auditor email"] = "new@example.test";
  expect((await result("commit", { revision })).problem).toBeTruthy();
  audit["Auditor email"] = "";
  expect((await result()).problem).toMatch(/email/);
  audit.closedAt = "2026-01-01";
  expect((await result("commit", { revision })).problem).toMatch(/closed/);
  expect(saved).toEqual([]);
});
it("propagates a late event failure so the transaction rolls back all rows", async () => {
  const { revision } = await result();
  failWrite = true;
  expect((await post("commit", { revision })).status).toBe(500);
  expect(saved).toEqual([]);
});
