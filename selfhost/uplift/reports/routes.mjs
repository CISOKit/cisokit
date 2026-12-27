/**
 * Board snapshot and report routes.
 *
 *   GET  /api/board-snapshots                         staff: paginated index (summary rows only)
 *   GET  /api/board-snapshots/draft?period=KEY        staff: live preview and decision candidates, nothing saved
 *   POST /api/board-snapshots                         admin: seal one period, once
 *   GET  /api/board-snapshots/:id                     staff: sealed content, integrity, movement, outcomes
 *   GET  /api/board-snapshots/:id/export?format=...   staff: report, slides, markdown or json
 *   POST /api/board-snapshots/:id/decisions/:decision/outcome   admin: append a board outcome
 *
 * Auditors and guests receive 403 before any record is read. The server computes
 * every value from the tenant store; the browser only chooses the period, which
 * candidates to include, a recommendation among the listed options, a summary and
 * up to four custom decisions. A snapshot is never overwritten: sealing an already
 * sealed period returns 409.
 *
 * Reads stay bounded. Listing reads only the small index rows. Opening a snapshot
 * reads its own content and the previous snapshot's content by blind index lookup,
 * never the whole collection of sealed payloads.
 */
import { overviewFor } from "../executive-overview/routes.mjs";
import { can } from "../../policy.mjs";
import { parsePeriod, sealWindow, sealablePeriods } from "./periods.mjs";
import {
  INDEX_KIND, OUTCOME_KIND, SNAPSHOT_KIND, buildContent, decisionCandidates, digestOf, indexRow, latestOutcomes,
  movement, outcomeRequest, page, previousOf, sealRequest, snapshotId, verify,
} from "./snapshots.mjs";
import { reportHtml, reportMarkdown, slidesHtml } from "./render.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const MESSAGES = {
  "invalid-period": "Choose a month such as 2026-06 or a quarter such as 2026-Q2.",
  "period-not-started": "This period has not started yet.",
  "period-closed": "This period ended too long ago to seal from today's records.",
};

/** Reads the live inputs for a draft or a seal. Exported for tests. */
export async function liveInputs(db, at) {
  const [{ overview, today }, risks, actions, company] = await Promise.all([
    overviewFor(db, at), db.list("risks"), db.list("actions"), db.list("company"),
  ]);
  return { overview, today, risks, actions, company: company[0]?.title || "" };
}

/** Reads one sealed snapshot by identifier through its blind index lookup. */
async function readSnapshot(db, id) {
  const [payload] = (await db.list(SNAPSHOT_KIND, id)).filter((r) => r.id === id);
  return payload ?? null;
}

export function mountBoardReports(app, { db, actorOf = (u) => u?.email || "Operator", now = () => Date.now() }) {
  const staffOnly = (req, res, next) => (can(req.user?.role, "staff") ? next() : res.sendStatus(403));
  const adminOnly = (req, res, next) => (can(req.user?.role, "admin") ? next() : res.sendStatus(403));
  const problem = (res, status, error) => res.status(status).json(error);

  app.get("/api/board-snapshots", staffOnly, async (req, res) => {
    const result = page(await db.list(INDEX_KIND), { limit: req.query.limit, cursor: req.query.cursor, type: req.query.type });
    if (result.error) return problem(res, 400, result.error);
    const today = new Date(now()).toISOString().slice(0, 10);
    const sealed = new Set(result.value.items.map((r) => r.period.key));
    res.set("Cache-Control", "no-store");
    res.json({ ...result.value, today, canSeal: can(req.user.role, "admin"),
      periods: sealablePeriods(today).map((p) => ({ ...p, id: snapshotId(p.key), sealed: sealed.has(p.key) || undefined })) });
  });

  app.get("/api/board-snapshots/draft", staffOnly, async (req, res) => {
    const at = now();
    const period = parsePeriod(req.query.period);
    const today = new Date(at).toISOString().slice(0, 10);
    const closed = sealWindow(period, today);
    if (closed) return problem(res, 400, { code: closed, message: MESSAGES[closed] });
    const [inputs, index] = await Promise.all([liveInputs(db, at), db.list(INDEX_KIND)]);
    const candidates = decisionCandidates(inputs);
    const content = buildContent({ ...inputs, period, capturedAt: new Date(at).toISOString(), capturedBy: actorOf(req.user), decisions: candidates });
    const prior = previousOf(index, period.key);
    const previous = prior ? await readSnapshot(db, prior.id) : null;
    const id = snapshotId(period.key);
    res.set("Cache-Control", "no-store");
    res.json({ id, sealed: index.some((r) => r.id === id), content, candidates, movement: movement(content, previous?.content) });
  });

  app.post("/api/board-snapshots", adminOnly, async (req, res) => {
    const at = now();
    const period = parsePeriod(req.body?.period);
    const today = new Date(at).toISOString().slice(0, 10);
    const closed = sealWindow(period, today);
    if (closed) return problem(res, 400, { code: closed, message: MESSAGES[closed] });
    const inputs = await liveInputs(db, at);
    const request = sealRequest(req.body, decisionCandidates(inputs));
    if (request.error) return problem(res, 400, request.error);
    const id = snapshotId(period.key);
    const actor = actorOf(req.user);
    const content = buildContent({ ...inputs, period, capturedAt: new Date(at).toISOString(), capturedBy: actor, ...request.value });
    const digest = digestOf(content);
    // The collection lock serializes two administrators sealing the same period at once.
    const locked = typeof db.withCollectionLock === "function" ? (w) => db.withCollectionLock(w) : (w) => db.transaction(w);
    const saved = await locked(async (store) => {
      if (await store.lockRecord(INDEX_KIND, id)) return false;
      await store.put(SNAPSHOT_KIND, { title: "Board snapshot " + period.label, content, digest }, id, id);
      await store.put(INDEX_KIND, indexRow(id, content, digest), id);
      await store.put("events", { title: "Board snapshot sealed", kind: SNAPSHOT_KIND, action: "seal", record: id, period: period.key, digest, actor });
      return true;
    });
    if (!saved) return problem(res, 409, { code: "period-sealed", message: "This period is already sealed. Sealed snapshots cannot be changed.",
      fix: { href: "/board-reports#" + id, label: "Open the sealed snapshot" } });
    res.status(201).json({ id, digest, period });
  });

  /** Sealed snapshot with integrity, movement and outcomes. Null when absent. */
  async function opened(id) {
    if (!UUID.test(id)) return null;
    const index = await db.list(INDEX_KIND);
    const summaryRow = index.find((r) => r.id === id);
    const payload = await readSnapshot(db, id);
    if (!summaryRow && !payload) return null;
    const state = verify(summaryRow, payload);
    if (state === "missing") return { state, summary: summaryRow };
    const content = payload.content;
    const prior = previousOf(index, content.period.key);
    const previous = prior ? await readSnapshot(db, prior.id) : null;
    const outcomes = latestOutcomes(await db.list(OUTCOME_KIND, id), id);
    const summary = { id, period: content.period, capturedAt: content.capturedAt, capturedBy: content.capturedBy, digest: payload.digest };
    return { state, summary, content, move: movement(content, previous && verify(prior && index.find((r) => r.id === prior.id), previous) === "verified" ? previous.content : null),
      outcomes, previousId: prior?.id ?? null };
  }

  app.get("/api/board-snapshots/:id", staffOnly, async (req, res) => {
    const found = await opened(req.params.id);
    if (!found) return res.sendStatus(404);
    res.set("Cache-Control", "no-store");
    if (found.state === "missing") return problem(res, 409, { code: "snapshot-damaged", message: "The sealed content for this snapshot is missing." });
    res.json({ integrity: found.state, summary: found.summary, content: found.content, movement: found.move, outcomes: found.outcomes,
      previousId: found.previousId, canRecord: can(req.user.role, "admin") });
  });

  app.get("/api/board-snapshots/:id/export", staffOnly, async (req, res) => {
    const format = req.query.format ?? "report";
    if (!["report", "slides", "markdown", "json"].includes(format)) return problem(res, 400, { code: "invalid-format", message: "Choose report, slides, markdown or json." });
    const found = await opened(req.params.id);
    if (!found) return res.sendStatus(404);
    if (found.state === "missing") return problem(res, 409, { code: "snapshot-damaged", message: "The sealed content for this snapshot is missing." });
    const name = "board-report-" + found.content.period.key.toLowerCase();
    res.set("Cache-Control", "no-store").set("X-Content-Type-Options", "nosniff");
    if (found.state !== "verified") res.set("X-Snapshot-Integrity", "mismatch");
    const input = { ...found, move: found.move };
    if (format === "json") return res.set("Content-Disposition", `attachment; filename="${name}.json"`)
      .json({ integrity: found.state, digest: found.summary.digest, content: found.content, outcomes: found.outcomes });
    if (format === "markdown") return res.set("Content-Disposition", `attachment; filename="${name}.md"`)
      .type("text/markdown; charset=utf-8").send(reportMarkdown(input));
    if (req.query.download === "1") res.set("Content-Disposition", `attachment; filename="${name}${format === "slides" ? "-slides" : ""}.html"`);
    res.set("Content-Security-Policy", CSP).type("html").send(format === "slides" ? slidesHtml(input) : reportHtml(input));
  });

  app.post("/api/board-snapshots/:id/decisions/:decision/outcome", adminOnly, async (req, res) => {
    const found = await opened(req.params.id);
    if (!found) return res.sendStatus(404);
    if (found.state !== "verified") return problem(res, 409, { code: "snapshot-damaged", message: "Outcomes can be recorded only on a verified snapshot." });
    const result = outcomeRequest(req.body, found.content, req.params.decision);
    if (result.error) return problem(res, 400, result.error);
    const actor = actorOf(req.user), at = new Date(now()).toISOString();
    await db.transaction(async (store) => {
      await store.put(OUTCOME_KIND, { title: "Board decision outcome", snapshot: req.params.id, decision: req.params.decision, ...result.value, actor, at }, undefined, req.params.id);
      await store.put("events", { title: "Board decision recorded", kind: OUTCOME_KIND, action: "record", record: req.params.id, decision: req.params.decision, outcome: result.value.outcome, actor });
    });
    res.status(201).json({ outcome: result.value.outcome, at });
  });
}
