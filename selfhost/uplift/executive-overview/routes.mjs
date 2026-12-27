/**
 * GET /api/executive-overview for staff (admin, editor, viewer).
 *
 * The server reads the tenant store, computes every measure with the shared builder,
 * records today's observation for the trend and returns the result. Auditors and
 * guests receive 403 before any record is read. The handler never accepts values from
 * the browser, so a client cannot write or alter an observation.
 */
import { buildExecutiveOverview, observation, trend } from "./metrics.mjs";
import { HISTORY_KIND, readHistory, recordObservation } from "./history.mjs";
import { coverage, fileDeadlines } from "../../coverage.mjs";
import { frameworkState } from "../../framework-packs.mjs";
import { acceptanceStatus } from "../../risk-register.mjs";
import { checks as collectorChecks } from "../../collectors.mjs";
import { requirements, singleton } from "../../model.mjs";
import { can } from "../../policy.mjs";

/** Reads every input from the store. Exported for tests. */
export async function overviewFor(db, now = Date.now()) {
  const kinds = ["controls", "control-tests", "risks", "actions", "evidence-vault", "evidence-mapping", "audits", "auditor", "snapshot", "exceptions", "control-crosswalk", HISTORY_KIND];
  const lists = Object.fromEntries(await Promise.all(kinds.map(async (k) => [k, await db.list(k)])));
  const today = new Date(now).toISOString().slice(0, 10);
  const state = await frameworkState(db, now);
  const formal = (state.loadedFrameworks ?? []).filter((f) => f.category !== "Starter");
  const baseline = formal.length ? null : coverage({
    requirements, controls: lists.controls, crosswalk: lists["control-crosswalk"], evidence: lists["evidence-vault"],
    mapping: lists["evidence-mapping"], exceptions: lists.exceptions, now,
  });
  const files = fileDeadlines(lists["evidence-vault"].filter((f) => !f.supersededBy && !f.archivedAt), lists.controls, lists["evidence-mapping"], now)
    .map(({ object, ...file }) => ({ ...file, object: !!object }));
  const history = readHistory(lists[HISTORY_KIND]);
  const overview = buildExecutiveOverview({
    now,
    controls: lists.controls,
    tests: lists["control-tests"],
    risks: lists.risks.map((r) => ({ ...r, acceptance: acceptanceStatus(r, today) })),
    actions: lists.actions,
    evidence: files,
    mapping: lists["evidence-mapping"],
    frameworks: formal,
    baseline,
    audits: lists.audits,
    requests: lists.auditor,
    snapshot: lists.snapshot.find((s) => s.id === singleton),
    catalog: collectorChecks.map(({ id, label, collector }) => ({ id, label, collector })),
    history,
  });
  return { overview, history, today };
}

export function mountExecutiveOverview(app, { db, now = () => Date.now() }) {
  const staffOnly = (req, res, next) => (can(req.user?.role, "staff") ? next() : res.sendStatus(403));
  app.get("/api/executive-overview", staffOnly, async (req, res) => {
    const at = now();
    const { overview, history, today } = await overviewFor(db, at);
    let recorded = true;
    try {
      const entry = await recordObservation(db, today, observation(overview), at);
      const merged = [...history.filter((h) => h.date !== today), { date: today, values: entry.values, recordedAt: entry.recordedAt }];
      overview.trend = trend(merged, today);
    } catch {
      // The dashboard still renders. The trend says today's reading was not saved.
      recorded = false;
    }
    overview.trend.recorded = recorded;
    res.set("Cache-Control", "no-store");
    res.json(overview);
  });
}
