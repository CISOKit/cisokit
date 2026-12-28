/**
 * Scoped machine credentials for scripts that push evidence and control test results.
 * Only a hash of each token is stored. A token never authenticates a session, never
 * reaches the generic record routes and can only call the two ingest routes below.
 */
import { manualDecision } from "./policy-exceptions.mjs";
import express from "express";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { attachment } from "./uplift/evidence-storage/transport.mjs";
import { MAX_FILE_BYTES } from "./attachment.mjs";
import { log } from "./crypto.mjs";

export const credentialKind = "machine-credentials";
export const scopes = ["evidence:write", "tests:write"];
export const MAX_CREDENTIALS = 50;
export const ingestPrefix = "/api/machine/v1/";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const tokenPattern = /^cskm_([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})_([A-Za-z0-9_-]{43})$/;
const sha = value => createHash("sha256").update(value).digest("hex");
const text = (value, max) => typeof value === "string" && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
const day = 86400000;

export function issueToken(id) {
  const token = "cskm_" + id + "_" + randomBytes(32).toString("base64url");
  return {token, hash:sha(token)};
}
// Constant time over equal-length hex digests. A missing record still costs one comparison.
export function matches(token, hash) {
  const expected = Buffer.from(typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash) ? hash : "0".repeat(64), "hex");
  return timingSafeEqual(Buffer.from(sha(token), "hex"), expected) && expected.some(b => b !== 0);
}
export const ingestPath = req => req.path.toLowerCase().startsWith(ingestPrefix);
const actorFor = credential => "Machine credential: " + credential.title;
// Fields an administrator may read. The hash never leaves the server.
export function view(row, now = Date.now()) {
  const state = row.revokedAt ? "Revoked" : Date.parse(row.expiresAt) <= now ? "Expired" : "Active";
  return {id:row.id, title:row.title, scopes:row.scopes, controls:row.controls, state, fingerprint:row.hash?.slice(0,12) ?? null,
    createdAt:row.createdAt, createdBy:row.createdBy, expiresAt:row.expiresAt, rotatedAt:row.rotatedAt ?? null,
    revokedAt:row.revokedAt ?? null, revokedBy:row.revokedBy ?? null, lastUsedAt:row.lastUsedAt ?? null};
}

function validRequest(body, controls) {
  const {title, scopes:requested, expiresInDays, controls:allowed = []} = body ?? {};
  if (!text(title, 80) || !title.trim() || /[\r\n\t]/.test(title) || !Array.isArray(requested) || !requested.length ||
      requested.length > scopes.length || new Set(requested).size !== requested.length ||
      !requested.every(s => scopes.includes(s)) || !Number.isSafeInteger(expiresInDays) ||
      expiresInDays < 1 || expiresInDays > 365 || !Array.isArray(allowed) || allowed.length > 200 ||
      new Set(allowed).size !== allowed.length || !allowed.every(id => typeof id === "string" && uuid.test(id)) ||
      !allowed.every(id => controls.some(c => c.id === id))) return null;
  return {title:title.trim(), scopes:[...requested].sort(), controls:[...allowed].sort(), expiresInDays};
}

// Administration. Mounted after the session gate; every route is admin only.
export function mountMachineCredentials(app, {db, adminOnly, actorOf, rateLimit}) {
  const limit = rateLimit({windowMs:60000, limit:20});
  app.get("/api/machine-credentials", adminOnly, async (_req, res) => {
    const now = Date.now();
    res.json((await db.list(credentialKind)).map(row => view(row, now)));
  });
  app.post("/api/machine-credentials", adminOnly, limit, async (req, res) => {
    const request = validRequest(req.body, await db.list("controls"));
    if (!request) return res.sendStatus(400);
    const actor = actorOf(req.user);
    const result = await db.transaction(async store => {
      await store.lockOperator?.();
      const existing = (await store.list(credentialKind)).filter(row => !row.revokedAt);
      if (existing.length >= MAX_CREDENTIALS) return null;
      const id = randomUUID(), now = new Date();
      const {token, hash} = issueToken(id);
      const {expiresInDays, ...fields} = request;
      await store.put(credentialKind, {...fields, hash, createdAt:now.toISOString(), createdBy:actor,
        expiresAt:new Date(now.getTime() + expiresInDays * day).toISOString()}, id);
      await store.put("events", {title:"Machine credential created", action:"create", kind:credentialKind,
        record:id, actor, scopes:fields.scopes, controls:fields.controls.length, expiresInDays});
      return {id, token};
    });
    if (!result) return res.sendStatus(409);
    res.set("Cache-Control","no-store").json({...view({...(await db.lockRecord(credentialKind, result.id)), id:result.id}), token:result.token});
  });
  for (const action of ["rotate", "revoke"]) {
    app.post("/api/machine-credentials/:id/" + action, adminOnly, limit, async (req, res) => {
      const {id} = req.params;
      if (!uuid.test(id)) return res.sendStatus(400);
      const days = req.body?.expiresInDays;
      if (action === "rotate" && days !== undefined && (!Number.isSafeInteger(days) || days < 1 || days > 365))
        return res.sendStatus(400);
      const actor = actorOf(req.user);
      const outcome = await db.transaction(async store => {
        const current = await store.lockRecord(credentialKind, id);
        if (!current) return 404;
        if (current.revokedAt) return 409;
        const {id:_, updated, hint, ...data} = current;
        const now = new Date();
        if (action === "revoke") {
          await store.put(credentialKind, {...data, hash:null, revokedAt:now.toISOString(), revokedBy:actor}, id);
          await store.put("events", {title:"Machine credential revoked", action:"revoke", kind:credentialKind, record:id, actor});
          return {};
        }
        // Rotation replaces the hash in the same row, so the previous token stops working at commit.
        const {token, hash} = issueToken(id);
        const remaining = Math.ceil((Date.parse(current.expiresAt) - now.getTime()) / day);
        const lifetime = days ?? Math.min(365, Math.max(1, remaining));
        await store.put(credentialKind, {...data, hash, rotatedAt:now.toISOString(), rotatedBy:actor,
          expiresAt:new Date(now.getTime() + lifetime * day).toISOString()}, id);
        await store.put("events", {title:"Machine credential rotated", action:"rotate", kind:credentialKind, record:id, actor});
        return {token};
      });
      if (typeof outcome === "number") return res.sendStatus(outcome);
      res.set("Cache-Control","no-store").json({...view({...(await db.lockRecord(credentialKind, id)), id}), ...outcome});
    });
  }
}

const reject = (req, res, status) => {
  req.aggregateAction = "auth.machine.failure";
  log("denied");
  return res.status(status).json({code:status === 403 ? "forbidden" : "unauthorized",
    message:status === 403 ? "This credential cannot perform this action." : "A valid machine credential is required."});
};

// Bearer authentication, before any body is read. Query string tokens are refused so
// they never land in proxy logs.
function authenticate(db, scope) {
  return async (req, res, next) => {
    if (req.originalUrl.includes("?")) return reject(req, res, 400);
    const header = req.get("authorization") || "";
    const match = /^Bearer ([^\s]{1,200})$/.exec(header);
    const parsed = match && tokenPattern.exec(match[1]);
    const row = parsed ? await db.lockRecord(credentialKind, parsed[1]) : null;
    const valid = matches(parsed ? match[1] : "", row?.hash);
    if (!parsed || !row || !valid || row.revokedAt || !(Date.parse(row.expiresAt) > Date.now())) return reject(req, res, 401);
    if (!row.scopes?.includes(scope)) return reject(req, res, 403);
    req.machine = {id:parsed[1], title:row.title, scopes:row.scopes, controls:row.controls ?? [], hash:row.hash};
    req.logActor = {email:null, role:"machine"};
    next();
  };
}

const metadataLimit = 64 * 1024;
const binary = express.raw({type:"application/octet-stream", inflate:false, limit:MAX_FILE_BYTES + metadataLimit});
const json = express.json({inflate:false, limit:"16kb", type:"application/json"});
// Same framing as the vault route: one JSON metadata line, then the original bytes.
function evidenceBody(req, res, next) {
  if (!req.is("application/octet-stream")) return res.sendStatus(415);
  binary(req, res, error => {
    if (error) return res.sendStatus(error.status === 413 ? 413 : 400);
    const raw = req.body;
    if (!Buffer.isBuffer(raw)) return res.sendStatus(400);
    const end = raw.indexOf(10);
    if (end < 1 || end >= metadataLimit) return res.sendStatus(400);
    try {
      const meta = JSON.parse(raw.toString("utf8", 0, end));
      const file = raw.subarray(end + 1);
      if (!meta || typeof meta !== "object" || Array.isArray(meta) || meta.size !== file.length) return res.sendStatus(400);
      if (file.length > MAX_FILE_BYTES) return res.sendStatus(413);
      req.body = {...meta, file};
    } catch { return res.sendStatus(400); }
    next();
  });
}
function testBody(req, res, next) {
  if (!req.is("application/json")) return res.sendStatus(415);
  json(req, res, error => error ? res.sendStatus(error.status === 413 ? 413 : 400) : next());
}
const allowed = (machine, control) => !machine.controls.length || machine.controls.includes(control);

// Ingest. Mounted before the browser origin check and the session gate, because callers are
// scripts without cookies. Nothing here reads or lists workspace records beyond the target.
export function mountMachineIngest(app, {db, seal, rateLimit}) {
  // Per address before authentication, then per credential after it.
  const perAddress = rateLimit({windowMs:60000, limit:60});
  const perCredential = rateLimit({windowMs:60000, limit:30, keyGenerator:req => "machine:" + req.machine.id,
    validate:{keyGeneratorIpFallback:false}});
  const touch = async (store, machine, at) => {
    const current = await store.lockRecord(credentialKind, machine.id);
    // Re-check inside the write transaction so a concurrent revoke or rotation wins.
    if (!current || current.revokedAt || !(Date.parse(current.expiresAt) > Date.now()) || typeof current.hash !== "string" ||
        !/^[a-f0-9]{64}$/.test(current.hash) || !timingSafeEqual(Buffer.from(current.hash,"hex"), Buffer.from(machine.hash,"hex"))) return false;
    const {id, updated, ...data} = current;
    await store.put(credentialKind, {...data, lastUsedAt:at}, machine.id);
    return true;
  };
  app.post(ingestPrefix + "evidence", perAddress, authenticate(db, "evidence:write"), perCredential, evidenceBody, async (req, res) => {
    const {title, Control, Description = "", Owner = "", filename, ["Cadence days"]:cadence = ""} = req.body;
    if (!text(title, 200) || !title.trim() || !text(Control, 36) || !uuid.test(Control) ||
        !text(Description, 2000) || !text(Owner, 200) || !text(filename, 200) || !filename.trim() ||
        !text(cadence, 4) || (cadence && !/^[1-9][0-9]{0,3}$/.test(cadence)) ||
        typeof req.body.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(req.body.sha256)) return res.sendStatus(400);
    if (!allowed(req.machine, Control)) return reject(req, res, 403);
    const bytes = attachment({...req.body, file:req.body.file});
    if (!bytes) return res.sendStatus(400);
    const actor = actorFor(req.machine);
    const outcome = await db.transaction(async store => {
      const control = await store.lockRecord("controls", Control);
      if (!control) return 404;
      if (control.check) return 409;
      const at = new Date().toISOString();
      if (!await touch(store, req.machine, at)) return 401;
      const data = {title:title.trim(), Owner:Owner.trim(), Description:Description.trim(), Control, Tags:"machine",
        "Cadence days":cadence, revision:randomUUID(), filename:filename.trim(), uploadedBy:actor,
        source:"machine", machineCredential:req.machine.id};
      await seal(data, bytes);
      const id = await store.put("evidence-vault", data);
      await store.put("events", {title:"Machine evidence push", action:"create", kind:"evidence-vault", record:id,
        actor, actorRole:"machine", credential:req.machine.id, digest:data.digest, at});
      return {id, digest:data.digest};
    });
    if (outcome === 401) return reject(req, res, 401);
    if (typeof outcome === "number") return res.sendStatus(outcome);
    res.status(201).json(outcome);
  });
  app.post(ingestPrefix + "controls/:id/test", perAddress, authenticate(db, "tests:write"), perCredential, testBody, async (req, res) => {
    const {id} = req.params;
    const {result, note, evidenceId} = req.body ?? {};
    if (!uuid.test(id) || !["Passed", "Failed"].includes(result) || !text(note, 2000) || !note.trim() ||
        (evidenceId !== undefined && evidenceId !== null && evidenceId !== "" && (typeof evidenceId !== "string" || !uuid.test(evidenceId))))
      return res.sendStatus(400);
    if (!allowed(req.machine, id)) return reject(req, res, 403);
    const actor = actorFor(req.machine);
    const outcome = await db.transaction(async store => {
      const control = await store.lockRecord("controls", id);
      if (!control) return 404;
      // Automated checks own their bound controls. A script cannot overwrite a collector result.
      if (control.check) return 409;
      if (evidenceId) {
        const evidence = await store.lockRecord("evidence-vault", evidenceId);
        // Only evidence this same credential pushed, still current, may back its test result.
        if (!evidence || evidence.machineCredential !== req.machine.id || evidence.archivedAt || evidence.supersededBy ||
            evidence.Control !== control.id) return 400;
      }
      const at = new Date().toISOString();
      if (!await touch(store, req.machine, at)) return 401;
      const policy = await manualDecision(store,control,result,actor);
      const test = await store.put("control-tests", {title:control.title + " machine test", control:control.id, result, policy,
        note:note.trim(), ...(evidenceId ? {evidenceId} : {}), source:"machine", recordedBy:actor, recordedAt:at, at,
        machineCredential:req.machine.id});
      const {id:record, updated, ...data} = control;
      await store.put("history", {kind:"controls", previous:control});
      await store.put("controls", {...data, "Test result":result, "Last tested":at}, record);
      await store.put("events", {title:"Machine control test", action:"test", kind:"controls", record, test, result,
        actor, actorRole:"machine", credential:req.machine.id, at});
      return {id:test, at};
    });
    if (outcome === 401) return reject(req, res, 401);
    if (typeof outcome === "number") return res.sendStatus(outcome);
    res.status(201).json(outcome);
  });
  // Every other method or path under the ingest prefix is refused without reading a body.
  app.all(ingestPrefix + "{*rest}", (_req, res) => res.sendStatus(404));
}
