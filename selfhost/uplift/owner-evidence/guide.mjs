/**
 * "How to produce this again" guides for one owner and period.
 *
 * Covers each control whose evidence is missing this year, grounded in last
 * year's artifact. The deterministic path works from metadata only and writes
 * "Unknown from the artifact" wherever the metadata cannot say. The AI path
 * runs only through invokeAssurance with the customer's configured provider.
 * File text is sent only when an admin turned on content access and the file
 * is a plain text type; it is extracted, capped, redacted and fenced by
 * prepareContent. The model reply passes a strict validator that accepts only
 * the supplied control ids and bounds every string and list. Guides are
 * advisory and never change a control, evidence record or request.
 */
import { createHash } from "node:crypto";
import { prepareContent, redactContent } from "../../ai-content.mjs";
import { clip, invokeAssurance, readAISettings } from "../../ai-invoke.mjs";
import { aiStatus } from "../../ai-advisor.mjs";
import { assertNotProtected } from "../../encryption-guard.mjs";
import { assuranceKinds } from "../assurance/kinds.mjs";

export const UNKNOWN = "Unknown from the artifact";
export const LIMITS = Object.freeze({ aiControls: 12, contentFiles: 4, contentChars: 1500, steps: 8, visible: 6,
  pitfalls: 6, unknowns: 6, text: 300, deterministicControls: 100 });
const TEXT_TYPES = new Set(["txt", "csv", "tsv", "log", "json", "md", "markdown"]);
const extensionOf = name => (/\.([a-z0-9]{1,8})$/i.exec(String(name || ""))?.[1] || "").toLowerCase();

const formats = { csv: "a CSV export", tsv: "a tab separated export", json: "a JSON export", log: "a log export",
  txt: "a text file", md: "a Markdown document", markdown: "a Markdown document", pdf: "a PDF report",
  docx: "a Word document", xlsx: "a spreadsheet", png: "a screenshot", jpg: "a screenshot", jpeg: "a screenshot" };

/** Infer the producing system from recorded metadata only. Returns UNKNOWN when nothing says. */
export function inferSource(artifact) {
  if (artifact.connector) return artifact.connector;
  if (artifact.source && !["manual", "upload", "replay"].includes(artifact.source.toLowerCase())) return artifact.source;
  const known = [["okta", "Okta"], ["entra", "Microsoft Entra ID"], ["azure", "Microsoft Azure"], ["google", "Google Workspace"],
    ["aws", "AWS"], ["github", "GitHub"], ["gitlab", "GitLab"], ["jira", "Jira"], ["intune", "Microsoft Intune"],
    ["jamf", "Jamf"], ["crowdstrike", "CrowdStrike"], ["slack", "Slack"], ["workday", "Workday"]];
  const name = (artifact.filename + " " + artifact.title).toLowerCase();
  return known.find(([needle]) => new RegExp("(^|[^a-z])" + needle + "([^a-z]|$)").test(name))?.[1] || UNKNOWN;
}

/** Deterministic guide item for one control from metadata. */
export function deterministicItem(row, artifact, periods) {
  const source = inferSource(artifact);
  const format = formats[extensionOf(artifact.filename)] || (artifact.form === "attestation" ? "a written attestation" : null);
  const span = periods.current.start + " to " + periods.current.end;
  const unknowns = [];
  if (source === UNKNOWN) unknowns.push("Which system produced the artifact");
  if (!format) unknowns.push("The file format");
  if (!row.testProcedure) unknowns.push("The control test procedure");
  if (!artifact.description) unknowns.push("What the artifact was meant to show");
  const steps = [
    "Open last year's artifact " + (artifact.filename || "for this control") + " from the evidence vault and note what it shows.",
    source === UNKNOWN ? "Confirm with the control owner which system produced it." : "Sign in to " + source + " with an account that can produce the same report.",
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
  if (!artifact.uploadedBy) pitfalls.push("Uploader was not recorded last year; make sure the new upload is made by a named person.");
  return { controlId: row.controlId, title: row.title, method: "deterministic",
    basedOn: { evidenceId: artifact.evidenceId, filename: artifact.filename || UNKNOWN, date: String(artifact.date || "").slice(0, 10) },
    sourceSystem: source, steps, periodToCover: span, mustBeVisible, pitfalls, unknowns };
}

const list = (value, max, size) => Array.isArray(value)
  ? value.slice(0, max).map(v => clip(v, size)).filter(Boolean) : undefined;

/** Strict validator for the model reply. Any unknown control id rejects the whole reply. */
export function validateGuide(reply, suppliedIds) {
  const allowed = new Set(suppliedIds);
  if (!reply || typeof reply !== "object" || !Array.isArray(reply.controls) || !reply.controls.length ||
      reply.controls.length > LIMITS.aiControls) return undefined;
  const seen = new Set(), controls = [];
  for (const item of reply.controls) {
    if (!item || typeof item !== "object" || typeof item.controlId !== "string" || !allowed.has(item.controlId) || seen.has(item.controlId)) return undefined;
    seen.add(item.controlId);
    const steps = list(item.steps, LIMITS.steps, LIMITS.text);
    const sourceSystem = clip(item.sourceSystem, 120), periodToCover = clip(item.periodToCover, 120);
    if (!steps?.length || !sourceSystem || !periodToCover) return undefined;
    controls.push({ controlId: item.controlId, sourceSystem, steps, periodToCover,
      mustBeVisible: list(item.mustBeVisible, LIMITS.visible, LIMITS.text) || [],
      pitfalls: list(item.pitfalls, LIMITS.pitfalls, LIMITS.text) || [],
      unknowns: list(item.unknowns, LIMITS.unknowns, LIMITS.text) || [] });
  }
  return { controls };
}

/** Bounded, uuid-shaped record id for an owner and period. */
export function guideId(owner, periodKey) {
  const h = createHash("sha256").update(owner + "|" + periodKey).digest("hex");
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-5" + h.slice(13, 16) + "-8" + h.slice(17, 20) + "-" + h.slice(20, 32);
}

export function inputHash(owner, periods, rows, artifacts, flags) {
  const parts = rows.map(r => {
    const a = artifacts.get(r.controlId);
    return [r.controlId, r.title, r.testProcedure, a?.evidenceId, a?.object, a?.digest, a?.filename, a?.date].join("\u0001");
  });
  return createHash("sha256").update(JSON.stringify([owner, periods.current, periods.prior, parts, flags])).digest("hex");
}

const meta = value => redactContent(String(value || "")).text.slice(0, 400);

/**
 * Generate a guide. rows: the owner's comparison rows with status missing.
 * artifacts: Map controlId -> prior version. Returns the stored-shape guide.
 */
export async function generateGuide({ env, db, readObject, actor, actorRole, owner, periods, rows, artifacts }) {
  const covered = rows.filter(r => artifacts.has(r.controlId)).slice(0, LIMITS.deterministicControls);
  const items = covered.map(r => deterministicItem(r, artifacts.get(r.controlId), periods));
  const settings = await readAISettings(db);
  const status = aiStatus(env);
  const result = { method: "deterministic", provider: null, model: null, basis: "metadata", aiNote: null };
  if (!status.enabled) { result.aiNote = "BYO AI is not configured."; return { ...result, items }; }
  if (!items.length) return { ...result, items };

  const batch = covered.slice(0, LIMITS.aiControls);
  const rules = new Set();
  const reasons = new Set();
  let reads = 0;
  const blocks = [];
  for (const row of batch) {
    const a = artifacts.get(row.controlId);
    let content = "";
    if (!settings.contentAccess) reasons.add("Content access for AI is off.");
    else if (!TEXT_TYPES.has(extensionOf(a.filename))) reasons.add("Some files are not a plain text type.");
    else if (reads >= LIMITS.contentFiles) reasons.add("File content was read for the first " + LIMITS.contentFiles + " files only.");
    else {
      await assertNotProtected({ kind: "evidence-vault", id: a.evidenceId, purpose: "owner.guide" });
      reads++;
      const bytes = await readObject(a.object).catch(() => null);
      const prepared = bytes ? prepareContent(bytes, { filename: a.filename, label: "evidence", secret: env.AI_API_KEY,
        maxChars: LIMITS.contentChars }) : { mode: "metadata", reason: "Stored file could not be read." };
      if (prepared.mode === "content") { content = prepared.block; rules.add(prepared.rule); }
      else reasons.add(prepared.reason);
    }
    blocks.push(JSON.stringify({ controlId: row.controlId, controlTitle: meta(row.title), testProcedure: meta(row.testProcedure),
      artifact: { filename: meta(a.filename), uploaded: String(a.date || "").slice(0, 10), form: a.form, source: meta(a.source),
        connector: meta(a.connector), description: meta(a.description) } }) + (content ? "\n" + content : ""));
  }
  const usesContent = rules.size > 0;
  const system = "You write short, practical guides for reproducing compliance evidence for a new audit period. " +
    "Ground every statement in the supplied artifact metadata" + (usesContent ? " and file text" : "") + ". " +
    "When the artifact does not say something, write it in unknowns instead of guessing. " +
    "Use only the supplied control ids. Return {\"controls\":[{\"controlId\",\"sourceSystem\",\"steps\":[],\"periodToCover\"," +
    "\"mustBeVisible\":[],\"pitfalls\":[],\"unknowns\":[]}]} with at most " + LIMITS.steps + " steps and " + LIMITS.pitfalls + " items per list. " +
    [...rules].join(" ");
  const content = "Period to cover: " + periods.current.start + " to " + periods.current.end + "\n\n" + blocks.join("\n\n");
  const ids = batch.map(r => r.controlId);
  const reply = await invokeAssurance({ env, db, purpose: "owner.guide", actor, actorRole, kind: assuranceKinds.ownerGuides,
    system, content, usesContent, validate: data => validateGuide(data, ids), maxTokens: 2000 });
  if (!reply.ok) {
    if (reply.outcome === "protected") await assertNotProtected({ kind: assuranceKinds.ownerGuides, purpose: "owner.guide" });
    return { ...result, items, aiNote: "AI not used: " + reply.reason };
  }
  const byId = new Map(reply.data.controls.map(c => [c.controlId, c]));
  const merged = items.map(item => {
    const ai = byId.get(item.controlId);
    return ai ? { ...item, ...ai, title: item.title, basedOn: item.basedOn, method: "ai" } : item;
  });
  return { method: "ai", provider: reply.provider, model: reply.model, basis: usesContent ? "content" : "metadata",
    aiNote: reasons.size ? [...reasons].join(" ") : null, items: merged };
}
