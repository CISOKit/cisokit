/**
 * Enforce session, role and resource checks at the Express boundary.
 * Public routes precede the session gate. Protected handlers still need to
 * check the requested action and any invite scope before returning records.
 */
import { keyLockState } from "./keyring.mjs";
import { responseSource, revokeAttachment, selectAttachment, verifiedBytes } from "./auditor-attachments.mjs";
import { ticketSample } from "./inventory-import.mjs";
import { sendWebhook } from "./siem-audit.mjs";
import { createInstanceLogger, requestId, redact } from "./instance-logs.mjs";
import { buildAuditPack, readZip, safeName, writeZip } from "./audit-pack.mjs";
import { mountProgram, emailOwners } from "./program.mjs";
import { mountReviews, accessEdit, invalidateReviews } from "./reviews.mjs";
import { mountSchedules } from "./uplift/scheduled-collection/schedule.mjs";
import { mountCertification, certificationStore, decisionRows, editStatus, frozen, retireRemoval } from "./uplift/access-certification/routes.mjs";
import { acceptanceStatus, riskAssessment, syncTreatment, validateRisk, carryLifecycle, stampActionLifecycle, ownsRisk } from "./risk-register.mjs";
import { mountRiskRegister } from "./uplift/risk-register/routes.mjs";
import { grantControl } from "./policy-exceptions.mjs";
import { mountExceptions } from "./uplift/policies/exceptions.mjs";
import { mountPolicyLifecycle, stampPolicy, syncPublication } from "./uplift/policies/routes.mjs";
import { effectivePolicies } from "./uplift/policies/lifecycle.mjs";
import { mountActivity } from "./uplift/trust-activity/activity.mjs";
import { grantSummary, mountPublication, publicPage, readerRows, validDocument, versionedScope } from "./uplift/trust-activity/publication.mjs";
import { confirmedReviews, trustRule, matchRule, crmMatch, revokeInvite } from "./trust-access.mjs";
import { validDate, validPeriod, versionsFor, populationReader, mappingReceipt, validPriorAudit, yearOverYear } from "./audit-period.mjs";
import { scimConfigured } from "./sso-presets.mjs";
import { replayChecks } from "./sample-replay.mjs";
import { sampleSeed } from "./sample-seed.mjs";
import { checkConfig } from "./config-check.mjs";
import { auditDelivery, emitInstanceAudit } from "./db.mjs";
import { instancePosture } from "./instance-posture.mjs";
import { idpControls } from "./idp-checks.mjs";
import { githubControls } from "./github-checks.mjs";
import { awsControls } from "./aws-checks.mjs";
import { recordIndex, requestIndex } from "./search.mjs";
import { mountInteractivity, mitigatingControls } from "./interactivity.mjs";
import { mountFrameworks, seedControls, stableId } from "./framework-packs.mjs";
import { mountExecutiveOverview } from "./uplift/executive-overview/routes.mjs";
import { mountInsurerAdmin, mountInsurerReader } from "./uplift/insurer-link/routes.mjs";
import { mountAuditEngagement } from "./uplift/audits/routes.mjs";
import { mountCarryForward } from "./uplift/audit-carry-forward/routes.mjs";
import { mountBulkPbc } from "./uplift/bulk-pbc/routes.mjs";
import { mountVendorExposure, VENDOR_KEYS, RISK_LINK_KEYS } from "./uplift/vendors/routes.mjs";
import { GUEST_AGREEMENT_VERSION, guestAgreementText } from "./guest-agreement.mjs";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { parse as parseCookies } from "cookie";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { initialize, repository, tenant, tx } from "./db.mjs";
import {
  GroupOverage,
  adapter,
  scim,
  hosting,
  hostingLink,
  digest, equal,
  roleFor,
  finishSignIn,
  groupMapping,
  inviteRole,
  scimProviders,
} from "./auth.mjs";
import {
  sections,
  singleton,
  levels,
  choices,
  optionalChoices,
  release,
  frictions,
  requirements,
} from "./model.mjs";
import { check, inspect, upload, download } from "./storage.mjs";
import { mountPortability } from "./uplift/portability/routes.mjs";
import { log, rotationEnabled } from "./crypto.mjs";
import { mountCollaboration, mountSupplierResponse, summarizeRun } from "./uplift/supplier-questionnaires/routes.mjs";
import { packs, packMetadata, importQuestions } from "./questionnaire-templates.mjs";
import { mountAI } from "./ai-routes.mjs";
import { mountAssurance, startAssuranceApiJobs } from "./uplift/assurance/registry.mjs";
import { advisory } from "./ai-advisor.mjs";
import { draftQuestions, polishStatus, polishDraft, exportApproved } from "./questionnaire-drafter.mjs";
import { exportRecords } from "./archive.mjs";
import { archiveBody, validateArchive } from "./uplift/importer/routes.mjs";
import { migrationDownload } from "./cloud-migration.mjs";
import { collect } from "./monitor.mjs";
import { collectorContext } from "./runtime.mjs";
import { mailStatus, mailbox, isMailConfigured, notification, sendMail } from "./mailer.mjs";
import { encode, verify } from "./operator.mjs";
import { plan } from "./sampling.mjs";
import { coverage, frameworkRows, fileDeadlines } from "./coverage.mjs";
import { checks as collectorChecks } from "./collectors.mjs";
import {
  requirementCatalog,
  starterControls,
  starterPolicies,
  questionnaireTemplate,
  frameworkPacks,
  frameworkSummary,
} from "./catalog.mjs";
const env = process.env;
const origin = env.PUBLIC_ORIGIN || "http://127.0.0.1:8080";
const secure = origin.startsWith("https:");
const cookie = { httpOnly: true, secure, sameSite: "lax", path: "/" };
const DAY = 86400000;
import { staff, outside, readable, can } from "./policy.mjs";
import {
  emailPattern,
  questionnaireRound, vendorStatus, reviewItems,
  approvalState,
  trustRequest, eligibleStatement,
  decideTrustRequest,
  visibleRows, assignedRequest, assignedAudit, auditorContext,
  campaignEntries,
  revocationAction,
} from "./workflows.mjs";
import { attachment, receiveEvidence, vaultPost, vaultMetadata, sendEvidence } from "./uplift/evidence-storage/transport.mjs";
import { appendCaptureRecord, appendSignoffRecord, canonicalJson, listEvidenceIntegrity, getAnchorSummary,
  verifyEvidenceChain, exportAuditorBundle, formatAuditorCsv } from "./evidence-integrity.mjs";
import { reviewFields } from "./uplift/evidence-storage/review.mjs";
import { mountEvidencePreview } from "./uplift/evidence-preview/routes.mjs";
import { inventoryFields } from "./uplift/evidence-preview/inventory.mjs";
import { mountBoardReports } from "./uplift/reports/routes.mjs";
import { mountConnectorReviews } from "./uplift/connectors/routes.mjs";
import { mountTabletop } from "./uplift/tabletop/routes.mjs";
import { mountIdentityAdmin } from "./uplift/identity-performance/routes.mjs";
import { mountMachineCredentials, mountMachineIngest, ingestPath } from "./machine-credentials.mjs";
import { mountCollectionAccess, collectionSample, collectionPack } from "./collection-access.mjs";

const sealedContent = new WeakMap();
async function sealFile(ring, row, bytes) {
  row.object = randomUUID();
  row.uploadedAt = new Date().toISOString();
  row.form = "file";
  row.fileBytes = bytes.length;
  row.digest = digest(bytes).toString("hex");
  await upload(ring, row.object, bytes);
  sealedContent.set(row,{contentSha256:row.digest,contentBytes:bytes.length});
}

// Only explicitly submitted statements can leave the workspace in a draw.
const statementFields = ["title","Owner","Description","Control"];
const sameStatement = (previous, row) => previous?.form === "attestation" && statementFields.every(k => (previous[k] ?? "") === row[k]);
async function sealStatement(ring, row, previous, editor) {
  if (sameStatement(previous, row)) return;
  row.uploadedAt = new Date().toISOString();
  row.form = "attestation";
  row.object = randomUUID();
  const statement = Object.fromEntries(statementFields.map(k=>[k,row[k]]));
  const bytes = Buffer.from(JSON.stringify({...statement,editedBy:editor,savedAt:row.uploadedAt}));
  row.digest = digest(bytes).toString("hex");
  await upload(ring, row.object, bytes);
  sealedContent.set(row,{contentSha256:row.digest,contentBytes:bytes.length});
}

const actorOf = (user) => user.email || "Operator";
async function session(db, res, user) {
  const token = randomBytes(32).toString("hex");
  await db.remember("session", token, user, 1800);
  res.cookie("sid", token, cookie);
  log("login");
}
export async function createApi(mailDeps = {}) {
  const app = express();
  const ring = await initialize(),
    db = repository(ring);
  // Keep the chain on the repository connection, including machine and connector writes.
  function evidenceStore(c, store, actor) {
    return {...store, async put(kind,data,id,...args) {
      const saved = await store.put(kind,data,id,...args);
      if (kind === "evidence-vault" && (sealedContent.has(data) || !id)) {
        await capture(c,store,saved,data,actor || data.uploadedBy);
      }
      if (kind === "evidence-reviews" && ["Adequate","Needs changes"].includes(data.decision)) {
        await appendSignoffRecord(c,store,{tenant,evidenceId:saved,actorId:data.reviewer,actorName:data.reviewer,
          decision:data.decision === "Adequate" ? "approved" : "needs_revision",note:data.note,digest:data.digest,
          metadata:{reviewId:data.reviewId}});
      }
      return saved;
    }};
  }
  function capture(c,store,evidenceId,data,actorName) {
    const metadata = {form:data.form || "metadata",objectId:data.object,revision:data.revision};
    const content = sealedContent.get(data);
    return appendCaptureRecord(c,store,{tenant,evidenceId,actorName,actorId:data.machineCredential || actorName,
      metadata,...(content || {bytes:Buffer.from(canonicalJson(data))})});
  }
  function evidenceDb(actor) {
    return {...db,
      transaction:work => tx(c => work(evidenceStore(c,repository(ring,fn => fn(c)),actor))),
      withCollectionLock:work => tx(c => repository(ring,fn => fn(c)).withCollectionLock(
        store => work(evidenceStore(c,store,actor))))
    };
  }
  const logs = createInstanceLogger({ put: (...args) => db.put(...args), prune: cap => db.pruneInstanceLogs(cap) }, { emit: entry => {
    if (entry.actorRole !== "unknown" && (entry.kind === "error" || entry.action?.startsWith("auth.")))
      emitInstanceAudit({ action: entry.action, actor: entry.actor, actorRole: entry.actorRole, kind: entry.resourceType, outcome: entry.kind === "error" || entry.status >= 400 ? "failure" : "success", correlationId: entry.requestId });
  } });
  const authLog = (req, action, status) => !req.logActor ? (req.aggregateAction = action) : logs.record({ timestamp: new Date().toISOString(), requestId: req.requestId, actor: req.logActor?.email || null, actorRole: req.logActor?.role || "unknown", action, resourceType: "identity", method: req.method, route: req.path, status, durationMs: 0, level: status >= 400 ? "warn" : "info", kind: "activity", summary: "Authentication event", provider: /^[a-z0-9-]{1,30}$/i.test(env.SSO_PROVIDER || "") ? env.SSO_PROVIDER : null, protocol: /^[a-z0-9-]{1,30}$/i.test(env.SSO_PROTOCOL || "") ? env.SSO_PROTOCOL : null });
  if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const capture = (action, error) => logs.record({ timestamp: new Date().toISOString(), requestId: requestId(), actorRole: "system", action, resourceType: "process", status: 500, kind: "error", level: "error", summary: redact(error instanceof Error ? error.name + ": " + error.message : String(error)).slice(0, 300) });
    process.on("uncaughtExceptionMonitor", error => capture("process.uncaughtException", error));
    process.on("unhandledRejection", error => { throw error; });
  }
  const runtime = collectorContext(ring);
  const context = () => runtime;
  const initialControls = [...starterControls, ...(runtime.aws ? awsControls : []),
    ...(runtime.github ? githubControls : []), ...(runtime.idp ? idpControls : [])];
  for (let attempt = 0; ; attempt++) {
    try {
      await check();
      break;
    } catch (e) {
      if (attempt >= 20) throw e;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  const event = (user, action, kind, record) =>
    db.put("events", { title: action + " " + kind, action, kind, record, actor: user ? actorOf(user) : "System", actorRole: user?.role || "system", outcome: "success",
      ...(kind==="trust" && user?.nda && {invite:user.invite,ndaVersion:user.ndaVersion}) });
  app.disable("x-powered-by");
  let anonymousWindow = 0;
  const anonymousCounts = new Map();
  const aggregate = (req, status) => {
    const minute = Math.floor(Date.now() / 60000);
    if (minute !== anonymousWindow) { flushAnonymous(); anonymousWindow = minute; }
    const prefix = req.path.split('/').filter(Boolean)[0] || 'root';
    const safePrefix = ['api', 'sso', 'scim'].includes(prefix) ? prefix : 'other';
    const key = status + ':' + safePrefix + ':' + (req.aggregateAction || 'anonymous.requests');
    anonymousCounts.set(key, (anonymousCounts.get(key) || 0) + 1);
  };
  const anonymousRows = () => [...anonymousCounts].map(([key, count]) => {
    const [status, prefix, action] = key.split(':');
    return { id: `anonymous-${anonymousWindow}-${key}`, timestamp: new Date(anonymousWindow * 60000).toISOString(), action, count, status: Number(status), route: '/' + prefix, actorRole: 'unknown', kind: 'error', level: 'warn', summary: 'Aggregated requests' };
  });
  const flushAnonymous = () => {
    for (const row of anonymousRows()) void db.put('instance-log-anonymous', row).then(() => db.pruneAnonymousLogs(100)).catch(() => {});
    anonymousCounts.clear();
  };
  const anonymousTimer = setInterval(flushAnonymous, 60000);
  anonymousTimer.unref();
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api') && !req.path.startsWith('/sso/') && !req.path.startsWith('/scim/')) return next();
    req.requestId = requestId();
    res.set('X-Request-Id', req.requestId);
    const started = Date.now();
    res.on('finish', () => {
      const status = res.statusCode;
      if ((!req.user && !req.logActor) || (status === 404 && ['guest', 'auditor'].includes(req.user?.role)) || status === 429) {
        if (status >= 400) aggregate(req, status);
        return;
      }
      if (req.path === '/api/client-errors' || req.path === '/api/login' || req.path === '/api/logout' || req.path === '/sso/callback') return;
      if (status < 400 && req.method === 'GET' && !/^\/(?:sso\/callback|api\/(?:pack|file|auditor|trust)\/)/.test(req.path)) return;
      const route = typeof req.route?.path === 'string' ? req.route.path : '/' + req.path.split('/').filter(Boolean).slice(0, 2).map(part => /^[a-z-]+$/.test(part) ? part : ':id').join('/');
      const parts = route.split('/').filter(Boolean);
      const resource = req.path.startsWith('/scim/') ? (req.params?.kind || 'directory') : parts[1] === 'data' && /^[a-z-]+$/.test(req.params?.kind || '') ? req.params.kind : parts[1] || 'identity';
      const action = req.path.startsWith('/scim/') ? 'scim.' + resource.toLowerCase() + '.' + req.method.toLowerCase() : (parts[1] === 'data' ? [resource] : parts.slice(1).filter(part => !part.startsWith(':'))).join('.') + '.' + req.method.toLowerCase();
      logs.record({ timestamp: new Date().toISOString(), requestId: req.requestId, actor: req.user?.email || req.logActor?.email || null,
        actorRole: req.user?.role || req.logActor?.role || 'unknown', action, resourceType: resource,
        resourceId: req.aiRecord ?? (/^[A-Za-z0-9._-]{1,80}$/.test(req.params?.id || '') ? req.params.id : null),
        method: req.method, route, status, durationMs: Date.now() - started,
        level: req.logError || status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info', kind: req.logError || status >= 400 ? 'error' : 'activity', summary: req.logError || (status >= 400 ? 'Request failed' : 'Request completed') });
    });
    next();
  });
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  const checkApplication = () => tx(c => c.query("SELECT 1"));
  app.get("/api/health", async (req, res) => {
    await checkApplication();
    res.json({ ok: true });
  });
  const parseJson = express.json({ type: ["application/json", "application/scim+json"], limit: "6mb" });
  const urlencoded = express.urlencoded({ extended: false, limit: "512kb" });
  app.use(
    rateLimit({ windowMs: 60000, limit: 300 }),
    (req, res, next) => { if (req.path !== "/api/client-errors") return next(); if (!req.is("application/json")) return res.sendStatus(415); return express.json({ limit: "8kb" })(req, res, next); },
    // Machine ingest authenticates the bearer token before it reads any body.
    (req,res,next) => vaultPost(req) || ingestPath(req) ? next() : parseJson(req,res,next),
    (req,res,next) => ingestPath(req) ? next() : urlencoded(req,res,next),
  );
  const sample = env.SAMPLE_WORKSPACE === "on" ? await sampleSeed(Date.now(), replayChecks) : null;
  app.use("/api/sample", (req,res) => {
    if (!sample) return res.sendStatus(404);
    if (req.method !== "GET") return res.set("Allow","GET").sendStatus(405);
    const result = sample.get(req.path.slice(1));
    return result ? res.json(result) : res.sendStatus(404);
  });
  app.all("/scim/v2/:kind{/:id}", scim(env, db));
  // Scoped machine credentials: evidence and test result pushes only. No session, no Origin header.
  mountMachineIngest(app, {db:evidenceDb(), rateLimit, seal:(row, bytes) => sealFile(ring, row, bytes)});
  const sessionId = req => parseCookies(req.get("cookie") || "").sid;
  app.get("/sso/start", async (req, res) => {
    const test = req.query.test === "1";
    if (test) {
      // This admin-only link opens a new tab. GET navigations can omit Origin.
      const site = req.get("sec-fetch-site");
      const source = req.get("origin");
      if ((site ?? "same-origin") !== "same-origin" || (source ?? origin) !== origin ||
          (!site && !source)) return res.sendStatus(403);
      const current = await db.recall("session", sessionId(req), false, false);
      if (!current || current.invite || (current.local && !localEnabled()) || (!current.local &&
          await roleFor(env, db, current.email, current.groups) !== "admin")) return res.sendStatus(403);
    }
    const auth = await adapter(env);
    const flow = {
      test,
      provider: env.SSO_PROVIDER,
      protocol: env.SSO_PROTOCOL,
      state: randomUUID(),
      until: Date.now() + 300000,
    };
    const location = await auth.start(flow);
    const id = randomUUID();
    await db.remember("flow", id, flow, 300);
    res.cookie("flow", id, { ...cookie, sameSite: "none", maxAge: 300000 }).redirect(location);
  });
  app.all("/sso/callback", async (req, res) => {
    // The IdP returns cross-site. Bind its response to this browser before
    // consuming the one-time flow, without accepting a session as authority.
    const id = parseCookies(req.get("cookie") || "").flow;
    const state = env.SSO_PROTOCOL === "saml" && req.method === "POST" ? req.body?.RelayState :
      env.SSO_PROTOCOL === "oidc" && req.method === "GET" ? req.query.state : undefined;
    const pending = typeof state === "string" && state && await db.recall("flow", id, false, false);
    const flow = pending && equal(state, pending.state) && await db.recall("flow", id, true);
    if (
      !flow ||
      flow.provider !== env.SSO_PROVIDER ||
      flow.protocol !== env.SSO_PROTOCOL ||
      flow.until < Date.now()
    ) {
      authLog(req, "auth.sso.failure", 403);
      return res.sendStatus(403);
    }
    let outcome;
    try {
      outcome = await finishSignIn(env, db, await adapter(env), flow, req, user => session(db, res, user));
    } catch (error) {
      authLog(req, "auth.sso.failure", 403);
      if (!flow.test) throw error;
      log("denied");
      return res.redirect(303, "/help/identity?test=failed");
    }
    const {email, resolved} = outcome;
    req.logActor = { email, role: resolved };
    if (flow.test && !resolved) return res.redirect(303, "/help/identity?test=failed");
    if (flow.test) {
      return res.type("text/plain").send([
        "CISOKit sign-in test", flow.provider + " / " + flow.protocol, email,
        "Groups received: " + (flow.groups || []).join(", "), "Role: " + (resolved || "denied"),
        "No session was created.",
      ].join("\n"));
    }
    if (!resolved) {
      authLog(req, "auth.sso.failure", 403);
      log("denied");
      return res.sendStatus(403);
    }
    authLog(req, "auth.sso.success", 303);
    res.redirect(303, resolved === "guest" ? "/trust" : resolved === "auditor" ? "/auditor" : "/");
  });
  app.use((req, res, next) => {
    // Require the configured Origin even for clients without Fetch Metadata.
    // A sibling site is not trusted to make requests with session cookies.
    const site = req.get("sec-fetch-site");
    if (req.method !== "GET" && (req.get("origin") !== origin ||
        (site !== undefined && site !== "same-origin"))) return res.sendStatus(403);
    next();
  });
  const localEnabled = () => env.LOCAL_PASSWORD_LOGIN !== "off" && /^s1:[a-f0-9]{32}:[a-f0-9]{64}$/.test(env.ADMIN_HASH);
  const linkOriginReady = () => {
    try {
      const url = new URL(env.PUBLIC_ORIGIN);
      return env.PUBLIC_ORIGIN === origin && url.origin === origin && (url.protocol === "https:" ||
        (url.protocol === "http:" && ["127.0.0.1","localhost","[::1]"].includes(url.hostname)));
    } catch { return false; }
  };
  const resetEnabled = () => localEnabled() && mailbox(env.LOCAL_OPERATOR_EMAIL) && isMailConfigured(env) && linkOriginReady();
  const resetScope = () => digest(JSON.stringify([origin,env.LOCAL_OPERATOR_EMAIL.toLowerCase(),env.ADMIN_HASH])).toString("hex");
  const operatorHash = async store => {
    const [override] = await store.list("operator-credential");
    return override ? override.hash : env.ADMIN_HASH;
  };
  const notify = async (template,to,link,detail) => {
    try {
      if (!isMailConfigured(env) || !linkOriginReady()) return {attempted:false,sent:false,outcome:"skipped"};
      return await sendMail(notification(template,to,link,detail),
        {...mailDeps,env,store:db,actor:template === "password-reset" ? "System" : "Admin"});
    } catch { return {attempted:false,sent:false,outcome:"failed"}; }
  };
  const resetLimits = action => [
    rateLimit({windowMs:600000,limit:5}),
    async (_req,res,next) => await db.reserveReset(action) ? next() : res.sendStatus(429)
  ];
  app.post("/api/password-reset/request", ...resetLimits("request"), async (req, res) => {
    res.json({ok:true});
    const email = req.body?.email;
    if (!resetEnabled() || !mailbox(email) ||
        !equal(email.toLowerCase(),env.LOCAL_OPERATOR_EMAIL.toLowerCase())) return;
    try {
      const token = randomBytes(32).toString("hex");
      await db.transaction(async store => {
        await store.lockOperator();
        await store.replaceReset(digest(token).toString("hex"),resetScope());
      });
      await notify("password-reset",env.LOCAL_OPERATOR_EMAIL,origin+"/reset-password#"+token);
    } catch { log("failed"); }
  });
  app.post("/api/password-reset/confirm", ...resetLimits("confirm"), async (req, res) => {
    const {token,newPassword} = req.body ?? {};
    if (!resetEnabled() || typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token) ||
        typeof newPassword !== "string" || newPassword.length < 24 || newPassword.length > 512) return res.sendStatus(400);
    const changed = await db.transaction(async store => {
      await store.lockOperator();
      if (!await store.consumeReset(digest(token).toString("hex"),resetScope())) return false;
      await store.put("operator-credential",{hash:await encode(newPassword)},singleton);
      await store.purgeSessions(null);
      return true;
    });
    if (!changed) return res.sendStatus(400);
    res.json({ok:true});
  });
  app.post("/api/login", rateLimit({ windowMs: 60000, limit: 8 }), async (req, res) => {
    const password = req.body?.password;
    if (!(await db.reserveLogin(req.ip))) { req.aggregateAction = "auth.login.locked"; return res.sendStatus(429); }
    const hash = localEnabled() && await operatorHash(db);
    const signedIn = hash && await verify(password,hash) && await db.transaction(async store => {
      await store.lockOperator();
      if (!localEnabled() || !equal(hash,await operatorHash(store))) return false;
      await session(store,res,{local:true});
      return true;
    });
    if (!signedIn) {
      authLog(req, "auth.login.failure", 403);
      log("denied");
      return res.sendStatus(403);
    }
    await db.resetLogin(req.ip);
    req.logActor = { role: "admin" };
    authLog(req, "auth.login.success", 200);
    res.json({ ok: true });
  });
  app.post("/api/logout", async (req, res) => {
    const prior = await db.recall("session", sessionId(req), true);
    if (prior?.local) req.logActor = { role: "admin" };
    else if (prior) req.logActor = { email: prior.email || null, role: "authenticated" };
    if (prior) authLog(req, "auth.logout", 200);
    res.clearCookie("sid", cookie).json({ ok: true });
  });
  app.get("/api/public", async (req, res) => res.json((await publicPage(db, collectorChecks, checkApplication)).statements));
  mountSupplierResponse(app, {db,limit:rateLimit({windowMs:60000,limit:30})});
  mountInsurerReader(app, { db });
  app.get("/api/public/status", async (req, res) => {
    res.json(await publicPage(db, collectorChecks, checkApplication, req.query.include === "statements"));
  });
  app.post(
    "/api/public/request",
    rateLimit({ windowMs: 60000, limit: 5 }),
    async (req, res) => {
      const record = trustRequest(req.body);
      if (!record) return res.sendStatus(400);
      if ((await db.list("trust-publication")).some(p => p.id === singleton && p.published !== true)) return res.sendStatus(404);
      const crm=await crmMatch(env,record.Email);
      if (crm) record.crm=crm;
      const requestId = await db.transaction(async store=>{
        const page = await store.lockRecord("trust-publication", singleton);
        if (page && !page.published) return null;
        const rule=matchRule(await store.list("trust-rules"),record);
        if (rule && (await store.lockRecord("trust-rules",rule.id))?.active) {
          record.rule=rule.id;
          record.match=rule.type;
          if (rule.mode==="auto") record.Status="Preapproved";
        }
        const id=await store.put("trust-requests", record);
        await store.put("events",{title:"Trust Center request",kind:"trust-requests",record:id,
          action:"request",actor:"Public",status:record.Status});
        return id;
      });
      if (!requestId) return res.sendStatus(404);
      // Send only a fixed audience, never the untrusted company field or contact details.
      // Delivery starts after commit and cannot delay or roll back the public response.
      if (env.TRUST_WEBHOOK_URL?.trim()) void sendWebhook(env.TRUST_WEBHOOK_URL.trim(), null,
        JSON.stringify({requestId, audience:"Trust Center", timestamp:new Date().toISOString()}), false)
        .catch(() => log("failed"));
      res.json({ ok: true });
    },
  );
  app.post("/api/invite/accept", rateLimit({ windowMs: 60000, limit: 10 }), async (req, res) => {
    const token = req.body?.token;
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) { req.aggregateAction = "auth.invite.failure"; return res.sendStatus(400); }
    const link = await db.recall("invite", token, false, false);
    const scoped = link && (await inviteRole(db, link.id));
    if (!scoped) {
      req.aggregateAction = "auth.invite.failure";
      log("denied");
      return res.sendStatus(401);
    }
    req.logActor = { email: scoped.email, role: scoped.role };
    await session(db, res, { invite: link.id });
    authLog(req, "auth.invite.success", 200);
    log("invite", console.info, { role: scoped.role });
    res.json({ role: scoped.role });
  });
  app.use(async (req, res, next) => {
    const user = await db.recall("session", sessionId(req));
    if (user) {
      let role = null,
        email = user.email,
        nda = false;
      if (user.local) role = localEnabled() ? "admin" : null;
      else if (user.invite) {
        const scoped = await inviteRole(db, user.invite);
        if (scoped) {
          role = scoped.role;
          user.audit = scoped.audit;
          email = scoped.email;
          user.documents = scoped.documents;
          nda = scoped.role === "guest" && user.ndaVersion === GUEST_AGREEMENT_VERSION;
        }
      } else role = await roleFor(env, db, user.email, user.groups);
      if (role) req.user = { ...user, email, role, nda, admin: role === "admin" };
    }
    next();
  });
  app.get("/api/config", async (req, res) => {
    const base = hosting(env.MANAGED_HOSTING_URL);
    const admin = !!req.user?.admin;
    const setup = req.user ? await db.list("setup") : [];
    const lastExport = admin
      ? (await db.list("events")).find((e) => e.action === "export")?.updated ?? null
      : null;
    res.json({
      role: req.user?.role ?? null,
      email: staff(req.user?.role) ? req.user.email : undefined,
      ndaRequired: Boolean(req.user?.role==="guest" && req.user.invite && !req.user.nda),
      sampleWorkspace: Boolean(sample),
      passwordReset: resetEnabled(),
      localLogin: localEnabled(),
      emailConfigured: admin ? isMailConfigured(env) && linkOriginReady() : undefined,
      operatorMailbox: admin ? mailbox(env.LOCAL_OPERATOR_EMAIL) : undefined,
      tourOnly: Boolean(sample && !env.ADMIN_HASH && (!env.SSO_PROVIDER || env.SSO_PROVIDER === "local")),
      publicGuides: env.PUBLIC_GUIDES !== "false",
      missing: admin ? checkConfig(env).missing : undefined,
      mapping: admin && env.SSO_PROVIDER ? groupMapping(env) : null,
      defaultRole: admin && env.SSO_PROVIDER ? (["viewer","none"].includes(env.SSO_DEFAULT_ROLE) ? env.SSO_DEFAULT_ROLE : "guest") : null,
      provider: env.SSO_PROVIDER || null,
      protocol: env.SSO_PROVIDER ? env.SSO_PROTOCOL || null : null,
      scim: admin && scimConfigured(env) && Boolean(env.SCIM_SOURCE_CIDRS),
      version: release,
      keyVersion: admin ? ring.version : null,
      keyCreated: admin ? ring.created : null,
      keyProvider: admin ? (env.KMS_KEY_ID ? "AWS KMS" : "Local file") : null,
      lastExport,
      hosting: base,
      links: Object.fromEntries(frictions.map((f) => [f, hostingLink(base, f, release)])),
      approvalCount: req.user?.admin ? (await db.list("company"))[0]?.approvalCount || "1" : undefined,
      company: req.user ? (await db.list("company"))[0]?.title : null,
      setup: req.user ? setup.length > 0 : null,
      starter: admin ? setup[0]?.starter : undefined,
      callback: admin && env.SSO_PROVIDER ? origin + "/sso/callback" : null,
      scimBase: admin && scimProviders.includes(env.SSO_PROVIDER) ? origin + "/scim/v2" : null,
    });
  });
  app.use((req, res, next) => (req.user ? next() : res.sendStatus(401)));
  const adminOnly = (req, res, next) => (can(req.user.role, "admin") ? next() : res.sendStatus(403));
  app.get("/api/email/status", adminOnly, (req, res) => {
    const status = mailStatus(env);
    if (status.provider && !linkOriginReady()) status.missing.push("PUBLIC_ORIGIN");
    res.json({...status,configured:!status.missing.length});
  });
  app.post("/api/email/test", adminOnly, rateLimit({windowMs:600000,limit:5}), async (req, res) => {
    const outcome = await notify("test",req.body?.to ?? req.body?.email ?? env.LOCAL_OPERATOR_EMAIL);
    res.json({configured:isMailConfigured(env) && linkOriginReady(),...outcome});
  });
  app.post('/api/client-errors', rateLimit({ windowMs: 60000, limit: 10 }), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const message = typeof body.message === 'string' ? redact(body.message).slice(0, 500) : 'Client error';
    const stack = typeof body.stack === 'string' ? redact(body.stack).slice(0, 1000) : '';
    logs.record({ timestamp: new Date().toISOString(), requestId: req.requestId, actor: req.user.email || null, actorRole: req.user.role,
      action: 'client.error', resourceType: 'client', resourceId: null, method: 'POST', route: '/api/client-errors', status: 0,
      durationMs: 0, level: 'error', kind: 'error', summary: message, detail: stack, clientRoute: typeof body.route === 'string' && /^\/[A-Za-z0-9/_-]{0,120}$/.test(body.route) ? body.route : '/', clientRequestId: typeof body.requestId === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(body.requestId) ? body.requestId : null });
    res.sendStatus(204);
  });
  app.get('/api/admin/logs', adminOnly, rateLimit({ windowMs: 60000, limit: 30 }), async (req, res) => {
    const { kind = 'all', level = 'all', q = '', limit = '100' } = req.query;
    if (!['all','activity','error'].includes(kind) || !['all','info','warn','error'].includes(level) || typeof q !== 'string' || q.length > 200 || typeof limit !== 'string' || !/^[1-9][0-9]*$/.test(limit) || Number(limit) > 500) return res.sendStatus(400);
    const rows = [...await db.listRecent('instance-logs', 500), ...await db.listRecent('instance-log-anonymous', 100), ...anonymousRows()].sort ( (a, b) => String(b.timestamp).localeCompare(String(a.timestamp)) );
    const needle = q.toLowerCase();
    res.json(rows.filter(row => (kind === 'all' || row.kind === kind) && (level === 'all' || row.level === level) && (!needle || JSON.stringify(row).toLowerCase().includes(needle))).slice(0, Number(limit)));
  });
  app.get('/api/admin/diagnostics-bundle', adminOnly, rateLimit({ windowMs: 60000, limit: 5 }), async (req, res) => {
    let dbHealthy = false, storageHealthy = false;
    try { await tx(c => c.query('SELECT 1')); dbHealthy = true; } catch { /* Report only health. */ }
    try { await check(); storageHealthy = true; } catch { /* Report only health. */ }
    const rows = [...await db.listRecent('instance-logs', 500), ...await db.listRecent('instance-log-anonymous', 100), ...anonymousRows()].sort ( (a, b) => String(b.timestamp).localeCompare(String(a.timestamp)) );
    const posture = instancePosture(env, { dbHealthy, ...auditDelivery() });
    const bundleRow = row => {
      const fields = ['timestamp', 'requestId', 'actorRole', 'action', 'resourceType', 'method', 'route', 'status', 'durationMs', 'level', 'kind', 'count'];
      const safe = redact(Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]])));
      safe.summary = String(redact(row.summary || '')).replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[redacted]');
      return safe;
    };
    res.set('Content-Disposition', 'attachment; filename="cisokit-diagnostics.json"');
    res.json({ generatedAt: new Date().toISOString(), version: release, posture: posture.summary,
      errorsInLast500: rows.filter(row => row.kind === 'error').length,
      errors: rows.filter(row => row.kind === 'error').slice(0, 100).map(bundleRow), activity: rows.filter(row => row.kind === 'activity').slice(0, 100).map(bundleRow),
      database: { healthy: dbHealthy }, storage: { healthy: storageHealthy },
      runtime: { node: process.version, uptimeSeconds: Math.floor(process.uptime()), memory: process.memoryUsage() }, loggingFailures: logs.failed });
  });
  app.get("/api/admin/instance-posture", adminOnly, rateLimit({ windowMs: 60000, limit: 10 }), async (req, res) => {
    const lastExport = (await db.list("events")).find(e => e.action === "export")?.updated;
    const age = value => value && Number.isFinite(Date.parse(value)) ? (Date.now() - Date.parse(value)) / DAY : null;
    let dbHealthy = false, rlsSecured;
    try { await tx(c => c.query("SELECT 1")); dbHealthy = true; } catch { /* Report failed connectivity. */ }
    try { const result = await tx(c => c.query("SELECT count(*)::int AS secured FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN ('records','tenant_keys','transient','policy_exceptions','policy_check_audit_log','evidence_capture_records') AND relrowsecurity AND relforcerowsecurity")); rlsSecured = result.rows[0].secured === 6; } catch { /* Report an unmeasured result. */ }
    let evidenceCmk, evidenceKeyRotation, evidenceSseEnforced;
    if (env.EVIDENCE_BUCKET && env.EVIDENCE_KMS_KEY_ID) {
      try { const result = await inspect(); evidenceCmk = result?.encrypted; evidenceSseEnforced = result?.sseEnforced; } catch { /* Leave unavailable checks unmeasured. */ }
      try { evidenceKeyRotation = await rotationEnabled(env.EVIDENCE_KMS_KEY_ID); } catch { /* Leave unavailable checks unmeasured. */ }
    }
    const result = instancePosture(env, { evidenceCmk, evidenceKeyRotation, evidenceSseEnforced, keyAgeDays: age(ring.created), lastExportDays: age(lastExport), dbHealthy, rlsSecured, ...auditDelivery() });
    await event(req.user, "posture", "instance", singleton);
    res.json({ checkedAt: new Date().toISOString(), release, ...result });
  });
  const staffOnly = (req, res, next) => (can(req.user.role, "staff") ? next() : res.sendStatus(403));
  // Fixed responses for rejected workspace actions. Never echo submitted values.
  app.use("/api", (req,res,next)=>{
    const sendStatus = res.sendStatus.bind(res);
    res.sendStatus = status => {
      if (status < 400 || status >= 500) return sendStatus(status);
      const kind = req.path.split("/")[2];
      const route = Object.hasOwn(sections,kind) ? "/"+kind : "/help";
      const [code,message] = ({
        400:["invalid-record","Check required fields, dates and linked records."],
        403:["forbidden","Your role cannot perform this action."],
        404:["missing-record","This record is unavailable."],
        409:["conflict","The record changed. Reload before trying again."],
        413:["too-large","Reduce the size of this request."],
      })[status] || ["rejected","The request could not be completed."];
      return res.status(status).json({code,message,fix:{href:route,label:route==="/help"?"Open help":"Reload records"}});
    };
    next();
  });
  mountActivity(app,{db,staffOnly});
  mountPublication(app,{db,adminOnly,actorOf});
  app.get("/api/trust/rules",adminOnly,async (req, res)=>{
    res.json((await db.list("trust-rules")).filter(r=>r.active));
  });
  app.post("/api/trust/rules",adminOnly,async (req, res)=>{
    const rule=trustRule(req.body);
    if (!rule) return res.sendStatus(400);
    const id=await db.transaction(async store=>{
      const record=await store.put("trust-rules",rule);
      await store.put("events",{title:"Create rule",kind:"trust-rules",action:"create",record,actor:actorOf(req.user)});
      return record;
    });
    res.json({id});
  });
  app.post("/api/trust/rules/:id/revoke",adminOnly,async (req, res)=>{
    const revoked=await db.transaction(async store=>{
      const rule=await store.lockRecord("trust-rules",req.params.id);
      if (!rule?.active) return false;
      const {id,...data}=rule;
      await store.put("trust-rules",{...data,active:false},id);
      for (const invite of await store.list("invites")) {
        if (invite.rule===id && !invite.revoked) await revokeInvite(store,invite.id,actorOf(req.user));
      }
      for (const row of await store.list("trust-requests")) {
        if (row.rule!==id || !["Pending","Preapproved"].includes(row.Status)) continue;
        const current=await store.lockRecord("trust-requests",row.id);
        if (current?.rule!==id || !["Pending","Preapproved"].includes(current.Status)) continue;
        const {id:record,...request}=current;
        await store.put("trust-requests",{...request,Status:"Revoked",revokedAt:new Date().toISOString()},record);
        await store.put("events",{title:"Withdraw request",action:"revoke",kind:"trust-requests",
          record,rule:id,actor:actorOf(req.user)});
      }
      await store.put("events",{title:"Revoke rule",kind:"trust-rules",action:"revoke",record:id,actor:actorOf(req.user)});
      return true;
    });
    if (!revoked) return res.sendStatus(404);
    res.json({ok:true});
  });
  app.post("/api/trust/acknowledge", async (req, res) => {
    if (req.user.role!=="guest" || !req.user.invite || req.body?.version!==GUEST_AGREEMENT_VERSION) return res.sendStatus(403);
    await db.transaction(async store=>{
      if (!await store.recall("session",sessionId(req),true)) throw Error("Expired session");
      // Record the version, a hash of the exact text shown, the requester, the document scope and the time.
      const company=(await store.list("company"))[0]?.title;
      const textSha256=createHash("sha256").update(guestAgreementText(company)).digest("hex");
      await store.put("events",{title:"Confidentiality agreement acceptance",action:"acknowledge",kind:"trust",
        version:GUEST_AGREEMENT_VERSION,textSha256,documents:[...(req.user.documents||[])],
        acceptedAt:new Date().toISOString(),record:req.user.invite,actor:actorOf(req.user)});
      await session(store,res,{invite:req.user.invite,ndaVersion:GUEST_AGREEMENT_VERSION});
    });
    res.json({ok:true});
  });
  app.get("/api/trust/:id/download", async (req, res) => {
    if (req.user.role!=="guest" || !req.user.nda || !req.user.invite) return res.sendStatus(403);
    const [row]=await readerRows(db,req.user,(await db.list("trust")).filter(r=>r.id===req.params.id));
    if (!row || !eligibleStatement(req.user.email,row) || !req.user.documents?.includes(row.id)) return res.sendStatus(404);
    await event(req.user,"download","trust",row.id);
    res.attachment("statement.txt").type("text/plain").send(row.title+"\n\n"+(row.Statement || ""));
  });
  const lockedResponse = res => res.status(409).json({error:"evidence_locked", message:"This item is locked for audit. Create a new version in Evidence Vault."});
  const accepted = row => /^(approved|accepted)$/i.test(String(row.Status || "").trim());
  const auditLocked = row => !!(row.locked || row.lockedAt || row.auditLocked ||
    /^(approved|accepted|locked)$/i.test(String(row["Review state"] || "").trim()) ||
    /^(locked|audit-locked)$/i.test(String(row.Status || "").trim()) || accepted(row));
  async function lockedEvidenceIds(store, closingId) {
    const closed = closingId ? new Set([closingId]) : new Set((await store.list("audits")).filter(a => a.closedAt).map(a => a.id));
    const ids = new Set((await store.list("auditor")).filter(r => r.evidenceId &&
      ((!closingId && auditLocked(r)) || closed.has(r.Audit))).map(r => r.evidenceId));
    for (const sample of await store.list("audit-samples")) {
      if (sample.mode === "tickets" || !(closed.has(sample.audit) || (!closingId && auditLocked(sample)))) continue;
      for (const id of sample.selected ?? []) if (typeof id === "string") ids.add(id);
    }
    return ids;
  }
  const directlyLocked = row => !!row.acceptedAt || auditLocked(row);
  async function evidenceLocked(store, kind, row) {
    if (!row || !["evidence-vault", "auditor", "audit-samples"].includes(kind)) return false;
    if (kind === "evidence-vault") return directlyLocked(row) || (await lockedEvidenceIds(store)).has(row.id);
    const requests = await store.list("auditor");
    const audits = await store.list("audits");
    const closed = id => audits.some(a => a.id === id && a.closedAt);
    if (auditLocked(row)) return true;
    if (kind === "auditor") return closed(row.Audit);
    return closed(row.audit) || requests.some(r => r.sample === row.id && auditLocked(r));
  }
  const isReceipt = row => ["requests","receipt"].includes(String(row.mode).trim().toLowerCase()) ||
    String(row.form).trim().toLowerCase() === "receipt";
  const reviewable = (row, file) => row.Status === "Responded" && !isReceipt(row) &&
    !!row.objectId && file?.object === row.objectId;
  const independent = (file, user) => !!file.uploadedBy && file.uploadedBy.toLowerCase() !== actorOf(user).toLowerCase();

  app.get("/api/engagements", async (req,res) => {
    if (!can(req.user.role, "read", "auditor")) return res.sendStatus(403);
    const audits = await db.list("audits");
    const visible = audits.filter(a => staff(req.user.role) ||
      assignedAudit(req.user, a));
    const selected = req.query.engagement;
    if (selected !== undefined && !visible.some(a => a.id === selected)) return res.sendStatus(404);
    const samples = await db.list("audit-samples");
    const context = req.user.role === "auditor" && visible.length
      ? await Promise.all([db.list("controls"), db.list("control-crosswalk"), db.list("framework-requirements")]) : null;
    res.json(visible.filter(a => selected === undefined || a.id === selected).map(a => ({id:a.id, title:a.title, closed:!!a.closedAt,
      ...(context && auditorContext(a, ...context)),
      "Period start":a["Period start"], "Period end":a["Period end"],
      samples:samples.filter(s => s.audit === a.id).map(({id, mode, seed, size, population, populationSha256}) =>
        ({id, mode, seed, size, population, populationSha256}))})));
  });
  app.get("/api/data/:kind", async (req, res) => {
    const { kind } = req.params;
    if (!readable(kind)) return res.sendStatus(404);
    if (!can(req.user.role, "read", kind)) return res.sendStatus(403);
    if (kind === "evidence-versions") {
      const history = await db.list("history");
      return res.json((await db.list("evidence-vault")).flatMap(f=>versionsFor(f,history)));
    }
    const own = outside(req.user.role) && kind === "auditor";
    let rows = await db.list(kind, own ? req.user.email : null);
    if (kind === "invites" && rows.some(row => row.role === "guest"))
      rows = grantSummary(rows, await db.list("trust"));
    if (req.query.engagement !== undefined && ["auditor","audits","audit-samples"].includes(kind)) {
      const audit = (await db.list("audits")).find(a => a.id === req.query.engagement);
      if (!audit || (own && !assignedAudit(req.user, audit)))
        return res.sendStatus(404);
      rows = rows.filter(r => (kind === "auditor" ? r.Audit : kind === "audits" ? r.id : r.audit) === audit.id);
    }
    if (kind==="trust") rows=await readerRows(db,req.user,rows);
    if (kind==="trust" && req.user.role==="guest" && req.user.nda) {
      const result=[];
      for (const row of rows) {
        const [visible]=visibleRows(req.user,kind,[row]);
        if (!visible) continue;
        if (row.Audience==="NDA approved") {
          await event(req.user,"view","trust",row.id);
          visible.download="/api/trust/"+row.id+"/download";
        }
        result.push(visible);
      }
      return res.json(result);
    }
    if (kind === "evidence-mapping") {
      const current = new Set((await db.list("evidence-vault")).filter(file => !file.supersededBy && !!file.archivedAt === (req.query.archived === "1")).map(file => file.id));
      rows = rows.filter(mapping => current.has(mapping.Evidence));
    }
    if (kind === "access") return res.json(decisionRows(rows, req.user, actorOf(req.user)));
    if (kind === "risks") {
      const actions = await db.list("actions");
      return res.json(rows.map(row=>({...row, ...riskAssessment(row, actions)})));
    }
    if (kind === "evidence-vault") {
      const [controls, mapping] = [await db.list("controls"), await db.list("evidence-mapping")];
      const files = fileDeadlines(rows.filter(row => !row.supersededBy && !!row.archivedAt === (req.query.archived === "1")), controls, mapping);
      const locked = await lockedEvidenceIds(db);
      const review = await reviewFields(db,actorOf(req.user),req.user.admin);
      const inventory = inventoryFields(rows, await db.list("evidence-reviews"), controls, mapping);
      return res.json(files.map(row => {
        const sealed = directlyLocked(row) || locked.has(row.id);
        const listed = {...vaultMetadata(row), ...review(row), locked:sealed, lockReason:sealed ? "Locked for audit. Edits create a new version." : ""};
        return {...listed, ...inventory(listed)};
      }));
    }
    if (kind === "audits" && rows.length) {
      const population = await populationReader(db);
      const samples = await db.list("audit-samples");
      return res.json(rows.map(audit => {
        const { preview } = population(audit);
        const draw = samples.find(s => s.audit === audit.id && s.mode !== "collection");
        return { ...audit, preview, eligible: preview.population.length, blocked: preview.code, guidance: preview.message, draw };
      }));
    }
    if (kind === "auditor" && rows.length) {
      const periods = new Map((await db.list("audits")).map(a => [a.id, a]));
      const owned = new Set(req.user.role === "viewer" && req.user.email
        ? (await db.list("controls")).filter(c => c.Owner?.trim().toLowerCase() === req.user.email.toLowerCase()).map(c => c.id) : []);
      if (own) {
        rows = rows.filter(row => assignedRequest(req.user,row) && assignedAudit(req.user, periods.get(row.Audit)));
        const files = new Map(rows.some(r => r.Status === "Responded" && r.objectId)
          ? (await db.list("evidence-vault")).map(file => [file.id,file]) : []);
        const draws = new Map(rows.some(r => r.sample)
          ? (await db.list("audit-samples")).map(draw => [draw.id,draw]) : []);
        rows = rows.map(row => {
          const file = responseSource(row, files.get(row.evidenceId));
          const draw = draws.get(row.sample);
          const pinned = draw && draw.audit === row.Audit && row.evidenceDigest &&
            draw.selectedVersions?.find(v => v.id === row.evidenceId && v.sha256 === row.evidenceDigest);
          return {...row, version:row.attachment?.version ?? pinned?.version, uploadedAt:row.attachment?.uploadedAt ?? pinned?.uploadedAt,
            canAccept:!periods.get(row.Audit).closedAt && reviewable(row,file) && independent(file,req.user)};
        });
      }
      const revisions = new Map(rows.filter(r => r.attachment).map(r => [r.id,r.attachmentRevision]));
      return res.json(visibleRows(req.user, kind, rows).map(row => {
        if (revisions.has(row.id)) row.attachmentRevision = revisions.get(row.id);
        const audit = periods.get(row.Audit);
        return audit ? { ...row, auditClosed:!!audit.closedAt, ownerCanSubmit:!audit.closedAt && owned.has(audit.Control), "Period start": audit["Period start"] || "", "Period end": audit["Period end"] || "" } : row;
      }));
    }
    res.json(visibleRows(req.user, kind, rows));
  });
  app.get("/api/policies/:id/history", staffOnly, async (req, res) => {
    const current = (await db.list("policies")).find(row => row.id === req.params.id);
    if (!current) return res.sendStatus(404);
    const previous = (await db.list("history"))
      .filter(row => row.kind === "policies" && row.previous?.id === current.id)
      .map(row => row.previous);
    res.json([current, ...previous]);
  });
  app.post("/api/search", rateLimit({ windowMs: 60000, limit: 60 }), async (req, res) => {
    const auditor = req.user.role === "auditor";
    if (!auditor && !staff(req.user.role)) return res.sendStatus(403);
    const query = req.body?.query;
    if (typeof query !== "string" || query.length > 100) return res.sendStatus(400);
    if (auditor) {
      const rows = visibleRows(req.user, "auditor", await db.list("auditor", req.user.email));
      const assigned = new Set((await db.list("audits")).filter(a => assignedAudit(req.user,a)).map(a => a.id));
      return res.json(requestIndex(rows.filter(r => assigned.has(r.Audit)), query));
    }
    res.json(await recordIndex(db, query));
  });
  app.get("/api/checks/catalog", staffOnly, (req, res) =>
    res.json(collectorChecks.map(({id, collector, label, requirement}) => ({id, collector, label, requirement: requirement ?? null}))));
  app.get("/api/catalog", staffOnly, (req, res) =>
    res.json({
      requirements: requirementCatalog,
      controls: initialControls.map(({ key, title, requirements: linked, check: bound }) => ({
        key,
        title,
        requirements: linked,
        automated: !!bound,
      })),
      policies: starterPolicies.map((p) => p.title),
      questionnaire: questionnaireTemplate,
      checks: collectorChecks.map(({ id, label, collector }) => ({ id, label, collector })),
      frameworks: frameworkPacks.map((p) => frameworkSummary(p)),
    }),
  );
  app.get("/api/exceptions", adminOnly, async (_req,res)=>res.json(await db.list("exceptions")));
  app.post("/api/data/exceptions", adminOnly, async (req,res)=>{
    const {Control,Reason,Expires,State,compensating_controls} = req.body ?? {};
    if (!["Requested","Approved"].includes(State) || typeof Reason !== "string" || !Reason.trim() || Reason.length>2000 ||
        !validDate(Expires) || Expires < new Date().toISOString().slice(0,10) ||
        Date.parse(Expires)+86400000 > Date.now()+365*86400000 || !validId(Control)) return res.sendStatus(400);
    const actor = actorOf(req.user);
    const id = await db.transaction(async store=>{
      // Take the policy lock before any record lock so grants cannot deadlock with checks.
      if (State==="Approved") await store.policies.lock();
      const control = await store.lockRecord("controls",Control);
      if (!control) return null;
      const id = randomUUID();
      if (State==="Approved") {
        const grant = await grantControl(store,collectorChecks,control,id,actor,Reason,Expires,compensating_controls);
        if (!grant.ok) return null;
      }
      await store.put("exceptions",{Control, Reason:Reason.trim(), Expires, State, Approver:State==="Approved"?actor:""},id);
      await store.put("events",{title:"Control exception", action:State, record:id, kind:"exceptions", actor});
      return id;
    });
    if (!id) return res.sendStatus(400);
    res.json({id});
  });
  app.get("/api/coverage", staffOnly, async (req, res) => {
    const [controls, crosswalk, evidence, mapping, tests, exceptions] = await Promise.all(
      ["controls", "control-crosswalk", "evidence-vault", "evidence-mapping", "control-tests", "exceptions"].map((k) => db.list(k)),
    );
    const result = coverage({ requirements, controls, crosswalk, evidence, mapping, tests, exceptions });
    if (req.query.library === "*") return res.json({ ...result, examples: frameworkRows(result.rows) });
    res.json(result);
  });
  app.post("/api/storage/check", adminOnly, async (req, res) => {
    const checks = await inspect();
    res.json({ ok: true, checks });
  });
  app.post("/api/identity/check", adminOnly, async (req, res) => {
    try {
      const auth = await adapter(env);
      await auth.start({ state: randomUUID() });
      res.json({ identity: await auth.inspect() });
    } catch {
      res.json({ identity: { valid:false, discovery:env.SSO_PROTOCOL === "oidc" ? "failed" : undefined } });
    }
  });
  // Runs every collector now and returns pass, fail, error or not run per check.
  app.post("/api/cloud/check", adminOnly, async (req, res) => {
    const result = await collect(db, {...context(),actor:actorOf(req.user)});
    res.json({
      title: result.title,
      checks: collectorChecks.map(({ id, label, collector }) => ({
        id,
        label,
        collector,
        decisions: result.checks[id]?.decisions,
        result: result.checks[id]?.result ?? "Not run",
        detail: result.checks[id]?.detail ?? "",
      })),
    });
  });
  app.post("/api/auditor/:id/unlock", adminOnly, async (req, res) => {
    const reason = req.body?.reason;
    if (typeof reason !== "string" || !reason.trim() || reason.length > 16000) return res.sendStatus(400);
    const result = await db.transaction(async store => {
      const row = await store.lockRecord("auditor", req.params.id);
      if (!row) return 404;
      if (!/^(approved|accepted)$/i.test(row.Status || "")) return 409;
      const audit = await store.lockRecord("audits", row.Audit);
      if (audit?.closedAt) return 409;
      if (row.evidenceId) await store.lockRecord("evidence-vault", row.evidenceId);
      const {id, updated, ...data} = row;
      await store.put("history", {kind:"auditor", previous:row});
      if (row.attachment) {
        delete data.acceptedDigest;
        delete data.acceptedBy;
        delete data.acceptedAt;
        data.attachmentRevision = randomUUID();
      }
      await store.put("auditor", {...data, Status:"Responded"}, id);
      await store.put("events", {title:"unlock auditor", action:"unlock", kind:"auditor", record:id, actor:actorOf(req.user), reason:reason.trim()});
      return 200;
    });
    res.sendStatus(result);
  });
  app.post("/api/audits/:id/close", adminOnly, async (req, res) => {
    const result = await db.transaction(async store => {
      const audit = await store.lockRecord("audits", req.params.id);
      if (!audit) return 404;
      if (audit.closedAt) return 409;
      // Serialize closure with evidence writes, in the same audit-first order as acceptance.
      const evidenceIds = await lockedEvidenceIds(store, audit.id);
      for (const id of [...evidenceIds].sort()) await store.lockRecord("evidence-vault", id);
      const {id, updated, ...data} = audit;
      await store.put("history", {kind:"audits", previous:audit});
      await store.put("audits", {...data, closedAt:new Date().toISOString(), closedBy:actorOf(req.user)}, id);
      await store.put("events", {title:"close audits", action:"close", kind:"audits", record:id, actor:actorOf(req.user)});
      return 200;
    });
    res.sendStatus(result);
  });
  app.get("/api/audits/:id/yoy", staffOnly, async (req, res) => {
    if (!can(req.user.role, "read", "audits")) return res.sendStatus(403);
    const audits = await db.list("audits");
    const current = audits.find(a => a.id === req.params.id);
    if (!current) return res.sendStatus(404);
    const prior = audits.find(a => a.id === (current.prior_audit_id || current.priorAuditId));
    if (!prior) return res.status(404).json({error:"prior_audit_missing"});
    const [controls, requests, evidence, history] = await Promise.all(["controls", "auditor", "evidence-vault", "history"].map(k => db.list(k)));
    res.json(yearOverYear(current, prior, controls, requests, evidence, history));
  });
  app.get("/api/collection-playbooks", staffOnly, async (req, res) => {
    res.json(await db.list("collection-playbooks"));
  });
  app.post("/api/collection-playbooks", staffOnly, async (req, res) => {
    if (!["admin", "editor"].includes(req.user.role)) return res.sendStatus(403);
    const fields = ["controlId", "auditId", "title", "sourceSystem", "owner", "cadence", "cliSnippet", "expectedFormat"];
    const data = {};
    for (const field of fields) {
      const value = req.body[field] ?? "";
      if (typeof value !== "string" || value.length > 16000) return res.sendStatus(400);
      data[field] = value.trim();
    }
    if (!data.title || !(await db.list("controls")).some(c => c.id === data.controlId) ||
        (data.auditId && !(await db.list("audits")).some(a => a.id === data.auditId)) ||
        !Array.isArray(req.body.steps) || req.body.steps.length > 100 || req.body.steps.some(s => typeof s !== "string" || s.length > 16000)) return res.sendStatus(400);
    data.steps = req.body.steps.map(s => s.trim());
    const result = await db.transaction(async store => {
      const previous = req.body.id && await store.lockRecord("collection-playbooks", req.body.id);
      if (req.body.id && !previous) return null;
      // Lock the playbook first, then both audits in stable order for moves.
      for (const auditId of [...new Set([previous?.auditId, data.auditId].filter(Boolean))].sort()) {
        const audit = await store.lockRecord("audits", auditId);
        if (!audit || audit.closedAt) return "closed";
      }
      if (previous?.carriedFrom) data.carriedFrom = previous.carriedFrom;
      data.revision = (previous?.revision || 0) + 1;
      data.updated = new Date().toISOString();
      data.author = actorOf(req.user);
      if (previous) await store.put("history", {kind:"collection-playbooks", previous});
      const id = await store.put("collection-playbooks", data, previous?.id);
      await store.put("events", {title:"save collection-playbooks", action:previous ? "update" : "create", kind:"collection-playbooks", record:id, actor:actorOf(req.user)});
      return id;
    });
    if (result === "closed") return res.status(409).json({code:"audit-closed", message:"This audit is closed."});
    if (!result) return res.sendStatus(404);
    res.json({id:result});
  });
  app.delete("/api/collection-playbooks/:id", staffOnly, async (req, res) => {
    if (!["admin", "editor"].includes(req.user.role)) return res.sendStatus(403);
    const result = await tx(async c => {
      const store = repository(ring, fn => fn(c));
      const previous = await store.lockRecord("collection-playbooks", req.params.id);
      if (!previous) return false;
      if (previous.auditId && (await store.lockRecord("audits", previous.auditId))?.closedAt) return "closed";
      await store.put("history", {kind:"collection-playbooks", previous});
      await c.query("DELETE FROM records WHERE tenant=current_setting('app.tenant')::uuid AND kind=$1 AND id=$2", ["collection-playbooks", req.params.id]);
      await store.put("events", {title:"delete collection-playbooks", action:"delete", kind:"collection-playbooks", record:req.params.id, actor:actorOf(req.user)});
      return true;
    });
    if (result === "closed") return res.sendStatus(409);
    if (!result) return res.sendStatus(404);
    res.json({ok:true});
  });
  app.post("/api/audits/:id/carry-forward-playbooks", staffOnly, async (req, res) => {
    if (!["admin", "editor"].includes(req.user.role)) return res.sendStatus(403);
    const result = await db.transaction(async store => {
      const target = await store.lockRecord("audits", req.params.id);
      if (!target) return {status:404};
      if (target.closedAt) return {status:409};
      const sourceId = req.body.sourceAuditId || target.prior_audit_id;
      if (!sourceId || sourceId === target.id || !(await store.list("audits")).some(a => a.id === sourceId)) return {status:400};
      const all = await store.list("collection-playbooks");
      let created = 0, skipped = 0;
      for (const source of all.filter(p => p.auditId === sourceId)) {
        if (all.some(p => p.auditId === target.id && (p.carriedFrom === source.id || (p.controlId === source.controlId && p.title === source.title)))) { skipped++; continue; }
        const {id, updated, ...copy} = source;
        const newId = await store.put("collection-playbooks", {...copy, auditId:target.id, carriedFrom:id, revision:(source.revision || 0)+1, author:actorOf(req.user), updated:new Date().toISOString()});
        await store.put("history", {kind:"collection-playbooks", previous:source, carriedTo:newId});
        await store.put("events", {title:"carry forward collection-playbooks", action:"carry-forward", kind:"collection-playbooks", record:newId, actor:actorOf(req.user)});
        all.push({...copy, auditId:target.id, carriedFrom:id});
        created++;
      }
      return {status:200, created, skipped};
    });
    if (result.status !== 200) return res.sendStatus(result.status);
    res.json(result);
  });
  app.get("/api/audits/:id/population", staffOnly, async (req, res) => {
    if (!can(req.user.role, "read", "audits")) return res.sendStatus(403);
    const result = await db.transaction(async store => {
      const audit = (await store.list("audits")).find(row => row.id === req.params.id);
      return audit && (await populationReader(store))(audit).preview;
    });
    if (!result) return res.sendStatus(404);
    res.json(result);
  });
  app.post("/api/audits/:id/sample", adminOnly, async (req, res) => {
    const result = await db.transaction(async store => {
      const audit = await store.lockRecord("audits", req.params.id);
      if (!audit) return {status:404, code:"missing-audit", message:"Audit unavailable.", fix:{href:"/audits",label:"Open audits"}};
      if (audit.closedAt) return {status:409, code:"closed-audit", message:"This audit is closed."};
      if (req.body?.mode === "collection") {
        // Seeded draw from a sealed collection population. Identifiers stay in the sealed file.
        const drawn = await collectionSample(store, audit, req.body);
        if (drawn.status !== 200) return {status:drawn.status, code:drawn.code || "invalid-population", message:"The collection population is unavailable or changed."};
        const id = await store.put("audit-samples", drawn.sample);
        await store.put("events", {title:"Sample collection population", action:"sample", kind:"audits", record:audit.id,
          actor:actorOf(req.user), period:drawn.sample.period, rule:drawn.sample.rule});
        const {seed, size, mode, populationSha256, population, period, rule} = drawn.sample;
        return {status:200, id, seed, size, mode, populationSha256, population, period, rule};
      }
      if (req.body?.mode === "tickets") {
        // The audit lock serializes all draws with closure. No raw upload is persisted.
        let draw;
        try { draw = ticketSample(req.body); }
        catch (error) { return {status:error instanceof RangeError ? 413 : 400, message:"Invalid ticket population, size or seed."}; }
        const id = await store.put("audit-samples", {title:audit.title, audit:audit.id, ...draw});
        await store.put("events", {title:"Sample tickets", action:"sample", kind:"audits", record:audit.id, actor:actorOf(req.user)});
        return {status:200, id, ...draw};
      }
      const population = (await populationReader(store))(audit);
      const {preview} = population;
      const mode = req.body?.mode ?? (preview.ready ? "files" : "requests");
      if (!["files","requests"].includes(mode)) return {status:400,code:"invalid-mode",message:"Choose evidence or missing-file requests.",fix:{href:"/audits",label:"Review the audit"}};
      const requestsOnly = mode === "requests";
      const files = requestsOnly ? population.requests : population.files;
      if (!files.length || (!requestsOnly && !preview.ready))
        return {status:409, code:preview.code || "population-changed", message:preview.message || "Reload the audit to review eligible files.", fix:preview.fix || {href:"/audits",label:"Review the audit"}};
      const drawn = plan(audit.Frequency || "Quarterly", files.map((f) => f.id));
      // Authenticate the selected objects before creating any sample rows.
      // Old uploads and receipts may have no stored digest.
      const selectedVersions=[];
      for (const id of drawn.selected) {
        const chosen=files.find(f=>f.id===id);
        let sha256;
        try {
          sha256=digest(await download(ring,chosen.object)).toString("hex");
        } catch {
          log("failed");
        }
        if (!sha256 || (chosen.digest && chosen.digest!==sha256))
          return {status:409,code:"unverified-evidence",message:"A selected attachment could not be verified. No sample was saved.",
            fix:{href:"/evidence-vault#"+id,label:"Check the attachment"}};
        const version=preview.population.find(f=>f.id===id);
        selectedVersions.push({id,sha256,form:requestsOnly?"receipt":version.form,
          version:version?.version ?? null,uploadedAt:version?.uploadedAt ?? null});
      }
      const sampleId = await store.put("audit-samples", {
        title: audit.title,
        audit: audit.id,
        mode,
        seed: drawn.seed,
        population: drawn.population,
        populationIds: files.map(f => f.id),
        excluded: requestsOnly ? [] : preview.excluded,
        size: drawn.size,
        populationSha256: drawn.populationSha256,
        selected: drawn.selected,
        selectedVersions,
        method: drawn.method,
        frequency: audit.Frequency || "Quarterly",
      });
      let n = 0;
      for (const fileId of drawn.selected) {
        const chosen = files.find((f) => f.id === fileId);
        n++;
        await store.put("auditor", {
          title: audit.title + " sample " + n + " of " + drawn.size,
          Audit: audit.id,
          "Auditor email": audit["Auditor email"],
          "Evidence request": requestsOnly ? "Request the missing evidence from the control owner. Only the mapping receipt is attached." : "Review the selected evidence with the control owner.",
          mode,
          form: requestsOnly ? "receipt" : chosen.form || "file",
          Sample: chosen.title,
          Method:
            "Seed " + drawn.seed + ", " + drawn.size + " of " + drawn.population + " items. " + drawn.method,
          Response: "",
          Status: "Open",
          evidenceId: chosen.id,
          evidenceDigest: selectedVersions[n-1].sha256,
          objectId: chosen.object,
          sample: sampleId,
        });
      }
      await store.put("events", { title: "sample audits", action: "sample", kind: "audits",
        record: audit.id, actor: actorOf(req.user) });
      return { status: 200, id: sampleId, size: drawn.size, seed: drawn.seed, mode, populationSha256:drawn.populationSha256, excluded:requestsOnly ? [] : preview.excluded };
    });
    const {status, ...payload} = result;
    res.status(status).json(payload);
  });
  // Audit pack: requests, samples with seeds, approved policies and evidence files, each with a SHA-256
  // digest in the manifest so an auditor can confirm nothing changed after download.
  const packHandler = async (req, res) => {
    const audit = (await db.list("audits")).find((r) => r.id === req.params.id);
    if (!audit) return res.sendStatus(404);
    const requests = (await db.list("auditor")).filter((r) => r.Audit === audit.id);
    const samples = (await db.list("audit-samples")).filter((s) => s.audit === audit.id);
    const policies = (await db.list("policies"))
      .filter((p) => p["Review state"] === "Approved")
      .map((p) => ({ title: p.title, version: p.version, text: p["Policy text"], approvedBy: p.approvedBy, approvals: p.approvals || [] }));
    const files = {};
    const entries = [];
    let size = 0;
    for (const r of requests) {
      if (!r.objectId) continue;
      if (files[r.objectId]) {
        if (r.evidenceDigest && files[r.objectId].sha256!==r.evidenceDigest) return res.sendStatus(409);
        continue;
      }
      const file = await download(ring, r.objectId);
      size += file.length;
      if (size > 32 * 1024 * 1024) return res.sendStatus(413);
      const sha256 = digest(file).toString("hex");
      if (r.evidenceDigest && sha256!==r.evidenceDigest) return res.sendStatus(409);
      files[r.objectId] = { sha256, base64: file.toString("base64") };
      entries.push({ form:r.form || (r.mode==="requests"?"receipt":"file"), id: r.objectId, sample: r.Sample, bytes: file.length, sha256 });
    }
    const body = { audit, requests, samples, policies, files };
    const manifest = {
      generated: new Date().toISOString(),
      release,
      files: entries,
      contentSha256: digest(JSON.stringify(body)).toString("hex"),
    };
    res.vary("Accept");
    if (req.query.format === "zip" || req.path.endsWith("/zip") || req.get("accept")?.includes("application/zip")) {
      const [controls, evidence, crosswalk, requirements, mappings] = await Promise.all(["controls", "evidence-vault", "control-crosswalk", "framework-requirements", "evidence-mapping"].map(k => db.list(k)));
      const items = [], excluded = [], receipts = {};
      for (const row of requests) {
        if (!/^(approved|accepted)$/i.test(row.Status || "")) continue;
        if (isReceipt(row)) {
          excluded.push({title:row.title, reason:"receipt"});
          if (row.objectId && files[row.objectId]) receipts[row.id + ".json"] = Buffer.from(files[row.objectId].base64, "base64");
          continue;
        }
        const source = responseSource(row, evidence.find(e => e.id === row.evidenceId));
        if (row.attachment && (!source || row.acceptedDigest !== row.evidenceDigest)) return res.sendStatus(409);
        if (!source || source.object !== row.objectId || !["file", "attestation"].includes(source.form)) { excluded.push({title:row.title, reason:"superseded"}); continue; }
        const stored = files[row.objectId], expected = row.evidenceDigest || source.digest;
        if (!stored || !expected) { excluded.push({title:row.title, reason:"unverified"}); continue; }
        if (stored.sha256 !== expected) return res.sendStatus(409);
        const ids = new Set([source.Control, ...mappings.filter(m => m.Evidence === source.id).map(m => m.Control)].filter(Boolean));
        let found = false;
        for (const id of ids) {
          const control = controls.find(c => c.id === id);
          const linked = crosswalk.filter(c => c.Control === id);
          const matched = requirements.filter(r => linked.some(c => c.Requirement === r.id || c.Requirement === r.title) || r.controls?.includes(id));
          const examples = frameworkRows(linked.map(c => ({requirement:c.Requirement})));
          const refs = [...matched.map(r => ({library:r.framework, ref:r.code})), ...examples];
          for (const mapping of refs.length ? refs : [{library:"Unmapped", ref:""}]) {
            found = true;
            items.push({form:source.form, status:row.Status, bytes:Buffer.from(stored.base64,"base64"), objectId:row.objectId, framework:mapping.library,
              requirementRef:mapping.ref, internalControlId:id, controlTitle:control?.title || "", owner:source.Owner,
              uploadedAt:source.uploadedAt, filename:row.attachment?.filename || source.title || "evidence.bin"});
          }
        }
        if (!found) items.push({form:source.form, status:row.Status, bytes:Buffer.from(stored.base64,"base64"), objectId:row.objectId, framework:"Unmapped", filename:row.attachment?.filename || source.title || "evidence.bin"});
      }
      const packRequests = requests.filter(r => /^(approved|accepted)$/i.test(r.Status || ""))
        .map(row => {
          const fields = ["id","Audit","title","Status","Due date","Evidence request","Sample","Method","sample",
            "mode","form","evidenceId","objectId","evidenceDigest","acceptedBy","acceptedAt","acceptedDigest"];
          return {...Object.fromEntries(fields.filter(key => Object.hasOwn(row,key)).map(key => [key,row[key]])),
            ...(row.attachment && {version:row.attachment.version, uploadedAt:row.attachment.uploadedAt})};
        });
      const packFiles = Object.fromEntries(Object.entries(files).filter(([id]) => packRequests.some(r => r.objectId === id)).map(([id, file]) => [id, {sha256:file.sha256}]));
      const packBody = {audit, requests:packRequests, samples, policies, files:packFiles};
      const packManifest = {...manifest, files:entries.filter(e => packFiles[e.id]), contentSha256:digest(JSON.stringify(packBody)).toString("hex")};
      const collection = await collectionPack(db, audit, samples);
      if (collection.status) return res.sendStatus(collection.status);
      const zip = buildAuditPack(audit, items, {manifest:{manifest:packManifest, ...packBody}, samples, receipts, excluded, collection:collection.entries});
      if (zip.length > 32 * 1024 * 1024) return res.sendStatus(413);
      const packSha256 = digest(zip).toString("hex");
      const sumsSha256 = digest(readZip(zip)["SHA256SUMS.txt"]).toString("hex");
      await db.put("events", {title:"pack audits", action:"pack", kind:"audits", record:audit.id, actor:actorOf(req.user), packSha256, sumsSha256});
      return res.set("X-Pack-SHA256", packSha256).type("application/zip").attachment("audit-pack.zip").send(zip);
    }
    await event(req.user, "pack", "audits", audit.id);
    res.attachment("audit.json").json({ manifest, ...body });
  };
  app.get("/api/pack/:id", adminOnly, packHandler);
  app.get("/api/pack/:id/zip", adminOnly, packHandler);
  app.get("/api/auditor/:id/file", async (req, res) => {
    if (!staff(req.user.role) && req.user.role !== "auditor") return res.sendStatus(403);
    const row = (await db.list("auditor")).find((r) => r.id === req.params.id);
    if (!row?.objectId) return res.sendStatus(404);
    if (req.user.role === "auditor" && (!assignedRequest(req.user, row) ||
        !assignedAudit(req.user, (await db.list("audits")).find(a => a.id === row.Audit))))
      return res.sendStatus(404);
    if (req.query.revision !== undefined && req.query.revision !== row.attachmentRevision) return res.sendStatus(409);
    const bytes=await download(ring,row.objectId);
    if (row.evidenceDigest && digest(bytes).toString("hex")!==row.evidenceDigest) return res.sendStatus(409);
    res.set("Cache-Control","private, no-store").attachment(safeName(row.attachment?.filename || "evidence.bin")).type("application/octet-stream").send(bytes);
  });
  app.post("/api/auditor/:id/accept", async (req, res) => {
    if (!["admin", "auditor"].includes(req.user.role)) return res.sendStatus(403);
    if (req.user.role === "admin" && (typeof req.body?.reason !== "string" || req.body.reason.length > 16000 || !req.body.reason.trim())) return res.status(400).json({code:"reason-required", message:"Enter a reason for accepting this evidence."});
    const result = await tx(async c => {
      const store = repository(ring,fn => fn(c));
      const row = await store.lockRecord("auditor", req.params.id);
      if (!row || (req.user.role === "auditor" && !assignedRequest(req.user, row))) return 404;
      const audit = row.Audit && await store.lockRecord("audits",row.Audit);
      if (req.user.role === "auditor" && !assignedAudit(req.user,audit)) return 404;
      if (audit?.closedAt) return 409;
      const evidence = responseSource(row, row.evidenceId && await store.lockRecord("evidence-vault", row.evidenceId));
      if (row.attachment && (!audit || audit["Auditor email"] !== row["Auditor email"] || req.body?.attachmentRevision !== row.attachmentRevision ||
          !await verifiedBytes(row, id => download(ring,id)))) return 409;
      if (await evidenceLocked(store, "auditor", row)) return 409;
      if (!reviewable(row,evidence)) return 409;
      if (!independent(evidence,req.user)) return 403;
      const {id, updated, ...data} = row;
      await store.put("history", {kind:"auditor", previous:row});
      await store.put("auditor", {...data, Status:"Accepted", acceptedBy:actorOf(req.user), acceptedAt:new Date().toISOString(), acceptedDigest:row.evidenceDigest}, id);
      if (row.evidenceId && row.evidenceDigest) {
        const actorName = actorOf(req.user);
        await appendSignoffRecord(c,store,{tenant,evidenceId:row.evidenceId,digest:row.evidenceDigest,
          actorId:req.user.id || actorName,actorName,decision:"approved",metadata:{requestId:id},
          note:req.user.role === "admin" ? req.body.reason.trim() : ""});
      }
      await store.put("events", {title:"accept auditor", action:"accept", kind:"auditor", record:id, actor:actorOf(req.user), ...(req.user.role === "admin" && {reason:req.body.reason.trim()})});
      return 200;
    });
    if (result === 403) return res.status(403).json({code:"separation-of-duties", message:"The person who uploaded this evidence cannot accept it."});
    res.sendStatus(result);
  });
  app.post("/api/auditor/:id/revoke", async (req,res) => {
    const status = await db.transaction(store => revokeAttachment(store,req.params.id,req.user,req.body));
    res.sendStatus(status);
  });
  app.post("/api/auditor/:id/respond", async (req, res) => {
    if (!staff(req.user.role)) return res.sendStatus(403);
    const response = req.body?.Response;
    if (typeof response !== "string" || !response.trim() || response.length > 16000)
      return res.sendStatus(400);
    const result = await db.transaction(async store => {
      const row = await store.lockRecord("auditor", req.params.id);
      if (!row) return 404;
      const audit = row.Audit && await store.lockRecord("audits", row.Audit);
      if (audit?.closedAt) return 409;
      if (req.user.role === "viewer") {
        const control = audit?.Control && await store.lockRecord("controls", audit.Control);
        if (!req.user.email || control?.Owner?.trim().toLowerCase() !== req.user.email.toLowerCase()) return 403;
      }
      const change = req.body.evidenceId !== undefined
        ? await selectAttachment(store,row,audit,req.body,req.user,id => download(ring,id)) : null;
      if (typeof change === "number") return change;
      if (!change && !["Open","Returned"].includes(row.Status)) return 409;
      if (!change && row.evidenceId) await store.lockRecord("evidence-vault", row.evidenceId);
      if (await evidenceLocked(store, "auditor", row)) return 409;
      const {id, updated, ...data} = row;
      await store.put("history", {kind:"auditor", previous:row});
      if (change) {
        Object.assign(data,change);
        const action = row.attachment ? "replace" : "attach";
        await store.put("events",{title:action+" auditor evidence",action,kind:"auditor",record:id,
          actor:actorOf(req.user),digest:change.evidenceDigest,version:change.attachment.version});
      }
      if (row.Status === "Returned") data.resubmittedAt = new Date().toISOString();
      delete data.acceptedBy;
      delete data.acceptedAt;
      delete data.acceptedDigest;
      await store.put("auditor", {...data, Response:response.trim(), Status:"Responded"}, id);
      await store.put("events", {title:"respond auditor", action:row.Status === "Returned" ? "resubmit" : "respond", kind:"auditor", record:id, actor:actorOf(req.user)});
      return 200;
    });
    if (result === 409) return lockedResponse(res);
    if (result === 200) return res.json({ok:true});
    res.sendStatus(result);
  });
  app.post("/api/acknowledge", async (req, res) => {
    if (outside(req.user.role)) return res.sendStatus(403);
    const {id, version} = req.body;
    if (typeof id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))
      return res.sendStatus(409);
    const actor = actorOf(req.user);
    // Serialize retries and policy edits on the same tenant-bound record.
    const accepted = await db.transaction(async store => {
      const policy = await store.lockRecord("policies", id);
      if (!policy || policy.version !== version || policy["Review state"] !== "Approved") return false;
      const existing = (await store.list("acknowledgements")).some(
        a => a.policy === id && a.version === version && a.actor === actor,
      );
      if (!existing) {
        await store.put("acknowledgements", { title: policy.title, policy: id, version, actor });
        await store.put("events", { title: "Acknowledge policy", action: "acknowledge",
          kind: "policies", record: id, version, actor });
      }
      return true;
    });
    if (!accepted) return res.sendStatus(409);
    res.json({ ok: true });
  });
  app.post("/api/export-cloud", adminOnly, rateLimit({ windowMs: 60000, limit: 3 }), async (req, res) => {
    res.set("Cache-Control", "no-store");
    let result;
    try {
      result = await migrationDownload(db, id => download(ring, id), req.body);
    } catch (error) {
      if (error.message === "Invalid export options") return res.sendStatus(400);
      if (error.message === "Workspace changed during export") return res.sendStatus(409);
      return res.sendStatus(422);
    }
    await event(req.user, "export-cloud", "instance", singleton);
    log("export-cloud");
    res.set("X-Migration-Totals", JSON.stringify(result.totals));
    res.set("X-Migration-SHA256", result.sha256);
    res.set("X-Migration-Zip-SHA256", result.zipSha256);
    res.set("X-Migration-Protection", result.encrypted ? "CSKM1" : "unencrypted");
    res.attachment(`cisokit-migration-${new Date().toISOString().slice(0,10)}.${result.encrypted ? "cskm" : "zip"}`).send(result.bytes);
  });
  app.post("/api/archive/validate", adminOnly, rateLimit({ windowMs: 60000, limit: 3 }), archiveBody, validateArchive);
  app.post("/api/export", adminOnly, rateLimit({ windowMs: 60000, limit: 3 }), async (req, res) => {
    const bundle = await exportRecords(db, (id) => download(ring, id), req.body.passphrase);
    await event(req.user, "export", "instance", singleton);
    log("export");
    res.attachment("cisokit.cskx").send(bundle);
  });
  app.post("/api/invite", adminOnly, async (req, res) => {
    const { audit, days } = req.body ?? {};
    const assignment = (await db.list("audits")).find(row => row.id === audit);
    const email = assignment?.["Auditor email"];
    const life = Number(days ?? 30);
    if (
      Object.hasOwn(req.body ?? {}, "role") ||
      typeof email !== "string" ||
      !emailPattern.test(email.trim()) ||
      !Number.isInteger(life) ||
      life < 1 ||
      life > 90
    )
      return res.sendStatus(400);
    const token = randomBytes(32).toString("hex");
    const id = await db.transaction(async store => {
      const current = await store.lockRecord("audits", audit);
      if (!current || current.closedAt || current["Auditor email"] !== email) return null;
      const id = await store.put("invites", {
        title: "Auditor invite for " + email.trim().toLowerCase(),
        role: "auditor", audit,
        email: email.trim().toLowerCase(),
        expires: new Date(Date.now() + life * DAY).toISOString(),
        revoked: false,
        createdBy: actorOf(req.user),
      });
      await store.remember("invite", token, { id }, life * 86400);
      await store.put("events", {title:"invite invites", action:"invite", kind:"invites", record:id, actor:actorOf(req.user)});
      return id;
    });
    if (!id) return res.sendStatus(409);
    // The link is shown once. Only an HMAC of the token is stored.
    const link = origin + "/invite#" + token;
    res.json({id,link,email:req.body.sendEmail === true ? await notify("invite",email,link) : undefined});
  });
  app.post("/api/invite/:id/revoke", adminOnly, async (req, res) => {
    const result=await db.transaction(store=>revokeInvite(store,req.params.id,actorOf(req.user)));
    if (result.status) return res.sendStatus(result.status);
    res.json(result);
  });
  app.post("/api/trust-requests/:id/nda", adminOnly, async (req,res) => {
    const evidenceId = req.body?.evidenceId;
    const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
    if (!uuid.test(req.params.id) || typeof evidenceId !== "string" || !uuid.test(evidenceId)) return res.sendStatus(400);
    const status = await db.transaction(async store => {
      // Lock the request before the vault row. This staff-only link grants no reader access.
      const previous = await store.lockRecord("trust-requests", req.params.id);
      if (!previous) return 404;
      const file = await store.lockRecord("evidence-vault", evidenceId);
      if (!file?.object || (file.form && file.form !== "file") || file.archivedAt || file.supersededBy) return 400;
      const {id, ...data} = previous;
      await store.put("history", {kind:"trust-requests", previous});
      await store.put("trust-requests", {...data, ndaEvidenceId:evidenceId}, id);
      await store.put("events", {kind:"trust-requests", record:id, title:"Link signed NDA", action:"link", actor:actorOf(req.user)});
      return 200;
    });
    if (status !== 200) return res.sendStatus(status);
    res.json({ok:true});
  });
  app.post("/api/trust-requests/:id/:decision", adminOnly, async (req, res) => {
    const { id } = req.params;
    let recipient;
    const decision=req.params.decision==="deny" ? "decline" : req.params.decision;
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) return res.sendStatus(404);
    const result = await db.transaction(async store => {
      if (decision==="revoke") {
        const invite=(await store.list("invites")).find(i=>i.request===id && i.role==="guest" && !i.revoked);
        return invite ? revokeInvite(store,invite.id,actorOf(req.user)) : {status:404};
      }
      // Match the rule revocation lock order. Recheck the binding under the
      // request lock before issuing any grant.
      const ruleId = decision==="approve" &&
        (await store.list("trust-requests")).find(row=>row.id===id)?.rule;
      const rule = ruleId && await store.lockRecord("trust-rules",ruleId);
      const request = await store.lockRecord("trust-requests", id);
      const outcome = decideTrustRequest(request, decision);
      if (outcome.status) return outcome;
      if (request.rule && decision==="approve" &&
          (request.rule!==ruleId || !rule?.active)) return {status:403};
      if (decision==="approve") {
        const scope=await versionedScope(store,request,req.body);
        if (scope.status) return scope;
        Object.assign(outcome.record,scope,{expires:new Date(Date.now()+scope.days*DAY).toISOString()});
      }
      await store.put("trust-requests", outcome.record, id);
      await store.put("events", {title: decision + " trust-requests", action: decision,
        kind: "trust-requests", record: id, actor: actorOf(req.user),
        ...(decision==="approve" && {documents:outcome.record.documents,expires:outcome.record.expires})});
      if (decision === "decline") return { ok: true };
      recipient = request.Email;
      const {days,documents}=outcome.record;
      const token = randomBytes(32).toString("hex");
      const inviteId = await store.put("invites", {
        title: "Trust Center invite for " + request.Email,
        role: "guest",
        email: request.Email,
        ...(request.rule && {rule:request.rule}),
        documents, versions:outcome.record.versions,
        expires: outcome.record.expires,
        revoked: false,
        createdBy: actorOf(req.user),
        request: id,
      });
      await store.remember("invite", token, { id: inviteId }, days * 86400);
      return { ok: true, id: inviteId, link: origin + "/invite#" + token };
    });
    if (result.stale) return res.status(409).json({code:"changed-document",message:"A document changed. Review the current version before granting access.",fix:{href:"/trust-requests",label:"Refresh requests"}});
    if (result.status === 409) return res.status(409).json({code:"already-decided", message:"Another administrator already reviewed this request.", fix:{href:"/trust-requests",label:"Refresh requests"}});
    if (result.status) return res.sendStatus(result.status);
    if (result.link && req.body?.sendEmail === true) result.email = await notify("trust",recipient,result.link);
    res.json(result);
  });
  app.post("/api/access/nudge", adminOnly, rateLimit({windowMs:600000,limit:5}), async (req, res) => {
    if (!isMailConfigured(env) || !linkOriginReady()) return res.json({configured:false});
    const pending = (await db.list("access")).filter(row => row.Reviewer && (!row.Decision || row.Decision === "Pending"));
    res.json({email:await emailOwners(db,pending.map(row=>({owner:row.Reviewer})),notify,"access",origin+"/access")});
  });
  // Starts an access review: one entry per active person for the named system.
  app.post("/api/access/campaign", adminOnly, async (req, res) => {
    const created = await db.withCollectionLock(async store => {
      const entries = campaignEntries(await store.list("people"), await store.list("access"),
        req.body?.System, new Date().toISOString().slice(0, 10));
      if (!entries) return null;
      const campaignId = randomUUID();
      for (const entry of entries) await store.put("access", {...entry,campaignId,revision:randomUUID()});
      await store.put("events", {title:"campaign access",action:"campaign",kind:"access",
        record:singleton,actor:actorOf(req.user),created:entries.length});
      return entries.length;
    });
    if (created === null) return res.sendStatus(400);
    res.json({ created });
  });
  app.post("/api/setup", adminOnly, async (req, res) => {
    const { title, starter, provider, practiceFormat="attestation" } = req.body;
    if (req.body.practice && !["file","attestation"].includes(practiceFormat)) return res.sendStatus(400);
    const approvalCount = req.body.approvalCount ?? (await db.list("company"))[0]?.approvalCount ?? "1";
    if (!["1", "2"].includes(approvalCount)) return res.sendStatus(400);
    if (typeof title !== "string" || !title.trim() || title.length > 200) return res.sendStatus(400);
    if (provider !== (env.SSO_PROVIDER || "local")) return res.sendStatus(400);
    if (checkConfig(env).missing.length) return res.sendStatus(409);
    await check();
    if (starter) {
      await db.withCollectionLock(store => seedControls(store, initialControls));
      if (req.body.practice && !(await db.list("audits")).some(a=>a.practice)) {
        const Control = stableId(initialControls[0].key);
        const Evidence = stableId("practice-evidence");
        const evidence = {Owner:"Practice team", Control, practice:true};
        if (practiceFormat==="file") {
          evidence.title="Practice access review CSV";
          evidence.Description="Synthetic exercise only. Two fictional accounts and their review decisions.";
          const csv="exercise,account,decision\r\nPractice only,Sample A,Keep\r\nPractice only,Sample B,Revoke\r\n";
          await sealFile(ring,evidence,Buffer.from(csv));
        } else {
          evidence.title="Starter access review attestation";
          evidence.Description="Synthetic exercise only. A reviewer compared two sample accounts with a test roster. No live access was checked.";
          await sealStatement(ring, evidence, null, "Practice exercise");
        }
        await evidenceDb(actorOf(req.user)).withCollectionLock(async store=>{
          if (await store.lockRecord("evidence-vault", Evidence) || await store.lockRecord("audits", stableId("practice-audit"))) return;
          await store.put("evidence-vault",evidence,Evidence);
          await logEvidence(store, actorOf(req.user), Evidence, "create");
          await store.put("evidence-mapping",{title:"Practice mapping",Control,Evidence,Rationale:"Synthetic exercise only"},stableId("practice-mapping"));
          await store.put("audits",{title:"Starter audit (practice only)",Control,practice:true,Frequency:"Quarterly","Auditor email":""},stableId("practice-audit"));
        });
      }
      const policies = await db.list("policies");
      for (const p of starterPolicies) {
        const id = stableId("policy:" + p.title);
        if (!policies.some((r) => r.id === id))
          await db.put(
            "policies",
            {
              title: p.title,
              Owner: "",
              "Policy text": p.text.replaceAll("{company}", title.trim()),
              "Review state": "Draft",
              version: 1,
            },
            id,
          );
      }
    }
    await db.put("company", { title: title.trim(), approvalCount }, singleton);
    await db.put("setup", { title: "Setup", completed: new Date().toISOString(), starter: !!starter }, singleton);
    await event(req.user, "setup", "company", singleton);
    await collect(db, {...context(),actor:actorOf(req.user)});
    res.json({ ok: true });
  });
  app.get("/api/file/:id", staffOnly, async (req, res) => {
    const row = (await db.list("evidence-vault")).find((r) => r.id === req.params.id);
    if (!row?.object && !row?.file) return res.sendStatus(404);
    const bytes = row.object ? await download(ring, row.object) : attachment(row);
    return sendEvidence(res, bytes, row, req.query.preview === "1");
  });
  // Keys the API sets itself. The generic form never supplies them, so edits carry them forward.
  const hidden = {
    vendors: ["reviewedAt", ...VENDOR_KEYS],
    risks: RISK_LINK_KEYS,
    controls: ["check", "key", "Last tested"],
    actions: ["risk","access","reminder","control", "expiredObject", "evidence"],
    people: ["source"],
    access: ["campaign","campaignId","roster"],
    auditor: ["priorRequestId","attachment","attachmentRevision","sample","mode","form","evidenceDigest","acceptedBy","acceptedAt","acceptedDigest","comments","resubmittedAt","assignee","Control","withdrawnAt","withdrawnBy","withdrawnReason"],
    "evidence-vault": ["fileBytes","uploadedBy","filename","practice","source","supersedesId","supersededBy","version","previousDigest","versionedAt"],
    audits: ["practice","closedAt","closedBy","engagement","closure","carryForward"],
    policies: ["createdBy","createdAt","submittedAt","submittedBy","returnNote","returnedBy","returnedAt","publishedAt",
      "publishedVersion","lastReviewedAt","lastReviewedBy","renewals","changeNote"],
  };
  const evidenceKind = "evidence-vault";
  const validCadence = row => !row["Cadence days"] || (/^[1-9]\d{0,3}$/.test(row["Cadence days"]) && Number(row["Cadence days"]) <= 3660);
  const validId = id => typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
  const canReadIntegrity = role => ["viewer","auditor","owner","editor","admin"].includes(role);
  const integrityRead = (req,res,next) => {
    if (req.query.evidenceId !== undefined && !validId(req.query.evidenceId)) return res.sendStatus(400);
    res.set("Cache-Control","private, no-store");
    next();
  };
  app.get("/api/evidence/integrity", integrityRead, async (req,res) => {
    if (!canReadIntegrity(req.user.role)) return res.sendStatus(403);
    res.json(await tx(c => listEvidenceIntegrity(c,tenant,req.query.evidenceId)));
  });
  app.get("/api/evidence/integrity/anchor", integrityRead, async (req,res) => {
    if (!canReadIntegrity(req.user.role)) return res.sendStatus(403);
    res.json(await tx(c => getAnchorSummary(c,tenant)));
  });
  app.post("/api/evidence/integrity/verify", integrityRead, async (req,res) => {
    if (!canReadIntegrity(req.user.role)) return res.sendStatus(403);
    const {evidenceId,expectedHeadHash,verifyFiles} = req.body ?? {};
    if ((evidenceId !== undefined && !validId(evidenceId)) ||
        (verifyFiles !== undefined && typeof verifyFiles !== "boolean") ||
        (expectedHeadHash !== undefined && (typeof expectedHeadHash !== "string" ||
          !/^[a-f0-9]{64}$/i.test(expectedHeadHash.trim())))) return res.sendStatus(400);
    const loadFileBytes = async row => {
      if (!validId(row.metadata.objectId)) return null;
      try { return await download(ring,row.metadata.objectId); }
      catch (error) {
        if (error.name === "NoSuchKey" || error.message === "Invalid sealed value" || error.code === "ERR_OSSL_BAD_DECRYPT" ||
            error.message === "Unsupported state or unable to authenticate data") return null;
        throw error;
      }
    };
    // Release the database connection before downloading historical objects.
    const reader = {query:(sql,values) => tx(c => c.query(sql,values))};
    res.json(await verifyEvidenceChain(reader,tenant,{evidenceId,expectedHeadHash,verifyFiles,loadFileBytes}));
  });
  app.post("/api/evidence/:id/signoff", async (req,res) => {
    if (!["admin","editor","owner"].includes(req.user.role)) return res.sendStatus(403);
    const {captureId,decision,note = ""} = req.body ?? {};
    const evidenceId = req.params.id;
    if (!validId(evidenceId) || (captureId !== undefined && !validId(captureId)) ||
        !["approved","rejected","needs_revision"].includes(decision) ||
        typeof note !== "string" || note.length > 4000 || note.includes("\0")) return res.sendStatus(400);
    const result = await tx(async c => {
      const store = repository(ring,fn => fn(c));
      if (!await store.lockRecord(evidenceKind,evidenceId)) return {status:404};
      const actorName = actorOf(req.user);
      const record = await appendSignoffRecord(c,store,{tenant,evidenceId,captureId,decision,note,
        actorId:req.user.id || actorName,actorName});
      return record ? {record} : {status:409};
    });
    if (result.status) return res.sendStatus(result.status);
    res.status(201).json(result);
  });
  app.get("/api/evidence/integrity/export", integrityRead, async (req,res) => {
    if (!canReadIntegrity(req.user.role)) return res.sendStatus(403);
    const {format = "json",evidenceId} = req.query;
    if (!["json","csv"].includes(format)) return res.sendStatus(400);
    const bundle = await tx(c => exportAuditorBundle(c,tenant,evidenceId));
    res.attachment("cisokit-evidence-chain."+format);
    if (format === "csv") return res.type("text/csv").send(formatAuditorCsv(bundle.records));
    res.json(bundle);
  });

  const logEvidence = (store, actor, record, action, details = {}) =>
    store.put("events", {title:action+" evidence-vault", action, kind:evidenceKind, record, actor, ...details});

  async function addLink(store, file, Control, Rationale = "") {
    const mapping = {title:file.title, Evidence:file.id, Control, Rationale};
    if (!file.object) await sealReceipt(mapping, file);
    await store.put("evidence-mapping", mapping);
  }
  async function sealReceipt(mapping, file) {
    mapping.recordedAt = new Date().toISOString();
    mapping.evidenceTitle = file.title;
    mapping.object = randomUUID();
    const receipt = mappingReceipt(mapping, file, mapping.recordedAt);
    await upload(ring, mapping.object, Buffer.from(JSON.stringify(receipt)));
  }
  async function removeWithHistory(store, kind, previous) {
    await store.put("history", {kind, previous});
    await store.removeRecord(kind, previous.id);
  }
  async function validLinks(body) {
    if (body.links === undefined) return true;
    const controls = new Set((await db.list("controls")).map(row => row.id));
    return Array.isArray(body.links) && new Set(body.links).size === body.links.length && body.links.length <= controls.size && body.links.every(id => controls.has(id));
  }
  // A stale or incomplete mapping list must never silently remove a newer link.
  async function matchesSnapshot(store, file, body) {
    if (body.expectedRevision !== undefined && body.expectedRevision !== (file.revision ?? "")) return false;
    if (body.expectedUpdated !== undefined && Date.parse(body.expectedUpdated) !== new Date(file.updated).getTime()) return false;
    if (body.expectedLinks === undefined) return true;
    const actual = (await store.list("evidence-mapping")).filter(m => m.Evidence === file.id).map(m => m.Control);
    if (!Array.isArray(body.expectedLinks) || actual.length !== body.expectedLinks.length) return false;
    const expected = body.expectedLinks.slice().sort();
    return actual.sort().every((value,index) => value === expected[index]);
  }
  async function syncLinks(store, file, links, sourceId = file.id) {
    const existing = (await store.list("evidence-mapping")).filter(m => m.Evidence === sourceId);
    const wanted = new Set(links ?? existing.map(m => m.Control));
    for (const mapping of existing) {
      if (!wanted.has(mapping.Control)) {
        if (sourceId === file.id) await removeWithHistory(store, "evidence-mapping", mapping);
      } else if (sourceId !== file.id) {
        await addLink(store, file, mapping.Control, mapping.Rationale);
      }
    }
    for (const control of wanted)
      if (control !== file.Control && !existing.some(m => m.Control === control)) await addLink(store, file, control);
  }

  app.post("/api/evidence/zip", staffOnly, async (req, res) => {
    if (!can(req.user.role, "read", evidenceKind)) return res.sendStatus(403);
    const {ids} = req.body ?? {};
    if (!Array.isArray(ids) || !ids.length || !ids.every(validId)) return res.sendStatus(400);
    if (ids.length > 500) return res.sendStatus(413);
    // Resolve every object from this tenant's vault before reading any bytes.
    const vault = new Map((await db.list(evidenceKind)).filter(f => !f.supersededBy).map(f => [f.id, f]));
    const selected = [...new Set(ids)].map(id => vault.get(id));
    if (selected.some(file => !file)) return res.sendStatus(404);
    const entries = Object.create(null), manifest = [];
    let total = 0;
    for (const file of selected) {
      if (!file.object && !file.file) continue;
      const bytes = file.object ? await download(ring, file.object) : attachment(file);
      if (!bytes) return res.sendStatus(409);
      total += bytes.length;
      if (total > 32 * 1024 * 1024) return res.sendStatus(413);
      const sha256 = digest(bytes).toString("hex");
      if (file.digest && sha256 !== file.digest) return res.sendStatus(409);
      const filename = file.form === "attestation" ? file.title + ".json" : file.filename || file.title;
      const name = safeName(String(manifest.length + 1).padStart(3, "0") + "-" + safeName(filename)).replace(/\.+$/, "");
      entries[name] = bytes;
      manifest.push({id:file.id, name, bytes:bytes.length, sha256});
    }
    if (!manifest.length) return res.sendStatus(422);
    entries["manifest.json"] = JSON.stringify(manifest, null, 2);
    const zip = writeZip(entries);
    await logEvidence(db, actorOf(req.user), manifest[0].id, "download-zip", {records:manifest.map(f => f.id), bytes:total});
    res.set("Cache-Control", "no-store").type("application/zip").attachment("evidence.zip").send(zip);
  });

  app.post("/api/evidence/bulk", staffOnly, async (req, res) => {
    if (!can(req.user.role, "write", evidenceKind)) return res.sendStatus(403);
    const {ids, action, Owner, Control, expected} = req.body ?? {};
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || !["delete","reassign","link","archive","unarchive"].includes(action)) return res.sendStatus(400);
    if (action === "reassign" && (typeof Owner !== "string" || !Owner.trim() || Owner.length > 16000)) return res.sendStatus(400);
    if (action === "link" && !(await db.list("controls")).some(c => c.id === Control)) return res.sendStatus(400);
    const actor = actorOf(req.user);
    const results = [];
    const seen = new Set();
    for (const id of ids) {
      if (!validId(id) || seen.has(id)) {
        results.push({id:validId(id) ? id : null, status:"invalid"});
        continue;
      }
      seen.add(id);
      try {
        // Each decision and its audit event commit together, independently of other items.
        const status = await evidenceDb(actor).transaction(async store => {
          const file = await store.lockRecord(evidenceKind, id, true);
          if (!file) return "missing";
          if (file.supersededBy || await evidenceLocked(store, evidenceKind, file)) {
            await logEvidence(store, actor, id, action+"-skipped", {reason:"locked",outcome:"skipped"});
            return "locked";
          }
          if (expected !== undefined) {
            const snapshot = expected?.[id];
            if (!snapshot || snapshot.locked || snapshot.revision !== (file.revision ?? "") ||
                Date.parse(snapshot.updated) !== new Date(file.updated).getTime()) return "changed";
          }
          if (action === "archive" || action === "unarchive") {
            if (!!file.archivedAt === (action === "archive")) return "unchanged";
            const {id:record, updated, ...data} = file;
            if (action === "archive") data.archivedAt = new Date().toISOString();
            else delete data.archivedAt;
            // Moving a record must never renew its freshness or replace the sealed bytes.
            if (file.object) data.uploadedAt ??= updated;
            data.revision = randomUUID();
            await store.put("history", {kind:evidenceKind, previous:file});
            await store.put(evidenceKind, data, record);
          } else if (file.archivedAt) return "changed";
          else if (action === "reassign") {
            if (file.Owner === Owner.trim()) return "unchanged";
            const {id:record, updated, ...data} = file;
            data.Owner = Owner.trim();
            data.revision = randomUUID();
            if (file.object) data.uploadedAt ??= file.updated;
            if (file.form === "attestation") {
              await sealStatement(ring, data, file, actor);
              data.uploadedBy = actor;
              await logEvidence(store, actor, id, "version");
            }
            await store.put("history", {kind:evidenceKind, previous:file});
            await store.put(evidenceKind, data, record);
          } else {
            const mappings = (await store.list("evidence-mapping")).filter(m => m.Evidence === id);
            if (action === "link") {
              if (file.Control === Control || mappings.some(m => m.Control === Control)) return "unchanged";
              await addLink(store, file, Control);
            } else {
              for (const mapping of mappings) await removeWithHistory(store, "evidence-mapping", mapping);
              await removeWithHistory(store, evidenceKind, file);
            }
          }
          await logEvidence(store, actor, id, action, action === "link" ? {Control} : {});
          return "saved";
        });
        results.push({id, status});
      } catch {
        results.push({id, status:"failed"});
      }
    }
    res.json({results});
  });

  app.post("/api/data/evidence-vault", staffOnly, receiveEvidence);
  app.post("/api/evidence/:id/version", staffOnly, receiveEvidence, async (req, res) => {
    if (!can(req.user.role, "write", "evidence-vault")) return res.sendStatus(403);
    const body = req.body ?? {};
    const bytes = body.file === undefined ? undefined : attachment(body);
    if (!validId(req.params.id) || bytes === null || !await validLinks(body)) return res.sendStatus(400);
    if (!bytes && !["title","links",...sections[evidenceKind].slice(1)].some(field => Object.hasOwn(body,field))) return res.sendStatus(400);
    if (body.Control && !(await db.list("controls")).some(c => c.id === body.Control)) return res.sendStatus(400);
    const result = await evidenceDb(actorOf(req.user)).transaction(async store => {
      const original = await store.lockRecord("evidence-vault", req.params.id, true);
      if (!original) return {status:404};
      if (!await matchesSnapshot(store, original, body)) return {status:409};
      const all = await store.list("evidence-vault");
      if (original.archivedAt || original.supersededBy || all.some(row => row.supersedesId === original.id)) return {status:409};
      const history = await store.list("history");
      const version = Math.max(Number(original.version) || 1, versionsFor(original, history).length) + 1;
      const data = {revision:randomUUID(), practice:original.practice, source:original.source,
        supersedesId:original.id, version, previousDigest:original.digest || null, versionedAt:new Date().toISOString()};
      for (const field of ["title", ...sections[evidenceKind].slice(1)]) {
        const value = body[field] ?? original[field] ?? "";
        if (typeof value !== "string" || value.length > 16000) return {status:400};
        data[field] = value.trim();
      }
      if (!data.title || !validCadence(data)) return {status:400};
      const actor = actorOf(req.user);
      if (bytes) {
        await sealFile(ring, data, bytes);
        data.filename = body.filename || data.title;
        data.uploadedBy = actor;
      } else if ((original.form === "attestation" || body.form === "attestation") && !sameStatement(original, data)) {
        if (!data.Description || (original.object && original.form !== "attestation")) return {status:400};
        await sealStatement(ring, data, null, actor);
        data.uploadedBy = actor;
      } else if (original.object || original.file) {
        // A metadata revision must not reset freshness or change who supplied the bytes.
        const content = original.object ? await download(ring, original.object) : attachment(original);
        if (!content) return {status:409};
        if (original.digest && digest(content).toString("hex") !== original.digest) return {status:409};
        await sealFile(ring, data, content);
        data.form = original.form || "file";
        data.filename = original.filename;
        data.uploadedAt = original.uploadedAt || original.updated;
        data.uploadedBy = original.uploadedBy;
      }
      const id = await store.put("evidence-vault", data);
      await syncLinks(store, {...data,id}, body.links, original.id);
      await store.put("history", {kind:"evidence-vault", previous:original});
      for (const prior of [original, ...history.filter(h => h.kind === "evidence-vault" && h.previous?.id === original.id).map(h => h.previous)])
        await store.put("history", {kind:"evidence-vault", previous:{...prior, id}});
      const {id: oldId, updated, ...oldData} = original;
      await store.put("evidence-vault", {...oldData, supersededBy:id}, oldId);
      await logEvidence(store, actor, id, "version", {supersedesId:original.id, version});
      await logEvidence(store, actor, id, bytes ? "replace" : "update");
      return {status:200, id, version, digest:data.digest, supersedesId:original.id};
    });
    const {status, ...payload} = result;
    res.status(status).json(payload);
  });
  const guardPolish = mountAI(app, {db, env, actorOf});
  const runKind = "questionnaire-runs";
  // Staff includes viewers. Require vendor write access for all drafts and exports.
  const vendorWriter = (req, res, next) =>
    can(req.user.role, "write", "vendors") ? next() : res.sendStatus(403);
  mountCollaboration(app,{db,staffOnly,vendorWriter,actorOf,origin,linkOriginReady});
  app.get("/api/questionnaires", staffOnly, vendorWriter, async (req, res) => {
    const runs = (await db.list(runKind)).map(summarizeRun);
    res.json({packs:packMetadata, runs, modelConfigured:polishStatus(env).enabled});
  });
  // Creation and generation are atomic. A new run never overwrites earlier sign-offs.
  app.post("/api/questionnaires", staffOnly, vendorWriter, async (req, res) => {
    const pack = packs.find(p => p.id === req.body?.packId);
    let questions;
    try {
      if (pack && req.body.csv === undefined) questions = pack.questions;
      else if (req.body?.packId === undefined) questions = importQuestions(req.body?.csv);
      else return res.sendStatus(400);
    } catch (error) {
      return res.status(error instanceof RangeError ? 413 : 400).json({code:"invalid-questionnaire",message:error.message,
        fix:{href:"/vendors",label:"Check the CSV"}});
    }
    const [controls, working, evidence, mappings, versions] = await Promise.all(
      ["controls","policies","evidence-vault","evidence-mapping","policy-versions"].map(kind => db.list(kind)));
    const policies = effectivePolicies(working, versions);
    const now = Date.now();
    const name = req.body?.title ?? "";
    if (typeof name !== "string" || name.length > 160 || /[\x00-\x1f\ud800-\udfff]/u.test(name)) return res.sendStatus(400);
    const run = {title:name.trim() || pack?.title || "Customer CSV", createdAt:new Date(now).toISOString(), revision:1,
      rows:draftQuestions(questions, {controls, policies, evidence, mappings}, now)};
    const id = await db.put(runKind, run);
    res.json({...run,id});
  });
  app.use("/api/questionnaires/:id", (req,res,next) =>
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(req.params.id) ? next() : res.sendStatus(400));
  app.get("/api/questionnaires/:id", staffOnly, vendorWriter, async (req,res) => {
    const run = await db.lockRecord(runKind,req.params.id);
    if (!run) return res.sendStatus(404);
    res.json(run);
  });
  app.post("/api/questionnaires/:id/:action", guardPolish, staffOnly, vendorWriter, async (req,res) => {
    const {id,action} = req.params;
    const {index,revision,reply} = req.body || {};
    const reject = async code => {
      if (action !== "polish") return res.sendStatus(code);
      await req.auditAI("failed");
      return res.status(code).json({advisory, message:"Cannot polish this draft."});
    };
    if (!Number.isSafeInteger(index) || index < 0 || index >= 5000 ||
        !Number.isSafeInteger(revision) || revision < 1 || !["edit","approve","polish"].includes(action)) return reject(400);
    if (action === "edit" && (typeof reply !== "string" || !reply.trim() ||
        reply.length > 16000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]/u.test(reply))) return res.sendStatus(400);
    let polished, polishAccepted;
    if (action === "polish") {
      if (!polishStatus(env).enabled) {
        await req.auditAI("disabled");
        return res.status(404).json({advisory, message:"Questionnaire polish is disabled."});
      }
      // Do not hold a transaction during inference. Recheck the revision under lock.
      const run = await db.lockRecord(runKind,id);
      if (!run?.rows[index]) return reject(404);
      // The model never sees manual edits, so it cannot safely rewrite them.
      if (run.revision !== revision || run.rows[index].state !== "Drafted" || run.rows[index].edited) return reject(409);
      polishAccepted = false;
      polished = await polishDraft(run.rows[index],env, () => { polishAccepted = true; });
    }
    const result = await db.transaction(async store => {
      const run = await store.lockRecord(runKind,id);
      const row = run?.rows[index];
      if (!row) return 404;
      if (revision !== run.revision) return 409;
      if (action === "polish" && polished === row.reply) return run;
      // Human sign-off applies only to the reviewed text. Never accept reviewer fields from clients.
      if (action === "approve") {
        if (row.state !== "Drafted") return 409;
        Object.assign(row,{state:"Approved", reviewer:actorOf(req.user), approvedAt:new Date().toISOString()});
      } else {
        row.reply = action === "edit" ? reply : polished;
        if (action === "edit") row.edited = true;
        row.state = "Drafted";
        delete row.reviewer;
        delete row.approvedAt;
        delete row.library;
      }
      run.revision++;
      const {id:record,updated,...data} = run;
      await store.put(runKind,data,record);
      await store.put("events",{title:action+" questionnaire reply",action,kind:runKind,record,index,actor:actorOf(req.user)});
      return run;
    });
    if (typeof result === "number") return reject(result);
    if (action === "polish") await req.auditAI(polishAccepted ? "ok" : "failed");
    res.json(action === "polish" ? {...result, advisory, polishAccepted} : result);
  });
  app.get("/api/questionnaires/:id/export/:format", staffOnly, vendorWriter, async (req,res) => {
    const {id,format} = req.params;
    if (!["csv","md"].includes(format)) return res.sendStatus(400);
    const run = await db.lockRecord(runKind,id);
    if (!run) return res.sendStatus(404);
    res.attachment("approved-replies."+format).send(exportApproved(run.rows,format));
  });

  app.post("/api/vendors/:id/questionnaire", staffOnly, async (req, res) => {
    if (!can(req.user.role, "write", "vendors")) return res.sendStatus(403);
    const id = req.params.id;
    const vendor = (await db.list("vendors")).find(v => v.id === id);
    if (!vendor) return res.sendStatus(404);
    const {updated, id: vendorId, ...data} = vendor;
    if (req.body.updated !== updated.toISOString()) return res.sendStatus(409);
    const rounds = data.rounds ||= [];
    if (req.body.action === "open") {
      if (rounds.length) {
        rounds.at(-1).decision = data.Decision;
        data.Decision = "Pending";
      }
      rounds.push(questionnaireRound(data, questionnaireTemplate));
    }
    else if (req.body.action === "review" && rounds.length) {
      rounds.at(-1).items = reviewItems(rounds.at(-1).items, req.body.items,
        new Set((await db.list("evidence-vault")).map(r => r.id)), actorOf(req.user));
    } else return res.sendStatus(400);
    data.vendorRevision = randomUUID();
    data["Questionnaire status"] = vendorStatus(rounds.at(-1).items, data.Decision);
    if (data["Questionnaire status"]==="Reviewed") data.reviewedAt = new Date().toISOString();
    await tx(async c => {
      const scoped = repository(ring, fn => fn(c));
      const locked = await c.query("SELECT updated FROM records WHERE tenant=current_setting('app.tenant')::uuid AND kind='vendors' AND id=$1 FOR UPDATE", [id]);
      if (locked.rows[0]?.updated.getTime() !== updated.getTime()) throw Error("Concurrent edit");
      await scoped.put("history", {kind:"vendors", previous:vendor});
      await scoped.put("vendors", data, vendorId);
    });
    await event(req.user, req.body.action, "vendors", id);
    res.json({status:data["Questionnaire status"]});
  });
  app.post("/api/risks/:id/accept", adminOnly, async (req,res)=>{
    const actor = actorOf(req.user);
    const status = await db.transaction(async store=>{
      const risk = await store.lockRecord("risks",req.params.id);
      if (!risk) return 404;
      if (!risk.revision || risk.revision !== req.body?.revision || risk.closedAt || acceptanceStatus(risk)!=="Pending") return 409;
      // Separation of duties: the risk owner cannot approve their own acceptance. The local operator may.
      if (!req.user.local && ownsRisk(risk, actor)) return 403;
      const {id,...data} = risk;
      await store.put("history",{kind:"risks", previous:risk});
      await store.put("risks",{...data,revision:randomUUID(),acceptedBy:actor,acceptedAt:new Date().toISOString()},id);
      await store.put("events",{title:"Risk acceptance",kind:"risks",action:"accept",record:id,actor});
      return 200;
    });
    if (status!==200) return res.sendStatus(status);
    res.json({ok:true});
  });
  app.post("/api/data/:kind", async (req, res) => {
    const { kind } = req.params;
    if (!Object.hasOwn(sections, kind)) return res.sendStatus(404);
    if (!can(req.user.role, "write", kind))
      return res.sendStatus(403);
    if (kind === "collection-playbooks") return res.sendStatus(404);
    const data = {};
    for (const field of ["title", ...sections[kind].slice(1)]) {
      const value = (field === "prior_audit_id" ? (req.body.prior_audit_id ?? req.body.priorAuditId) : req.body[field]) ?? "";
      if (typeof value !== "string" || value.length > 16000) return res.sendStatus(400);
      data[field] = value.trim();
    }
    for (const [field, values] of Object.entries(choices))
      if (
        field in data && !(kind === "auditor" && field === "Response") &&
        !values.includes(data[field]) &&
        !(optionalChoices.includes(field) && data[field] === "")
      )
        return res.sendStatus(400);
    if (!data.title) return res.sendStatus(400);
    if (kind === "trust") {
      if (!validDocument(data)) return res.sendStatus(400);
      data.revision=randomUUID();
    }
    if (kind==="audits" && !validPeriod(data)) return res.sendStatus(400);
    if (["risks","policies","vendors"].includes(kind) && data["Review date"] && !validDate(data["Review date"])) return res.sendStatus(400);
    if (kind==="risks" && Boolean(data["Residual likelihood"]) !== Boolean(data["Residual impact"])) return res.sendStatus(400);
    if (kind==="risks" && data.Response==="Mitigate" && !data.Treatment) return res.sendStatus(400);
    if (kind==="risks" && data["Mitigating controls"]) {
      const normalized = mitigatingControls(data["Mitigating controls"], await db.list("controls"));
      if (normalized === null) return res.sendStatus(400);
      data["Mitigating controls"] = normalized;
    }
    if (kind === "auditor" && data.Status === "Accepted") return res.status(403).json({code:"use-accept-route", message:"Use the acceptance action to accept evidence."});
    if (kind === "auditor" && !["Open", "Responded", "Returned"].includes(data.Status)) return res.sendStatus(400);
    if (["auditor","actions"].includes(kind) && data["Due date"] && !validDate(data["Due date"])) return res.sendStatus(400);
    if (kind==="risks") {
      const invalid = validateRisk(data, {id:req.body.id, risks:await db.list("risks"), evidence:await db.list("evidence-vault")});
      if (invalid) return res.status(400).json(invalid);
    }
    if (kind==="risks") data.revision = randomUUID();
    for (const field of ["Residual likelihood", "Residual impact"])
      if (data[field] && !levels.includes(data[field])) return res.sendStatus(400);
    if (kind === "trust-requests") {
      data.Status ||= "Pending";
      if (data.Status !== "Pending" || req.body.id) return res.sendStatus(400);
    }
    if (data["Cadence days"] && !/^[1-9][0-9]{0,3}$/.test(data["Cadence days"])) return res.sendStatus(400);
    for (const [field, target] of Object.entries({
      Control: "controls",
      Audit: "audits",
      Evidence: "evidence-vault",
    })) {
      if (!(field in data) || (!data[field] && ["evidence-vault", "trust"].includes(kind))) continue;
      if (!(await db.list(target)).some((row) => row.id === data[field]))
        return res.sendStatus(400);
    }
    if (kind === "auditor") {
      const audit = (await db.list("audits")).find((r) => r.id === data.Audit);
      if (!audit || audit["Auditor email"] !== data["Auditor email"]) return res.sendStatus(400);
    }
    if (kind === "risks" && (!levels.includes(data.Likelihood) || !levels.includes(data.Impact)))
      return res.sendStatus(400);
    const id = req.body.id || randomUUID();
    const previous = req.body.id && (await db.list(kind)).find((r) => r.id === id);
    if (req.body.id && !previous) return res.sendStatus(404);
    if (kind === "audits" && data.prior_audit_id !== (previous?.prior_audit_id || "")) {
      const audits = await db.list("audits");
      if (data.prior_audit_id && !audits.some(a => a.id === data.prior_audit_id)) return res.sendStatus(404);
      if (!validPriorAudit(id, data.prior_audit_id, audits)) return res.status(400).json({code:"prior-audit-missing"});
    }
    if (kind === "audits" && previous?.closedAt) return res.sendStatus(409);
    if (kind === "evidence-vault" && previous?.archivedAt) return res.sendStatus(409);
    if (kind === "evidence-vault" && previous?.supersededBy) return res.status(409).json({code:"superseded", message:"This is an earlier version. Upload a new version of the current file instead.", fix:{href:"/evidence-vault#"+previous.supersededBy, label:"Open current version"}});
    if (await evidenceLocked(db, kind, previous)) return lockedResponse(res);
    for (const key of hidden[kind] ?? []) if (previous && key in previous) data[key] = previous[key];
    if (kind === "controls" && previous && previous["Test result"] !== data["Test result"]) delete data["Last tested"];
    if (kind === "risks" && previous?.closedAt)
      return res.status(409).json({code:"closed-risk",message:"This risk is closed. Reopen it before editing.",
        fix:{href:"/risks?risk="+id,label:"Open the risk"}});
    if (kind === "risks") carryLifecycle(data, previous);
    if (kind === "actions") stampActionLifecycle(data, previous, actorOf(req.user));
    if (kind === "access") {
      // Editors can record decisions but cannot take over or redefine a review.
      if (previous && !req.user.admin && ["Reviewer","Account","System"].some(key => data[key] !== (previous[key] || "")))
        return res.status(403).json({message:"Only an administrator can change the assigned reviewer, account or system."});
      if (previous && !Object.hasOwn(req.body,"Exception")) data.Exception = previous.Exception || "";
      accessEdit(data, previous);
      const status = editStatus(previous,data,req.user,actorOf(req.user),
        Object.hasOwn(req.body,"expectedRevision") ? req.body.expectedRevision : req.body.revision);
      if (status) return res.sendStatus(status);
    }
    if (kind === "policies" && previous && !Object.hasOwn(req.body,"Review date"))
      data["Review date"] = previous["Review date"] || "";
    // Lifecycle fields added later keep their saved values when an older client leaves them out.
    if (kind === "policies" && previous)
      for (const key of ["Approver","Classification","Policy type","Review frequency"])
        if (!Object.hasOwn(req.body,key)) data[key] = previous[key] || "";
    if (kind === "auditor" && (data.Status !== (previous?.Status || "Open") ||
        data.Response !== (previous?.Response || "") || (previous && data.Audit !== previous.Audit))) return res.sendStatus(409);
    if (kind === "auditor" && previous?.objectId) {
      if (data.Audit !== previous.Audit || data.Sample !== previous.Sample)
        return res.sendStatus(409);
      data.objectId = previous.objectId;
      data.evidenceId = previous.evidenceId;
    }
    if (kind === "vendors") {
      if (!req.user.admin && ((data["Public subprocessor"] || "No") !== (previous?.["Public subprocessor"] || "No") ||
          (previous?.["Public subprocessor"]==="Yes" && previous.title!==data.title))) return res.sendStatus(403);
      data.rounds = previous?.rounds || [];
      for (const key of Object.keys(data).filter(k => k.startsWith("Answer "))) {
        if (data[key] && data[key] !== previous?.[key]) return res.sendStatus(400);
        data[key] = previous?.[key] || "";
      }
      const status = vendorStatus(data.rounds.at(-1)?.items, data.Decision);
      if (data["Questionnaire status"] && data["Questionnaire status"] !== status) return res.sendStatus(400);
      data["Questionnaire status"] = status;
      if (status==="Reviewed" && previous?.["Questionnaire status"]!=="Reviewed")
        data.reviewedAt = new Date().toISOString();
    }
    if (kind === "policies") {
      const changed =
        !previous ||
        previous["Policy text"] !== data["Policy text"] ||
        previous.title !== data.title;
      if (
        data["Review state"] === "Approved" &&
        (!req.user.admin ||
          changed ||
          !data["Policy text"] ||
          !["In review", "Approved"].includes(previous?.["Review state"]))
      )
        return res.sendStatus(403);
      // Separation of duties: an identity provider user cannot approve a version they wrote.
      // The local operator is the single break-glass account and may approve alone.
      if (
        data["Review state"] === "Approved" &&
        previous?.["Review state"] !== "Approved" &&
        !req.user.local &&
        previous?.editedBy === actorOf(req.user)
      )
        return res.sendStatus(403);
      data.version = (previous?.version || 0) + (changed ? 1 : 0);
      data.editedBy = changed ? actorOf(req.user) : previous?.editedBy;
      data.approvals = changed || data["Review state"] === "Draft" ? [] : previous.approvals || [];
      if (data["Review state"] === "Approved") {
        const required = Number((await db.list("company"))[0]?.approvalCount || 1);
        if (previous["Review state"] === "Approved") data.approvedBy = previous.approvedBy;
        else Object.assign(data, approvalState(previous, actorOf(req.user), required, req.user.local));
      }
      stampPolicy(data, previous, req.user.local);
      data.revision = randomUUID();
    }
    let pendingFile;
    if (kind === "evidence-vault") {
      data.revision = randomUUID();
      for (const key of ["Tags","Cadence days"])
        if (previous && !(key in req.body)) data[key] = previous[key] || "";
      if (!validCadence(data) || !await validLinks(req.body)) return res.sendStatus(400);
      data.object = previous?.object;
      data.digest = previous?.digest;
      if (data.object) data.form = previous.form || "file";
      if (data.object) data.uploadedAt = previous.uploadedAt || previous.updated;
      if (req.body.file !== undefined) {
        const bytes = attachment(req.body);
        if (!bytes) return res.sendStatus(400);
        pendingFile = bytes;
        data.filename = req.body.filename || data.title;
        data.uploadedBy = actorOf(req.user);
      } else if (previous?.file && !previous.object) {
        pendingFile = attachment(previous);
        if (!pendingFile) return res.sendStatus(409);
      } else if (req.body.form === "attestation" || previous?.form === "attestation") {
        if (!data.Description || req.body.form !== "attestation" || data.form === "file")
          return res.status(400).json({code:"invalid-attestation",message:"Confirm a written description or upload a file.",fix:{href:"/evidence-vault",label:"Review evidence"}});
        await sealStatement(ring, data, previous, actorOf(req.user));
        if (data.object !== previous?.object) data.uploadedBy = actorOf(req.user);
      }
    }
    if (kind === "evidence-mapping") {
      data.revision = randomUUID();
      const evidence = (await db.list("evidence-vault")).find(row=>row.id===data.Evidence);
      if (!evidence) return res.sendStatus(400);
      if (!evidence.object) await sealReceipt(data, evidence);
    }
    const saved = await tx(async c => {
      const scoped = repository(ring, fn => fn(c));
      // Match bulk access edits in interactivity.mjs by taking the tenant lock before the row lock.
      if (kind === "trust" && previous) {
        const current=await scoped.lockRecord(kind,id);
        if (!current || (current.revision ?? null)!==(req.body.expectedRevision ?? null)) return false;
      }
      if (kind === "access") await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1))", [tenant]);
      if (kind === "access" && frozen(await scoped.list("access"),previous,data)) return false;
      if (kind === "audits" && data.prior_audit_id !== (previous?.prior_audit_id || "")) {
        await c.query("SELECT pg_advisory_xact_lock(hashtext(current_setting('app.tenant')), hashtext('audit-links'))");
        if (!validPriorAudit(id, data.prior_audit_id, await scoped.list("audits"))) return false;
      }
      if (previous && ["access","auditor"].includes(kind)) {
        const current = await scoped.lockRecord(kind,id);
        if (!current || current.revision !== previous.revision || current.Status !== previous.Status || current.attachmentRevision !== previous.attachmentRevision ||
            current.comments?.length !== previous.comments?.length || current.attestation?.at !== previous.attestation?.at ||
            current.reconciliation?.at !== previous.reconciliation?.at) return false;
      }
      if (kind === "auditor") {
        const audit = await scoped.lockRecord("audits", data.Audit);
        if (!audit || audit.closedAt || audit["Auditor email"] !== data["Auditor email"]) return false;
      }
      if (kind === "auditor" && (previous?.evidenceId || data.evidenceId)) {
        await scoped.lockRecord("evidence-vault", previous?.evidenceId || data.evidenceId);
      }
      if (kind === "evidence-mapping") {
        for (const evidenceId of [...new Set([data.Evidence, previous?.Evidence].filter(Boolean))].sort()) {
          const evidence = await scoped.lockRecord("evidence-vault", evidenceId);
          if (!evidence || evidence.archivedAt || evidence.supersededBy || await evidenceLocked(scoped, "evidence-vault", evidence)) return false;
          if (evidenceId === data.Evidence && !evidence.object && !data.object) return false;
        }
      }
      if (previous) {
        if (kind === "evidence-mapping") {
          const current = await scoped.lockRecord(kind,id);
          if (!current || current.Evidence !== previous.Evidence || current.revision !== previous.revision) return false;
        } else if (kind==="risks") {
          // Database timestamps can collapse to the same millisecond in JS.
          // Compare the form and the read snapshot with the locked revision.
          const current = await scoped.lockRecord(kind,id);
          if (!current || current.revision!==previous.revision ||
              (Object.hasOwn(req.body,"expectedRevision") && req.body.expectedRevision!==(current.revision ?? null)))
            return false;
        } else {
          const locked = await c.query("SELECT updated FROM records WHERE tenant=current_setting('app.tenant')::uuid AND kind=$1 AND id=$2 FOR UPDATE", [kind, id]);
          if (locked.rows[0]?.updated.getTime() !== previous.updated.getTime()) return false;
        }
        // Compare the locked scope even when the initial read looked unchanged.
        const audit = kind === "audits" && await scoped.lockRecord(kind,id);
        const changingScope = audit && ["Control","Auditor email","Period end","Period start"].some(key => (audit[key] || "") !== (data[key] || ""));
        if (kind === evidenceKind) {
          const current = await scoped.lockRecord(kind,id,true);
          if (!current || current.revision !== previous.revision || current.supersededBy || !await matchesSnapshot(scoped, current, req.body) ||
              await evidenceLocked(scoped, kind, current)) return false;
        } else if (audit?.closedAt || await evidenceLocked(scoped, kind, previous)) return false;
        if (changingScope && ((await scoped.list("auditor")).some(r => r.Audit === id) ||
            (await scoped.list("audit-samples")).some(s => s.audit === id))) return false;
        await scoped.put("history", { kind, previous });
      }
      if (kind==="risks") await syncTreatment(scoped,id,data,previous,actorOf(req.user));
      if (pendingFile) {
        await sealFile(ring,data,pendingFile);
        if (req.body.file === undefined) data.uploadedAt = previous.uploadedAt || previous.updated;
      }
      await scoped.put(kind, data, id);
      if (kind === "policies") await syncPublication(scoped, {...data, id}, previous, actorOf(req.user));
      if (kind === evidenceKind) {
        if (!previous || sealedContent.has(data)) await capture(c,scoped,id,data,actorOf(req.user));
        if (req.body.links !== undefined) await syncLinks(scoped, {...data,id}, req.body.links);
        if (previous && data.object && previous.object !== data.object) {
          await logEvidence(scoped, actorOf(req.user), id, "version");
          if (previous.object && req.body.file) await logEvidence(scoped, actorOf(req.user), id, "replace");
        }
      }
      if (kind === "access" && (!previous || previous.revision !== data.revision))
        await invalidateReviews(scoped, previous ? [previous, data] : [data], actorOf(req.user));
      const replaced = kind === "access" && await retireRemoval(scoped,previous,data,actorOf(req.user));
      const revocation = kind === "access" && revocationAction(data, replaced ? null : previous);
      if (revocation) {
        const record = await scoped.put("actions", {...revocation, access:id});
        await scoped.put("events", {title:"Access remediation",action:"create",kind:"actions",
          record,access:id,actor:actorOf(req.user)});
      }
      const action = previous ? "update" : "create";
      await scoped.put("events", {title:action+" "+kind, action, kind, record:id, actor:actorOf(req.user)});
      return true;
    });
    if (!saved && kind==="risks")
      return res.status(409).json({code:"stale-risk",message:"This risk changed while you were editing it.",
        fix:{href:"/risks?refresh="+Date.now()+"#"+id,label:"Review the latest risk"}});
    if (!saved) return res.sendStatus(409);
    if (kind==="evidence-vault") return res.json({id,form:data.form,digest:data.digest});
    res.json({ id });
  });
  app.post("/api/reminders/send",adminOnly,rateLimit({windowMs:600000,limit:5,skip:req=>req.body?.sendEmail !== true}));
  mountProgram(app, {db, env, staffOnly, adminOnly, actorOf, notify, origin});
  mountCertification(app, {db,adminOnly,actorOf});
  mountIdentityAdmin(app, {db,env,adminOnly,actorOf});
  mountMachineCredentials(app, {db, adminOnly, actorOf, rateLimit});
  mountCollectionAccess(app, {db, actorOf});
  mountSchedules(app, {db,adminOnly,actorOf,env});
  mountReviews(app, {db: certificationStore(confirmedReviews(evidenceDb())), actorOf, evidenceLocked, readEvidence:id=>download(ring,id), returned:async (control,requester) => {
    const owner = control && (await db.list("controls")).find(row=>row.id===control)?.Owner;
    return emailOwners(db,[{owner:owner || requester}],notify,"returned",origin+"/auditor");
  }});
  mountInteractivity(app, { db, actorOf });
  mountRiskRegister(app, { db, actorOf });
  mountExceptions(app,{db,staffOnly,adminOnly,actorOf});
  mountPolicyLifecycle(app, { db, actorOf });
  mountFrameworks(app, { db, actorOf });
  mountExecutiveOverview(app, { db });
  mountInsurerAdmin(app, { db, adminOnly, actorOf, origin, linkOriginReady });
  mountAuditEngagement(app, { db, actorOf, lockedEvidenceIds, readObject: id => download(ring, id) });
  mountCarryForward(app, { db, adminOnly, actorOf, readObject: id => download(ring, id) });
  mountBulkPbc(app, { db, actorOf, adminOnly });
  mountEvidencePreview(app, { db, readObject: id => download(ring, id) });
  mountVendorExposure(app, { db, actorOf });
  mountBoardReports(app, { db, actorOf });
  mountPortability(app, {db,adminOnly,actorOf,rateLimit,tx:work=>tx(work),repository,ring,getTenant:()=>tenant,event});
  mountConnectorReviews(app, { db:evidenceDb(), adminOnly, actorOf, seal: (row, bytes) => sealFile(ring, row, bytes),
    read: id => download(ring, id) });
  mountTabletop(app, { db, actorOf });
  // Evidence verdicts, policy monitoring, customer keys and owner evidence. See uplift/assurance/registry.mjs.
  mountAssurance(app, { db, env, ring, actorOf, adminOnly, staffOnly, rateLimit, readObject: id => download(ring, id) });
  startAssuranceApiJobs({ db, env, ring, actorOf, readObject: id => download(ring, id) });
  app.use(async (err, req, res, next) => {
    log("rejected");
    if (req.auditAI) {
      if (!req.aiAudited) await req.auditAI("failed").catch(() => log("failed"));
      return res.status(500).json({advisory, message:"AI request failed."});
    }
    const clientError = /^(Invalid archive|Invalid passphrase|Archive limit|Concurrent edit|Expired session|Identity rejected|Invalid ZIP path|Invalid ZIP entry)$/.test(err?.message || '');
    const status = err instanceof GroupOverage ? 403 : clientError ? 400 : Number.isInteger(err?.status) && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status >= 500) req.logError = redact(String(err?.name || "Error") + ": " + String(err?.message || "Server error")).slice(0, 300);
    if (err instanceof GroupOverage)
      return res.status(403).type("text/plain").send("Too many groups in the token. Use app roles or filter groups for this app.");
    // A key lock can be raised before authorization (session lookup is sealed). Return a fixed,
    // structured body the shell can render; the lock reason goes only to the operator log.
    if (err?.name === "KeyLocked") {
      log("failed", console.error, { source: "customer-key", lock: keyLockState().code || "locked" });
      return res.status(423).json({ error: "Customer key unavailable", code: err.scope === "evidence" ? "evidence-key-locked" : "key-locked" });
    }
    res.status(status).json({ error: "Request failed" });
  });
  return app;
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  createApi().then(api=>api.listen(3000, () => log("ready"))).catch((error) => {
    // initialize() names a wrapping key mismatch with fixed text and no key id; show only that text.
    const message = String(error?.message || "");
    log("failed", console.error, /cannot unwrap tenant key version \d+/.test(message) ? { source: "startup", reason: message.slice(0, 200) } : { source: "startup" });
    process.exit(1);
  });
}
