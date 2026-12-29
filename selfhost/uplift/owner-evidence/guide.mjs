/**
 * "How to produce this again" guides for one owner and period.
 *
 * Covers each control whose evidence is missing this year, grounded in last
 * year's artifact, in pages of LIMITS.pageSize controls so every missing
 * control has a reachable guide. The deterministic path works from metadata
 * only and writes "Unknown from the artifact" wherever the metadata cannot
 * say. The AI path runs only through invokeAssurance with the customer's
 * configured provider, for the first LIMITS.aiControls controls of a page.
 *
 * Content boundary: file text, and the body of a written attestation, are
 * sent only when an admin turned on content access. File text only for plain
 * text types, through prepareContent; attestation bodies through prepareText.
 * Both are capped, redacted and fenced. Every read checks the encryption guard
 * and a locked key aborts the whole request with 423 before anything is sent
 * or stored. Metadata fields are redacted with the configured provider key.
 *
 * The model reply passes a strict validator that accepts only the supplied
 * control ids and rejects missing, mistyped or oversized fields. The server
 * period always wins over any period the model writes. Guides are advisory
 * and never change a control, evidence record or request.
 */
import { createHash } from "node:crypto";
import { prepareContent, prepareText, redactContent } from "../../ai-content.mjs";
import { invokeAssurance, readAISettings } from "../../ai-invoke.mjs";
import { aiStatus } from "../../ai-advisor.mjs";
import { assertNotProtected } from "../../encryption-guard.mjs";
import { assuranceKinds } from "../assurance/kinds.mjs";

export const UNKNOWN = "Unknown from the artifact";
export const LIMITS = Object.freeze({ aiControls: 12, contentFiles: 4, contentChars: 1500, steps: 8, visible: 6,
  pitfalls: 6, unknowns: 6, text: 300, source: 120, pageSize: 100 });
/** A fallback caused by a provider failure or budget refusal may be retried after this cooldown. */
export const RETRY_AFTER_MS = 15 * 60 * 1000;
const TEXT_TYPES = new Set(["txt", "csv", "tsv", "log", "json", "md", "markdown"]);
const extensionOf = name => (/\.([a-z0-9]{1,8})$/i.exec(String(name || ""))?.[1] || "").toLowerCase();

const formats = { csv: "a CSV export", tsv: "a tab separated export", json: "a JSON export", log: "a log export",
  txt: "a text file", md: "a Markdown document", markdown: "a Markdown document", pdf: "a PDF report",
  docx: "a Word document", xlsx: "a spreadsheet", png: "a screenshot", jpg: "a screenshot", jpeg: "a screenshot" };
const KNOWN = [["okta", "Okta"], ["entra", "Microsoft Entra ID"], ["azure", "Microsoft Azure"], ["google", "Google Workspace"],
  ["aws", "AWS"], ["github", "GitHub"], ["gitlab", "GitLab"], ["jira", "Jira"], ["intune", "Microsoft Intune"],
  ["jamf", "Jamf"], ["crowdstrike", "CrowdStrike"], ["slack", "Slack"], ["workday", "Workday"]];
const GENERIC_SOURCES = new Set(["manual", "upload", "replay", "connector", "collector", "api", "file", ""]);
const match = text => KNOWN.find(([needle]) => new RegExp("(^|[^a-z])" + needle + "([^a-z]|$)").test(text))?.[1];

/** Infer the producing system from recorded metadata only. Returns UNKNOWN when nothing says. */
export function inferSource(artifact) {
  if (artifact.connector) return artifact.connector;
  const source = String(artifact.source || "").toLowerCase();
  if (!GENERIC_SOURCES.has(source)) return artifact.source;
  const named = match((String(artifact.filename || "") + " " + String(artifact.title || "") + " " + String(artifact.check || "")).toLowerCase());
  if (named) return named;
  return UNKNOWN;
}

/** How last year's artifact was collected, from recorded metadata. */
export function collectionMethod(artifact) {
  if (artifact.method === "connector") return "Collected automatically by the CISOKit " + (artifact.collector || "local") + " collector" +
    (artifact.check ? " (check " + artifact.check + ")" : "");
  if (artifact.method === "attestation" || artifact.form === "attestation") return "A written statement entered in the evidence vault";
  return "Uploaded to the evidence vault by a person";
}

/** Deterministic guide item for one control from metadata. */
export function deterministicItem(row, artifact, periods) {
  const source = inferSource(artifact);
  const method = collectionMethod(artifact);
  const connector = artifact.method === "connector";
  const format = formats[extensionOf(artifact.filename)] || (artifact.form === "attestation" ? "a written attestation" : null);
  const span = periods.current.start + " to " + periods.current.end;
  const unknowns = [];
  if (source === UNKNOWN) unknowns.push("Which system produced the artifact");
  if (!format) unknowns.push("The file format");
  if (!row.testProcedure) unknowns.push("The control test procedure");
  if (!artifact.description) unknowns.push("What the artifact was meant to show");
  const steps = [
    "Open last year's artifact " + (artifact.filename || "for this control") + " from the evidence vault and note what it shows.",
    connector ? "Run the " + (artifact.collector || "same") + " collector from Integrations so it records a fresh result" +
        (artifact.check ? " for check " + artifact.check : "") + "."
      : source === UNKNOWN ? "Confirm with the control owner which system produced it."
      : "Sign in to " + source + " with an account that can produce the same report.",
    "Produce " + (format || "the same kind of artifact") + " that covers " + span + ".",
    "Check that the date range, system name and scope are visible in the file before saving it.",
    "Upload it to the evidence vault and link it to " + row.title + ".",
  ];
  const mustBeVisible = [
    ...(row.testProcedure ? ["What the test procedure asks for: " + row.testProcedure.slice(0, 240)] : []),
    "Dates showing the period " + span,
    source === UNKNOWN ? "The name of the source system" : "The source system name " + source,
  ];
  const pitfalls = ["Uploading last year's file again instead of a fresh export for the new period."];
  if (!artifact.digest) pitfalls.push("Last year's artifact had no recorded digest; upload the file itself, not a link.");
  if (artifact.form === "attestation") pitfalls.push("Last year relied on a written statement; an auditor may ask for a system export instead.");
  if (/needs changes/i.test(artifact.status)) pitfalls.push("Last year's artifact was marked as needing changes; address that review note.");
  if (/outdated/i.test(artifact.status)) pitfalls.push("Last year's review no longer matches the stored version; have the new artifact reviewed.");
  if (!artifact.uploadedBy) pitfalls.push("Uploader was not recorded last year; make sure the new upload is made by a named person.");
  return { controlId: row.controlId, title: row.title, method: "deterministic", collectionMethod: method,
    basedOn: { evidenceId: artifact.evidenceId, filename: artifact.filename || UNKNOWN, date: String(artifact.date || "").slice(0, 10) },
    sourceSystem: source, steps, periodToCover: span, mustBeVisible, pitfalls, unknowns };
}

const ITEM_KEYS = new Set(["controlId", "sourceSystem", "steps", "periodToCover", "mustBeVisible", "pitfalls", "unknowns"]);
const goodText = (value, max) => typeof value === "string" && !!value.trim() && value.length <= max;
/** A list must be present, an array within bounds, and every element a nonempty bounded string. */
const strictList = (value, max, min = 0) => Array.isArray(value) && value.length >= min && value.length <= max &&
  value.every(v => goodText(v, LIMITS.text)) ? value.map(v => v.trim()) : undefined;

/**
 * Strict validator for the model reply. Any unknown control id, unknown field,
 * missing or mistyped field, or oversized list or string rejects the whole reply.
 */
export function validateGuide(reply, suppliedIds) {
  const allowed = new Set(suppliedIds);
  if (!reply || typeof reply !== "object" || Array.isArray(reply) || !Array.isArray(reply.controls) || !reply.controls.length ||
      reply.controls.length > LIMITS.aiControls || Object.keys(reply).some(k => k !== "controls")) return undefined;
  const seen = new Set(), controls = [];
  for (const item of reply.controls) {
    if (!item || typeof item !== "object" || Array.isArray(item) || typeof item.controlId !== "string" ||
        !allowed.has(item.controlId) || seen.has(item.controlId) || Object.keys(item).some(k => !ITEM_KEYS.has(k))) return undefined;
    seen.add(item.controlId);
    const steps = strictList(item.steps, LIMITS.steps, 1);
    const mustBeVisible = strictList(item.mustBeVisible, LIMITS.visible);
    const pitfalls = strictList(item.pitfalls, LIMITS.pitfalls);
    const unknowns = strictList(item.unknowns, LIMITS.unknowns);
    if (!steps || !mustBeVisible || !pitfalls || !unknowns || !goodText(item.sourceSystem, LIMITS.source) ||
        !goodText(item.periodToCover, LIMITS.source)) return undefined;
    controls.push({ controlId: item.controlId, sourceSystem: item.sourceSystem.trim(), steps, mustBeVisible, pitfalls, unknowns });
  }
  return { controls };
}

/** Bounded, uuid-shaped record id for an owner group, period and page. Page 0 keeps the original id. */
export function guideId(groupId, periodKey, page = 0) {
  const h = createHash("sha256").update(groupId + "|" + periodKey + (page ? "|page-" + page : "")).digest("hex");
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-5" + h.slice(13, 16) + "-8" + h.slice(17, 20) + "-" + h.slice(20, 32);
}

/** Rows of one page and the page count. */
export function pageOf(rows, page) {
  const pages = Math.max(1, Math.ceil(rows.length / LIMITS.pageSize));
  return { pages, rows: rows.slice(page * LIMITS.pageSize, (page + 1) * LIMITS.pageSize) };
}

const ARTIFACT_FIELDS = ["evidenceId", "object", "digest", "version", "form", "method", "date", "filename", "title", "description",
  "source", "collector", "check", "connector", "fileBytes", "uploadedBy", "status"];
/** Canonical hash of every input either guide path uses, plus provider, model and content setting. */
export function inputHash(owner, periods, rows, artifacts, flags) {
  const parts = rows.map(r => {
    const a = artifacts.get(r.controlId) || {};
    return [r.controlId, r.title, r.testProcedure, ...ARTIFACT_FIELDS.map(k => a[k] ?? null)];
  });
  return createHash("sha256").update(JSON.stringify([owner, periods.current, periods.prior, parts, flags])).digest("hex");
}

/**
 * Generate one page of a guide. rows: the page's comparison rows with status
 * missing. artifacts: Map controlId -> prior version. Returns the stored-shape
 * guide. Throws a 423 GuardRefusal when protected data is locked at any point.
 */
export async function generateGuide({ env, db, readObject, actor, actorRole, owner, periods, rows, artifacts }) {
  const covered = rows.filter(r => artifacts.has(r.controlId));
  const items = covered.map(r => deterministicItem(r, artifacts.get(r.controlId), periods));
  const settings = await readAISettings(db);
  const status = aiStatus(env);
  const secret = typeof env.AI_API_KEY === "string" ? env.AI_API_KEY.trim() : undefined;
  const meta = value => redactContent(String(value || ""), { secret }).text.slice(0, 400);
  const result = { method: "deterministic", provider: null, model: null, basis: "metadata", aiNote: null, retryable: false };
  if (!status.enabled) { result.aiNote = "BYO AI is not configured."; return { ...result, items }; }
  if (!items.length) return { ...result, items };

  const batch = covered.slice(0, LIMITS.aiControls);
  const rules = new Set();
  const reasons = new Set();
  const readIds = new Set();
  let reads = 0;
  const blocks = [];
  if (covered.length > batch.length) reasons.add("AI drafted the first " + batch.length + " controls on this page; the rest use metadata rules.");
  for (const row of batch) {
    const a = artifacts.get(row.controlId);
    const attestation = a.form === "attestation";
    let content = "";
    if (!settings.contentAccess) reasons.add(attestation ? "Content access for AI is off, so written statements were not sent." : "Content access for AI is off.");
    else if (!attestation && !TEXT_TYPES.has(extensionOf(a.filename))) reasons.add("Some files are not a plain text type.");
    else if (reads >= LIMITS.contentFiles) reasons.add("File content was read for the first " + LIMITS.contentFiles + " files only.");
    else {
      await assertNotProtected({ kind: "evidence-vault", id: a.evidenceId, purpose: "owner.guide" });
      reads++;
      readIds.add(a.evidenceId);
      let prepared;
      if (attestation) prepared = a.description ? prepareText(a.description, { label: "statement", secret, maxChars: LIMITS.contentChars })
        : { mode: "metadata", reason: "A written statement had no text." };
      else {
        let bytes = null;
        // A locked evidence key must abort the request, never fall back.
        try { bytes = await readObject(a.object); }
        catch (error) { if (error?.status === 423) throw error; bytes = null; }
        prepared = bytes ? prepareContent(bytes, { filename: a.filename, label: "evidence", secret, maxChars: LIMITS.contentChars })
          : { mode: "metadata", reason: "Stored file could not be read." };
      }
      if (prepared.mode === "content") { content = prepared.block; rules.add(prepared.rule); }
      else reasons.add(prepared.reason);
    }
    // The attestation body is content, not metadata: it never appears in this metadata block.
    blocks.push(JSON.stringify({ controlId: row.controlId, controlTitle: meta(row.title), testProcedure: meta(row.testProcedure),
      artifact: { filename: meta(a.filename), uploaded: String(a.date || "").slice(0, 10), form: a.form, method: a.method,
        source: meta(a.source), collector: meta(a.collector), check: meta(a.check), connector: meta(a.connector),
        description: attestation ? "" : meta(a.description) } }) + (content ? "\n" + content : ""));
  }
  const usesContent = rules.size > 0;
  // Recheck every evidence key used, after all reads and before anything leaves the server.
  for (const evidenceId of readIds) await assertNotProtected({ kind: "evidence-vault", id: evidenceId, purpose: "owner.guide" });
  const system = "You write short, practical guides for reproducing compliance evidence for a new audit period. " +
    "Ground every statement in the supplied artifact metadata" + (usesContent ? " and file text" : "") + ". " +
    "When the artifact does not say something, write it in unknowns instead of guessing. " +
    "Use only the supplied control ids. Return {\"controls\":[{\"controlId\",\"sourceSystem\",\"steps\":[],\"periodToCover\"," +
    "\"mustBeVisible\":[],\"pitfalls\":[],\"unknowns\":[]}]} with every field present, 1 to " + LIMITS.steps + " steps, at most " +
    LIMITS.pitfalls + " items per other list and at most " + LIMITS.text + " characters per item. " +
    [...rules].join(" ");
  const span = periods.current.start + " to " + periods.current.end;
  const content = "Period to cover: " + span + "\n\n" + blocks.join("\n\n");
  const ids = batch.map(r => r.controlId);
  const reply = await invokeAssurance({ env, db, purpose: "owner.guide", actor, actorRole, kind: assuranceKinds.ownerGuides,
    system, content, usesContent, validate: data => validateGuide(data, ids), maxTokens: 2000 });
  if (!reply.ok) {
    if (reply.outcome === "protected") throw Object.assign(new Error("Protected data is locked."), { status: 423, code: "protected" });
    return { ...result, items, aiNote: "AI not used: " + reply.reason, retryable: ["failed", "budget", "invalid"].includes(reply.outcome) };
  }
  const byId = new Map(reply.data.controls.map(c => [c.controlId, c]));
  const union = (a, b, max) => [...new Set([...a, ...b])].slice(0, max);
  const merged = items.map(item => {
    const ai = byId.get(item.controlId);
    if (!ai) return item;
    // Deterministic checks stay; the server period always wins.
    return { ...item, sourceSystem: ai.sourceSystem, steps: ai.steps, periodToCover: span,
      mustBeVisible: union(item.mustBeVisible, ai.mustBeVisible, LIMITS.visible + 3),
      pitfalls: union(item.pitfalls, ai.pitfalls, LIMITS.pitfalls + 5), unknowns: union(ai.unknowns, [], LIMITS.unknowns), method: "ai" };
  });
  for (const evidenceId of readIds) await assertNotProtected({ kind: "evidence-vault", id: evidenceId, purpose: "owner.guide" });
  return { method: "ai", provider: reply.provider, model: reply.model, basis: usesContent ? "content" : "metadata",
    contentIds: [...readIds], aiNote: reasons.size ? [...reasons].join(" ") : null, items: merged, retryable: false };
}
