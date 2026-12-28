import { createHash, randomUUID } from "node:crypto";
import { grantControl } from "../../policy-exceptions.mjs";
import { checks } from "../../collectors.mjs";
import { cadenceDays, latestTests, testHealth } from "../../coverage.mjs";
import { validDate } from "../../audit-period.mjs";
import { redact } from "../../crypto.mjs";

const catalog = new Map(checks.filter(c => c.collector !== "instance").map(c => [c.id, c]));
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const artifact = observation => Buffer.from(JSON.stringify(observation, null, 2) + "\n");

// Project only server-generated aggregate results. Manual runs, practice data and
// platform diagnostics cannot be promoted through this route.
function observationFor(test, now) {
  const check = catalog.get(test.check);
  if (!check || test.source !== "automated" || test.collector !== check.collector || test.practice ||
      typeof test.title !== "string" || !test.title.trim() || redact(test.title) !== test.title ||
      !uuid.test(test.id) || !uuid.test(test.control) || typeof test.detail !== "string" ||
      !test.detail.trim() || test.detail.length > 200 || redact(test.detail) !== test.detail ||
      !["Passed","Failed","Error","Not run","Skipped"].includes(test.result) ||
      !Number.isFinite(Date.parse(test.at)) || Date.parse(test.at) > now ||
      new Date(test.at).toISOString() !== test.at) return null;
  return { collector:check.collector, check:check.id, label:test.title, control:test.control,
    testId:test.id, at:test.at, result:test.result, detail:test.detail };
}

async function queue(store, now) {
  const [controls, tests] = await Promise.all([store.list("controls"), store.list("control-tests")]);
  const bound = new Map(controls.filter(c => catalog.has(c.check) && !c.practice).map(c => [c.id,c]));
  const latest = latestTests(tests);
  const current = new Map(), history = [];
  for (const test of tests) {
    const control = bound.get(test.control);
    if (!test.reconciliation && control?.check !== test.check) continue;
    const observation = observationFor(test, now);
    if (!observation) continue;
    const row = { ...observation, title:control?.title || test.title, digest:sha(artifact(observation)) };
    if (test.reconciliation) history.push({...row, review:{...test.reconciliation}});
    if (control?.check !== test.check) continue;
    const prior = current.get(control.id);
    if (prior && (prior.at > row.at || (prior.at === row.at && prior.result !== "Passed"))) continue;
    const health = testHealth(control, latest.get(control.id), now);
    const canAccept = row.result === "Passed" && health.passed && health.time === Date.parse(row.at) &&
      control["Test result"] === "Passed" && control["Last tested"] === row.at;
    current.set(control.id, {...row, canAccept, decided:!!test.reconciliation, linked:!!test.evidenceId});
  }
  const pending = [...current.values()].filter(row => !row.decided && !row.linked)
    .sort((a,b) => Number(a.canAccept) - Number(b.canAccept) || b.at.localeCompare(a.at));
  history.sort((a,b) => b.review.at.localeCompare(a.review.at));
  return {pending, history, bound:bound.size, collected:current.size};
}

async function saveEvidence(store, control, observation, review, seal, read) {
  const bytes = artifact(observation);
  const file = {
    title:observation.label + " · " + observation.at.slice(0,10), Owner:control.Owner || "",
    Description:observation.detail + " · Automated test " + observation.testId,
    Control:control.id, Tags:"connector, " + observation.collector, "Cadence days":String(cadenceDays(control,30)),
    source:"connector", provenance:observation, filename:observation.check + ".json",
    revision:randomUUID(), uploadedBy:"Local collector (" + observation.collector + ")",
  };
  await seal(file, bytes);
  const stored = await read(file.object);
  if (!stored || sha(stored) !== review.digest || file.digest !== review.digest)
    throw Error("Collector evidence verification failed");
  // Approval must never extend the observation's freshness.
  file.uploadedAt = observation.at;
  const id = await store.put("evidence-vault", file);
  const saved = await store.lockRecord("evidence-vault", id, true);
  const decision = {decision:"Adequate", reviewId:randomUUID(), reviewer:review.actor, reviewedAt:review.at,
    note:review.note, revision:file.revision, atVersion:new Date(saved.updated).toISOString(), digest:file.digest};
  await store.put("evidence-reviews", decision, id);
  await store.put("events", {title:"Evidence review", kind:"evidence-vault", record:id,
    action:"review", actor:review.actor, ...decision});
  return id;
}

export function mountConnectorReviews(app, {db, adminOnly, actorOf, seal, read}) {
  app.get("/api/connectors/reviews", adminOnly, async (_req,res) => {
    const now = Date.now();
    const result = await queue(db, now);
    const exceptions = await db.list("exceptions");
    const today = new Date(now).toISOString().slice(0,10);
    for (const row of result.pending) {
      const active = exceptions.find(e => e.Control === row.control &&
        ["Requested","Approved"].includes(e.State) && (e.expires_at ? Date.parse(e.expires_at)>now : e.Expires >= today));
      if (active) row.exception = {state:active.State, expires:active.Expires};
    }
    const requests = new Map(exceptions.map(e => [e.id,e]));
    for (const {review} of result.history) {
      const request = requests.get(review.exceptionId);
      if (!request) continue;
      review.note = request.Reason;
      review.expires = request.expires_at || request.Expires;
      review.state = request.State === "Revoked" ? "Revoked" :
        (request.expires_at ? Date.parse(request.expires_at)<=now : request.Expires < today) ? "Expired" : request.State;
      review.resolvedBy = request.resolvedBy;
      review.resolution = request.resolution;
    }
    res.json(result);
  });
  app.post("/api/connectors/exceptions/:id", adminOnly, async (req,res) => {
    const {id} = req.params;
    const {decision, note} = req.body ?? {};
    if (!uuid.test(id) || !["Approved","Declined"].includes(decision) ||
        typeof note !== "string" || !note.trim() || note.length > 2000) return res.sendStatus(400);
    const actor = actorOf(req.user);
    const status = await db.withCollectionLock(async store => {
      if (decision === "Approved") await store.policies?.lock();
      const request = await store.lockRecord("exceptions",id);
      if (!request?.testId) return 404;
      const test = await store.lockRecord("control-tests",request.testId);
      const control = await store.lockRecord("controls",request.Control);
      const at = new Date().toISOString();
      if (request.State !== "Requested" || request.Expires < at.slice(0,10) ||
          !control || !test || test.control !== control.id || control.check !== test.check ||
          test.reconciliation?.exceptionId !== id) return 409;
      if (decision === "Approved") {
        const grant = await grantControl(store,checks,control,id,actor,request.Reason,request.Expires,note);
        if (!grant.ok) return 400;
      }
      const {id:record, updated, ...data} = request;
      await store.put("exceptions",{...data, State:decision, Approver:decision === "Approved" ? actor : "",
        resolvedBy:actor, resolvedAt:at, resolution:note.trim()},record);
      await store.put("events",{title:"Connector exception", kind:"exceptions", action:decision,
        record, actor, at, testId:test.id, control:control.id});
      return 200;
    });
    if (status !== 200) return res.sendStatus(status);
    res.json({decision});
  });
  app.post("/api/connectors/reviews/:id", adminOnly, async (req,res) => {
    const {id} = req.params;
    const {decision, note, digest, expires} = req.body ?? {};
    if (!uuid.test(id) || !["Accept","Reject","Request exception"].includes(decision) ||
        typeof note !== "string" || !note.trim() || note.length > 2000 ||
        typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest) ||
        (decision === "Request exception" && (typeof expires !== "string" || !validDate(expires) ||
          Date.parse(expires)+86400000 > Date.now()+365*86400000 || expires < new Date().toISOString().slice(0,10)))) return res.sendStatus(400);

    // Serialize with scheduled and on-demand collection. Recompute eligibility
    // after locking so a stale tab cannot approve a replaced result.
    const outcome = await db.withCollectionLock(async store => {
      const test = await store.lockRecord("control-tests", id);
      if (!test) return 404;
      const observation = observationFor(test, Date.now());
      if (!observation || test.reconciliation || test.evidenceId) return 409;
      const control = await store.lockRecord("controls", test.control);
      if (!control || control.check !== test.check) return 409;
      const now = Date.now();
      const row = (await queue(store,now)).pending.find(item => item.testId === id);
      if (!row || row.digest !== digest || (decision === "Accept" && !row.canAccept) ||
          (decision === "Request exception" && test.result === "Passed")) return 409;
      const review = {decision, actor:actorOf(req.user), at:new Date(now).toISOString(), digest};
      if (decision === "Request exception") {
        const active = (await store.list("exceptions")).find(e => e.Control === control.id &&
          ["Requested","Approved"].includes(e.State) && (e.expires_at ? Date.parse(e.expires_at)>now : e.Expires >= review.at.slice(0,10)));
        if (active) return 409;
        review.expires = expires;
        review.exceptionId = await store.put("exceptions", {Control:control.id, Reason:note.trim(),
          State:"Requested", Expires:expires, Approver:"", requestedBy:review.actor, testId:id, check:test.check});
      } else {
        review.note = note.trim();
        if (decision === "Accept") {
          review.evidenceId = await saveEvidence(store,control,observation,review,seal,read);
          test.evidenceId = review.evidenceId;
        }
      }
      const {id:record, updated, ...data} = test;
      await store.put("control-tests", {...data,reconciliation:review},record);
      await store.put("events", {title:"Connector evidence review", action:decision, kind:"control-tests",
        record, control:control.id, check:test.check, ...review});
      return review;
    });
    if (typeof outcome === "number") return res.sendStatus(outcome);
    res.json(outcome);
  });
}
