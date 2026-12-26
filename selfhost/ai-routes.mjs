/**
 * Authorize inference against the signed-in workspace.
 * Project only record metadata and computed facts across the provider boundary.
 * Audit outcomes without storing prompts or answers.
 */
import { rateLimit } from "express-rate-limit";
import { advisory, aiStatus, askAI } from "./ai-advisor.mjs";
import { coverage, fileDeadlines } from "./coverage.mjs";
import { requirements } from "./model.mjs";
import { reminders } from "./program.mjs";
import { riskAssessment } from "./risk-register.mjs";
import { polishStatus } from "./questionnaire-drafter.mjs";

function metadata(row) {
  const fields = ["title","Description","Type","Status","Test result","Last tested","Review state",
    "Review date","uploadedAt","expiresAt","freshness"];
  return Object.fromEntries(fields.filter(name => typeof row[name] === "string").map(name => [name,row[name]]));
}

async function review(db, id) {
  const [controls, evidence, mapping, requests] = await Promise.all(
    ["controls","evidence-vault","evidence-mapping","auditor"].map(kind => db.list(kind)));
  const control = controls.find(row => row.id === id);
  if (!control) return;
  const mapped = new Set(mapping.filter(row => row.Control === id).map(row => row.Evidence));
  const linked = evidence.filter(row => !row.supersededBy && !row.practice && row.source !== "replay" &&
    (row.Control === id || mapped.has(row.id)));
  const accepted = new Set(requests.filter(row => /^(approved|accepted)$/i.test(row.Status)).map(row => row.evidenceId));
  return {control:metadata(control), linkedCount:linked.length,
    evidence:fileDeadlines(linked.slice(0, 10), controls, mapping).map(row => ({
      ...metadata(row), ...(accepted.has(row.id) && {"Review state":"Accepted"}),
    }))};
}

async function program(db) {
  const kinds = ["controls","control-tests","actions","risks","policies","vendors","evidence-vault",
    "evidence-mapping","control-crosswalk","exceptions"];
  const data = Object.fromEntries(await Promise.all(kinds.map(async kind => [kind, await db.list(kind)])));
  const {controls, risks, exceptions} = data;
  const {totals} = coverage({requirements, controls, exceptions, evidence:data["evidence-vault"],
    mapping:data["evidence-mapping"], crosswalk:data["control-crosswalk"]});
  const files = fileDeadlines(data["evidence-vault"].filter(row => !row.supersededBy && !row.practice &&
    row.source !== "replay"), controls, data["evidence-mapping"]);
  const overdue = reminders(data).filter(row => row.state === "overdue");
  const failing = controls.filter(row => ["Failed","Error"].includes(row["Test result"]));
  const untested = controls.filter(row => !["Passed","Failed","Error"].includes(row["Test result"]));
  const title = row => typeof row.title === "string" ? row.title : "";
  const titles = rows => rows.slice(0, 5).map(title);
  const topRisks = risks.map(row => ({title:title(row), inherentScore:riskAssessment(row).inherentScore}))
    .filter(row => row.inherentScore !== null).sort((a,b) => b.inherentScore - a.inherentScore).slice(0, 5);
  return {coverage:totals, controls:controls.length, risks:risks.length, topRisks,
    overdueReminders:overdue.length, earliestOverdue:titles(overdue),
    failing:failing.length, failingExamples:titles(failing), untested:untested.length, untestedExamples:titles(untested),
    staleEvidence:files.filter(row => row.freshness === "Stale").length};
}

export function mountAI(app, {db, env, actorOf}) {
  const limit = rateLimit({
    windowMs:60000, limit:12, keyGenerator:req => actorOf(req.user).toLowerCase(),
    handler:async (req,res) => {
      await req.auditAI("failed");
      res.status(429).json({advisory, message:"Too many AI requests."});
    },
  });

  function guard(action) {
    return async (req,res,next) => {
      const polish = action === "ai.questionnaire_polish";
      const {provider, model} = polish ? polishStatus(env) : aiStatus(env);
      const id = polish ? req.params.id : action === "ai.review_evidence" ? req.body?.controlId : null;
      // Audit only record identifiers, never arbitrary request text.
      const record = typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)
        && !(env.AI_API_KEY && id.includes(env.AI_API_KEY.trim())) ? id : "workspace";
      req.auditAI = outcome => db.put("events", {kind:"ai", title:action, action, record,
        actor:actorOf(req.user), actorRole:req.user.role, provider, model, outcome});
      if (!["admin","editor"].includes(req.user.role)) {
        await req.auditAI("failed");
        return res.status(403).json({advisory, message:"Access denied."});
      }
      return limit(req,res,next);
    };
  }
  app.get("/api/ai/status", (req,res) =>
    req.user.role === "guest" ? res.sendStatus(403) : res.json(aiStatus(env)));

  function route(path, action, instruction, evidence = false) {
    app.post(path, guard(action), async (req,res) => {
      const status = aiStatus(env);
      const id = req.body?.controlId;
      const question = req.body?.question;
      const valid = evidence ? typeof id === "string" && /^[\w.-]{1,100}$/.test(id)
        : typeof question === "string" && question.trim() && question.length <= 1000;
      const finish = async (code, outcome, body) => {
        await req.auditAI(outcome);
        res.status(code).json({advisory, ...body});
      };
      if (!status.enabled) return finish(503, "disabled", {message:"BYO AI is disabled."});
      if (!valid) return finish(400, "failed", {message:"Invalid AI request."});
      const facts = evidence ? await review(db,id) : {question, facts:await program(db)};
      if (!facts) return finish(404, "failed", {message:"Control not found."});
      const answer = await askAI(env, instruction, facts);
      return answer ? finish(200, "ok", {answer}) : finish(502, "failed", {message:"AI response unavailable."});
    });
  }
  route("/api/ai/review-evidence", "ai.review_evidence",
    "Would the linked evidence satisfy an auditor? Identify gaps and missing proof from metadata only. You cannot inspect files. Flag incomplete samples.", true);
  route("/api/ai/advisor", "ai.advisor",
    "Answer the practitioner question only from the supplied workspace facts. State when the facts do not cover the question.");
  const polishGuard = guard("ai.questionnaire_polish");
  return (req,res,next) => req.params.action === "polish" ? polishGuard(req,res,next) : next();
}
