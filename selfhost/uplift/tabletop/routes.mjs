/**
 * Tabletop exercise routes: scenario library, run lifecycle, decisions, facilitator
 * controls, after-action report and assigned follow up.
 *
 * Staff can browse runs and read reports. Starting a run and assigning follow up
 * need write access to Remediation. Moving a run on is limited to the person who
 * started it or an administrator (see canAct). Every mutation locks the run inside
 * one transaction, checks the step the browser saw and writes an event.
 */
import { can } from "../../policy.mjs";
import {
  RESPONSE_KIND, RUN_KIND, UUID, abandon, assignmentRequest, canAct, catalog, extend, findings, listRow, pause,
  reportMarkdown, respond, responsesFor, resume, signOff, startRequest, tracking, view,
} from "./engine.mjs";

const today = now => new Date(now).toISOString().slice(0, 10);
const send = (res, outcome) => outcome.error
  ? res.status(outcome.error.status).json({ code: outcome.error.code, message: outcome.error.message })
  : res.json(outcome.value);
const fail = (status, code, message) => ({ error: { status, code, message } });

export const ACTIONS = ["respond", "pause", "resume", "extend", "abandon", "signoff"];
const EVENT_TITLES = { respond: "Tabletop decision", pause: "Tabletop paused", resume: "Tabletop resumed",
  extend: "Tabletop time extended", abandon: "Tabletop abandoned", signoff: "Tabletop signed off" };

export function mountTabletop(app, { db, actorOf }) {
  const staffOnly = (req, res, next) => (can(req.user.role, "staff") ? next() : res.sendStatus(403));
  const writer = (req, res, next) => (can(req.user.role, "write", "actions") ? next() : res.sendStatus(403));
  const validId = (req, res, next) => (UUID.test(req.params.id) ? next() : res.sendStatus(404));

  const load = async (store, id) => {
    const run = (await store.list(RUN_KIND)).find(r => r.id === id) ?? null;
    if (!run) return null;
    return { run, responses: responsesFor(await store.list(RESPONSE_KIND, id), id) };
  };
  const runActions = async (store, id) => (await store.list("actions")).filter(a => a.tabletop === id);
  const detail = async (store, run, responses, req, now) => {
    const actor = actorOf(req.user);
    const v = view(run, responses, { now, actingUser: canAct(run, req.user, actor) });
    const complete = run.status === "Completed";
    const track = tracking(can(req.user.role, "read", "actions") ? await runActions(store, run.id) : [], today(now));
    return { run: v, findings: complete ? findings(run, responses) : [], tracking: track,
      canAct: canAct(run, req.user, actor), canAssign: complete && can(req.user.role, "write", "actions") };
  };

  app.get("/api/tabletop/scenarios", staffOnly, (req, res) => {
    res.json({ scenarios: catalog(), canStart: can(req.user.role, "write", "actions") });
  });

  app.get("/api/tabletop/runs", staffOnly, async (req, res) => {
    const now = Date.now();
    const [runs, responses, actions] = await Promise.all([db.list(RUN_KIND), db.list(RESPONSE_KIND), db.list("actions")]);
    const items = runs.map(run => {
      const own = actions.filter(a => a.tabletop === run.id);
      return { ...listRow(run, responsesFor(responses, run.id), now), followUp: tracking(own, today(now)) };
    }).map(({ followUp, ...row }) => ({ ...row, openActions: followUp.open, overdueActions: followUp.overdue }))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    res.json({ runs: items, canStart: can(req.user.role, "write", "actions") });
  });

  app.post("/api/tabletop/runs", writer, async (req, res) => {
    const actor = actorOf(req.user), now = Date.now();
    const built = startRequest(req.body, actor, now);
    if (built.error) return send(res, built);
    const outcome = await db.transaction(async store => {
      const id = await store.put(RUN_KIND, built.value);
      await store.put("events", { title: "Tabletop started", kind: RUN_KIND, action: "create", record: id, actor,
        scenario: built.value.scenarioKey, version: built.value.scenarioVersion, mode: built.value.mode });
      return { value: await detail(store, { ...built.value, id }, [], req, now) };
    });
    send(res, outcome);
  });

  app.get("/api/tabletop/runs/:id", staffOnly, validId, async (req, res) => {
    const loaded = await load(db, req.params.id);
    if (!loaded) return res.sendStatus(404);
    res.json(await detail(db, loaded.run, loaded.responses, req, Date.now()));
  });

  app.post("/api/tabletop/runs/:id/:action", staffOnly, validId, async (req, res, next) => {
    const { action } = req.params;
    if (action === "actions") return next();
    if (!ACTIONS.includes(action)) return res.sendStatus(404);
    const actor = actorOf(req.user), body = req.body ?? {};
    const outcome = await db.transaction(async store => {
      const run = await store.lockRecord(RUN_KIND, req.params.id);
      if (!run) return fail(404, "not-found", "This exercise no longer exists.");
      if (!canAct(run, req.user, actor))
        return fail(403, "not-facilitator", "Only the person who started this exercise or an administrator can move it on.");
      const now = Date.now();
      const { id, updated, ...data } = run;
      let next, response = null;
      if (action === "respond") {
        const result = respond(data, id, body, actor, now);
        if (result.error) return result;
        ({ run: next, response } = result.value);
      } else {
        const result = action === "pause" ? pause(data, body, now) : action === "resume" ? resume(data, body, now)
          : action === "extend" ? extend(data, body) : action === "abandon" ? abandon(data, body, actor, now)
            : signOff(data, body, actor, now);
        if (result.error) return result;
        next = result.value;
      }
      await store.put(RUN_KIND, next, id);
      if (response) await store.put(RESPONSE_KIND, response, undefined, id);
      await store.put("events", { title: EVENT_TITLES[action], kind: RUN_KIND, action, record: id, actor,
        step: run.step, ...(response ? { quality: response.quality } : {}),
        ...(action === "extend" ? { seconds: body.seconds } : {}) });
      const responses = responsesFor(await store.list(RESPONSE_KIND, id), id);
      return { value: await detail(store, { ...next, id }, responses, req, now) };
    });
    send(res, outcome);
  });

  // Turns a finding (or a custom item) into an ordinary Remediation action linked to the run.
  app.post("/api/tabletop/runs/:id/actions", writer, validId, async (req, res) => {
    const actor = actorOf(req.user);
    const outcome = await db.transaction(async store => {
      const run = await store.lockRecord(RUN_KIND, req.params.id);
      if (!run) return fail(404, "not-found", "This exercise no longer exists.");
      const responses = responsesFor(await store.list(RESPONSE_KIND, run.id), run.id);
      const existing = await runActions(store, run.id);
      const built = assignmentRequest(req.body, run, responses, existing);
      if (built.error) return built;
      const action = { ...built.value, tabletop: run.id, tabletopTitle: run.title, createdBy: actor };
      const record = await store.put("actions", action);
      await store.put("events", { title: "create actions", kind: "actions", action: "create", record, tabletop: run.id, actor });
      await store.put("events", { title: "Tabletop follow up assigned", kind: RUN_KIND, action: "assign", record: run.id, actor,
        detail: action.title, finding: action.tabletopFinding });
      return { value: { id: record, ...(await detail(store, run, responses, req, Date.now())) } };
    });
    send(res, outcome);
  });

  app.get("/api/tabletop/runs/:id/report.md", staffOnly, validId, async (req, res) => {
    const loaded = await load(db, req.params.id);
    if (!loaded) return res.sendStatus(404);
    const { run, responses } = loaded;
    if (!["Completed", "Abandoned"].includes(run.status)) return res.status(409).json({ code: "not-closed", message: "The report is ready once the exercise ends." });
    const now = Date.now();
    const d = await detail(db, run, responses, req, now);
    const name = "after-action-" + run.id.slice(0, 8) + ".md";
    res.set("Content-Disposition", 'attachment; filename="' + name + '"');
    res.type("text/markdown").send(reportMarkdown(d.run, d.findings, d.tracking));
  });
}
