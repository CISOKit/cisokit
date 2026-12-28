/**
 * Authorize inference against the signed-in workspace.
 * Project only record metadata and computed facts across the provider boundary.
 * Audit outcomes without storing prompts or answers.
 */
import { rateLimit } from "express-rate-limit";
import { advisory, aiStatus, askAI, projectFacts } from "./ai-advisor.mjs";
import { validateAdvice } from "./ai-grounding.mjs";
import { coverage, fileDeadlines } from "./coverage.mjs";
import { requirements } from "./model.mjs";
import { reminders } from "./program.mjs";
import { riskAssessment } from "./risk-register.mjs";
import { polishStatus } from "./questionnaire-drafter.mjs";

const recordId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const canInfer = user => ["admin","editor"].includes(user.role);

function metadata(row) {
  const fields = ["title","Description","Test procedure","Type","Status","Test result","Last tested","Review state",
    "Review date","uploadedAt","expiresAt","freshness"];
  return Object.fromEntries(fields.filter(name => typeof row[name] === "string").map(name => [name,row[name]]));
}

const usable = row => !row.practice && row.source !== "replay" && !row.archived;
const domainOf = row => String(row.Domain || row.domain || "").trim().toLowerCase();
const strings = row => Object.values(row).filter(value => typeof value === "string").join(" ");
const terms = value => new Set((String(value).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || [])
  .map(word => word.replace(/([^s])s$/, "$1")));
const overlap = (a, b) => [...a].filter(word => b.has(word)).length;
const cite = (kind, row) => "[" + kind + ": " + (typeof row.title === "string" && row.title.trim() ? row.title : "Untitled") + "]";
// Server-generated record ids let the validator bind a citation to one supplied record.
const withId = row => typeof row.id === "string" && recordId.test(row.id) ? {id:row.id} : {};
const ids = value => typeof value === "string" ? value.split(",").map(id => id.trim()).filter(Boolean) : [];

// Latest recorded outcome, ignoring scheduled assignments that have no result yet.
function latestOutcome(control, tests) {
  const when = test => String(test.recordedAt || test.at || "");
  const newest = tests.filter(test => test.control === control.id && typeof test.result === "string" &&
    !(test.source === "assigned" && test.result === "Not run"))
    .sort((a, b) => when(a).localeCompare(when(b))).at(-1);
  const storedAt = typeof control["Last tested"] === "string" ? control["Last tested"] : "";
  if (newest && (!storedAt || when(newest) >= storedAt)) return newest.result;
  return control["Test result"];
}

function controlFact(control, tests) {
  const outcome = latestOutcome(control, tests);
  return {cite:cite("Control", control), ...withId(control), ...metadata(control),
    ...(typeof outcome === "string" && {"Latest test outcome":outcome}),
    ...(domainOf(control) && {Domain:control.Domain || control.domain})};
}

function evidenceFact(row, accepted) {
  const locked = accepted.has(row.id) || /^(approved|accepted)$/i.test(row["Review state"] || "");
  return {cite:cite("Evidence", row), ...withId(row), ...metadata(row), ...(typeof row.form === "string" && {form:row.form}),
    ...(accepted.has(row.id) && {"Review state":"Accepted"}), locked};
}

function policyFact(row) {
  const excerpt = typeof row["Policy text"] === "string" ? row["Policy text"]
    : typeof row.Description === "string" ? row.Description : "";
  return {cite:cite("Policy", row), ...withId(row), title:row.title, "Review state":row["Review state"],
    ...(typeof row["Review date"] === "string" && {"Review date":row["Review date"]}),
    ...(excerpt && {excerpt:excerpt.slice(0, 400)})};
}

const currentEvidence = rows => rows.filter(row => usable(row) && !row.archivedAt && !row.supersededBy);

/**
 * Build the four grounded layers the model must reason across.
 * focus lists the primary controls. With a topic, policies and compensating
 * records are ranked by relevance to that topic and those controls.
 */
function layers(data, focus, topic, wide = false) {
  const {controls, policies, risks, exceptions} = data;
  const evidence = data["evidence-vault"], mapping = data["evidence-mapping"], requests = data.auditor,
    crosswalk = data["control-crosswalk"], tests = data["control-tests"];
  const accepted = new Set(requests.filter(row => /^(approved|accepted)$/i.test(row.Status)).map(row => row.evidenceId));
  const focusIds = new Set(focus.map(row => row.id));
  const focusDomains = new Set(focus.map(domainOf).filter(Boolean));
  const focusRequirements = new Set(crosswalk.filter(row => focusIds.has(row.Control)).map(row => row.Requirement));
  const shared = new Set(crosswalk.filter(row => focusRequirements.has(row.Requirement)).map(row => row.Control));
  const query = new Set([...terms(topic), ...focus.flatMap(row => [...terms(strings(row))])]);
  const rank = (rows, text) => rows.map(row => ({row, score:overlap(query, terms(text(row)))}))
    .sort((a, b) => b.score - a.score).filter(({score}) => wide || !topic || score > 0);

  const approved = policies.filter(row => usable(row) && row["Review state"] === "Approved" && typeof row.title === "string");
  const policy = rank(approved, row => [row.title, row["Policy text"], row.Description, row.Domain, row.domain].join(" "))
    .slice(0, 5).map(({row}) => policyFact(row));

  const linkedIds = new Set(mapping.filter(row => focusIds.has(row.Control)).map(row => row.Evidence));
  const files = currentEvidence(evidence);
  const linked = topic ? files.filter(row => focusIds.has(row.Control) || linkedIds.has(row.id))
    : rank(files, strings).map(({row}) => row);
  const proof = fileDeadlines(linked.slice(0, 8), controls, mapping).map(row => evidenceFact(row, accepted));

  // Program questions treat every control as primary, so compensating controls are
  // those a risk names as mitigating, plus controls that share a domain or requirement.
  const named = new Set(risks.flatMap(row => ids(row["Mitigating controls"])));
  const related = controls.filter(row => usable(row) && (wide
    ? named.has(row.id) || (domainOf(row) && focusDomains.has(domainOf(row))) || shared.has(row.id)
    : !focusIds.has(row.id) && ((domainOf(row) && focusDomains.has(domainOf(row))) || shared.has(row.id))));
  const mitigating = risks.filter(row => usable(row) && (row.Treatment || row["Mitigating controls"]));
  const relevantRisks = topic ? mitigating.filter(row => ids(row["Mitigating controls"]).some(id => focusIds.has(id) || shared.has(id)) ||
    overlap(query, terms(strings(row))) > 0) : mitigating;
  const approvedExceptions = exceptions.filter(row => row.State === "Approved" &&
    (!topic || focusIds.has(row.Control) || shared.has(row.Control)));
  const byId = new Map(controls.map(row => [row.id, row]));
  const compensating = [
    ...related.slice(0, 5).map(row => ({...controlFact(row, tests), relation:"Related control"})),
    ...relevantRisks.slice(0, 5).map(row => ({cite:cite("Risk/Exception", row), ...withId(row), title:row.title,
      ...(typeof row.Response === "string" && {Response:row.Response}),
      ...(typeof row.Treatment === "string" && {Treatment:row.Treatment}),
      mitigatingControls:ids(row["Mitigating controls"]).map(id => byId.get(id)?.title).filter(title => typeof title === "string")})),
    ...approvedExceptions.slice(0, 5).map(row => {
      const control = byId.get(row.Control);
      const label = typeof row.title === "string" && row.title.trim() ? row.title
        : "Approved exception" + (control?.title ? " for " + control.title : "");
      return {cite:"[Risk/Exception: " + label + "]", ...withId(row), title:label, State:row.State,
        ...(typeof row.Reason === "string" && {Reason:row.Reason}),
        ...(typeof row.Expires === "string" && {Expires:row.Expires}),
        ...(control?.title && {Control:control.title})};
    }),
  ];

  return {
    "Layer 1 - Policy":policy,
    "Layer 2 - Control and Procedure":focus.slice(0, 8).map(row => controlFact(row, tests)),
    "Layer 3 - Evidence":proof,
    "Layer 4 - Compensating or Mitigating Controls":compensating,
  };
}

async function load(db, kinds) {
  return Object.fromEntries(await Promise.all(kinds.map(async kind => [kind, await db.list(kind)])));
}
const layerKinds = ["controls","evidence-vault","evidence-mapping","auditor","policies","risks","exceptions",
  "control-crosswalk","control-tests"];

async function review(db, id) {
  const data = await load(db, layerKinds);
  const {controls, "evidence-mapping":mapping, auditor:requests} = data;
  const evidence = data["evidence-vault"];
  const control = controls.find(row => row.id === id);
  if (!control) return;
  const mapped = new Set(mapping.filter(row => row.Control === id).map(row => row.Evidence));
  const linked = currentEvidence(evidence).filter(row => row.Control === id || mapped.has(row.id));
  const accepted = new Set(requests.filter(row => /^(approved|accepted)$/i.test(row.Status)).map(row => row.evidenceId));
  return {control:metadata(control), linkedCount:linked.length,
    evidence:fileDeadlines(linked.slice(0, 10), controls, mapping).map(row => evidenceFact(row, accepted)),
    layers:layers(data, [control], [control.title, control.Description, control["Test procedure"]].join(" "))};
}

async function program(db, question = "") {
  const kinds = [...new Set([...layerKinds, "actions", "vendors"])];
  const data = await load(db, kinds);
  const {controls, risks, exceptions} = data;
  const {totals, freshness} = coverage({requirements, controls, exceptions, evidence:data["evidence-vault"],
    mapping:data["evidence-mapping"], crosswalk:data["control-crosswalk"]});
  const overdue = reminders(data).filter(row => row.state === "overdue");
  const failing = controls.filter(row => ["Failed","Error"].includes(row["Test result"]));
  const untested = controls.filter(row => !["Passed","Failed","Error"].includes(row["Test result"]));
  const title = row => typeof row.title === "string" ? row.title : "";
  const titles = rows => rows.slice(0, 5).map(title);
  const topRisks = risks.map(row => ({title:title(row), inherentScore:riskAssessment(row).inherentScore}))
    .filter(row => row.inherentScore !== null).sort((a,b) => b.inherentScore - a.inherentScore).slice(0, 5);
  // Primary controls are those needing attention first, then the rest of the register.
  const attention = [...new Set([...failing, ...untested, ...controls.filter(usable)])];
  return {cite:"[Workspace: Program summary]", coverage:totals, controls:controls.length, risks:risks.length, topRisks,
    overdueReminders:overdue.length, earliestOverdue:titles(overdue),
    failing:failing.length, failingExamples:titles(failing), untested:untested.length, untestedExamples:titles(untested),
    staleEvidence:freshness.Stale,
    layers:layers(data, attention, question, true)};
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
      const record = typeof id === "string" && recordId.test(id)
        && !(env.AI_API_KEY && id.includes(env.AI_API_KEY.trim())) ? id : "workspace";
      req.aiRecord = record;
      req.auditAI = async outcome => {
        await db.put("events", {kind:"ai", title:action, action, record,
          actor:actorOf(req.user), actorRole:req.user.role, provider, model, outcome});
        req.aiAudited = true;
      };
      if (!canInfer(req.user)) {
        await req.auditAI("failed");
        return res.status(403).json({advisory, message:"Access denied."});
      }
      if (polish && !recordId.test(id)) {
        await req.auditAI("failed");
        return res.status(400).json({advisory, message:"Invalid questionnaire ID."});
      }
      return limit(req,res,next);
    };
  }
  app.get("/api/ai/status", (req,res) =>
    !canInfer(req.user) ? res.sendStatus(403) : res.json(aiStatus(env)));

  function route(path, action, instruction, evidence = false) {
    app.post(path, guard(action), async (req,res) => {
      const status = aiStatus(env);
      const id = req.body?.controlId;
      const question = req.body?.question;
      const valid = evidence ? typeof id === "string" && recordId.test(id)
        : typeof question === "string" && question.trim() && question.length <= 1000;
      const finish = async (code, outcome, body) => {
        await req.auditAI(outcome);
        res.status(code).json({advisory, ...body});
      };
      // No enterprise model configured: answer cleanly and never read records or call a provider.
      if (!status.enabled) return finish(503, "disabled", {configured:false,
        message:"BYO AI is disabled.", detail:"BYO AI is not configured. An admin can add an enterprise model in Hosting settings."});
      if (!valid) return finish(400, "failed", {message:"Invalid AI request."});
      const facts = evidence ? await review(db,id) : {question, facts:await program(db, question)};
      if (!facts) return finish(404, "failed", {message:"Control not found."});
      const role = req.user.role === "admin" ? "admin" : "editor";
      const format = " Format the reply with these headings on their own lines: Facts, Gaps, Inference, Next steps." +
        " Under Facts write one cited statement per line about what evidence and records exist." +
        " Under Gaps list what is missing. Under Inference and Next steps start every line with [Inference]." +
        " Next steps must be concrete actions a workspace " + role + " can take." +
        " A next step may omit [Inference] only when it quotes a cited record word for word in double quotes.";
      const text = await askAI(env, instruction + format, facts);
      if (!text) return finish(502, "failed", {message:"AI response unavailable."});
      // Validate against the exact redacted projection the provider received, before anything is returned.
      const supplied = JSON.parse(projectFacts(facts, env.AI_API_KEY?.trim()));
      return finish(200, "ok", validateAdvice(text, supplied, {role, mode:evidence ? "review" : "advisor"}));
    });
  }
  route("/api/ai/review-evidence", "ai.review_evidence",
    "Compare the control and test procedure with the supplied evidence metadata and the four layers. Identify gaps and missing proof. Never assert compliance or approval. You cannot inspect files. Flag incomplete samples.", true);
  route("/api/ai/advisor", "ai.advisor",
    "Answer the practitioner question only from the supplied workspace facts and the four layers. State when the facts do not cover the question.");
  const polishGuard = guard("ai.questionnaire_polish");
  return (req,res,next) => req.params.action === "polish" ? polishGuard(req,res,next) : next();
}
