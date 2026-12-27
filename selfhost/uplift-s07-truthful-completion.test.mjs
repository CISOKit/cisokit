import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { confirmedReviews, publication, publicStatus } from "./trust-access.mjs";
import { accessRows, mountReviews } from "./reviews.mjs";
import { trustAudience } from "../src/selfhost/pages/TrustManage";
import { TrustPublic } from "../src/selfhost/pages/TrustPublic";

const now = Date.parse("2026-10-01T12:00:00Z");
const catalog = [{ id: "instance-sealed" }, { id: "inventory" }];
const pass = { result: "Passed", detail: "internal detail" };
const checks = { "instance-sealed": pass, inventory: pass };
const report = (snapshot, reachable) => publicStatus(
  { now, counts: {}, areas: [], status: "Unknown" }, snapshot, [], catalog, reachable);
const render = props => renderToStaticMarkup(createElement(TrustPublic, props));

describe("public projection", () => {
  it("counts distinct linked controls only for complete public statements", async () => {
    const row = { Audience: "Public", title: "Overview", Statement: "We review access.", Control: "a", Owner: "internal" };
    const data = {
      trust: [row, { ...row, title: "Scope" }, { ...row, Statement: " ", Control: "b" },
        { ...row, title: "", Control: "b" }, { ...row, Audience: "NDA approved", Statement: "internal", Control: "b" }],
      controls: [{ id: "a" }, { id: "b" }], "control-tests": [],
    };
    const db = { list: async kind => data[kind] };
    expect(data.trust.map(trustAudience)).toEqual(["Public", "Public", "Incomplete", "Incomplete", "NDA approved"]);
    const projection = await publication(db, true);
    expect(projection.status).toBe("Unknown");
    expect(projection.counts).toEqual({ Passing: 0, "Needs attention": 0, "Not yet tested": 1 });
    expect(projection.statements).toHaveLength(2);
    expect(await publication(db)).toEqual(projection.statements);
    const response = publicStatus(projection, null, [{ title: "internal" }], catalog, true, true);
    expect(JSON.stringify(response)).not.toContain("internal");
    expect(response.statements).toEqual(projection.statements);
    data.trust = [];
    expect(await publication(db)).toEqual([]);
    await expect(publication({ list: async () => { throw Error(); } })).rejects.toThrow();
  });

  it.each([null, "invalid", new Date(now + 1), new Date(now - 300000)])("withholds stale or invalid results for %s", updated => {
    const response = report({ updated, checks }, false);
    expect(response.components.every(c => c.status === "Unknown")).toBe(true);
    expect(JSON.stringify(response)).not.toContain("internal detail");
  });

  it("reports only observed reachability and complete fresh check results", () => {
    const updated = new Date(now - 299999);
    const response = report({ updated, checks }, true);
    expect(response.components.map(c => c.status)).toEqual(["Reachable", "Unknown", "Operational", "Operational"]);
    expect(response.statements).toBeUndefined();
    expect(JSON.stringify(response)).not.toContain("internal detail");
    expect(report({ updated, checks: { "instance-sealed": pass } }).components[3].status).toBe("Unknown");
    expect(report({ updated, checks: { inventory: { result: "Failed" } } }).components[3].status).toBe("Degraded");
    const html = render({ status: response, documents: [] });
    expect(html).toContain("3 of 4");
    expect(html).toContain("3/4");
    expect(html).toContain("Local API database probe");
    expect(html).toContain("Unknown");
    expect(html).toContain("No public statements");
    expect(html).not.toContain("services reporting normally");
  });

  it("does not represent missing sources as a verified empty publication", () => {
    const html = render({});
    expect(html).toContain("Status unavailable");
    expect(html).toContain("Loading published documents");
    expect(html).not.toContain("No public statements");
    expect(html).not.toContain("0 matching");
    const legacy = render({ status: { components: [{ name: "Application", status: "Operational" }] } });
    expect(legacy).not.toContain("Operational");
    expect(legacy).toContain("Unknown");
  });
});

describe("access review confirmation", () => {
  const user = { role: "admin" };
  const actor = "operator";
  const row = { id: "one", Account: "reader", System: "Portal", Decision: "Approved", revision: "initial" };
  async function submit({ action = "attest", entry = row, commit = rows => rows } = {}) {
    const handlers = new Map();
    let persisted = [entry];
    const db = {
      list: async () => persisted,
      async withCollectionLock(work) {
        let staged = persisted;
        const status = await work({
          list: async () => staged,
          async put(kind, data, id) {
            if (kind === "access") staged = [{ ...data, id }];
          },
        });
        if (status === 200) persisted = commit(staged);
        return status;
      },
    };
    mountReviews({ post: (path, handler) => handlers.set(path, handler) },
      { db: confirmedReviews(db), actorOf: () => actor });
    const revision = action === "attest" ? accessRows(persisted, user, actor)[0].review.revision : entry.revision;
    const res = { json: vi.fn(), sendStatus: vi.fn() };
    await handlers.get("/api/access/:id/" + action)({
      user, params: { id: entry.id }, body: { revision, statement: "Reviewed", note: "Checked" },
    }, res);
    return res;
  }

  it.each(["attest", "verify"])("only acknowledges a committed %s", async action => {
    const entry = action === "verify" ? { ...row, Decision: "Rejected" } : row;
    expect((await submit({ action, entry })).json).toHaveBeenCalledWith({ ok: true });
    const lost = await submit({ action, entry, commit: () => [entry] });
    expect(lost.json).not.toHaveBeenCalled();
    expect(lost.sendStatus).toHaveBeenCalledWith(409);
  });

  it("withholds success after a membership change or commit failure", async () => {
    const changed = await submit({ commit: rows => [...rows, { ...row, id: "two" }] });
    expect(changed.sendStatus).toHaveBeenCalledWith(409);
    await expect(submit({ commit: () => { throw Error("rollback"); } })).rejects.toThrow("rollback");
  });

  it("preserves authorization and pending decision checks", async () => {
    expect((await submit({ entry: { ...row, Account: actor } })).sendStatus).toHaveBeenCalledWith(403);
    expect((await submit({ entry: { ...row, Decision: "Pending" } })).sendStatus).toHaveBeenCalledWith(409);
  });
});
