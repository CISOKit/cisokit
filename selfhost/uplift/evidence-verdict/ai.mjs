import { createHash } from "node:crypto";
import { aiStatus, projectFacts } from "../../ai-advisor.mjs";
import { CONTENT_LIMITS, delimit, prepareContent, redactContent, TEXT_EXTENSIONS } from "../../ai-content.mjs";
import { clip, invokeAssurance, readAISettings } from "../../ai-invoke.mjs";
import { assertNotProtected, GuardRefusal } from "../../encryption-guard.mjs";
import { grade } from "./rubric.mjs";

export const scopeFor = id => ({ kind: "evidence-vault", id, purpose: "evidence.verdict" });

export function validateVerdictAdvice(value) {
  if (!Array.isArray(value?.findings) || value.findings.length > 8 ||
      !Array.isArray(value.satisfies) || value.satisfies.length > 6) return;
  const findings = [];
  for (const item of value.findings) {
    if (!["blocker", "major", "minor"].includes(item?.severity)) return;
    const title = clip(item.title, 200), why = clip(item.why, 400), fix = clip(item.fix, 400);
    if (!title || !why || !fix) return;
    findings.push({ severity: item.severity, title, why, fix, source: "ai" });
  }
  const satisfies = value.satisfies.map(text => clip(text, 200));
  if (satisfies.every(Boolean)) return { findings, satisfies };
}

const metadata = reason => ({ mode: "metadata", reason });

async function fileBlock({ db, readObject }, row, secret) {
  if (!(await readAISettings(db)).contentAccess) return metadata("Content access for AI is off.");
  if (!row.object) return metadata("No file attached.");
  const filename = String(row.filename || "").trim();
  if (!filename.includes(".") || !TEXT_EXTENSIONS.includes(filename.toLowerCase().split(".").pop()))
    return prepareContent(null, { filename });
  if (!Number.isSafeInteger(row.fileBytes) || row.fileBytes < 0) return metadata("File size is unknown.");
  if (!row.digest) return metadata("No fingerprint recorded.");
  if (row.fileBytes > CONTENT_LIMITS.maxBytes) return metadata("File exceeds the 512 KiB reading limit.");
  await assertNotProtected(scopeFor(row.id));
  let bytes;
  try { bytes = await readObject(row.object); }
  catch (error) {
    if (error?.status === 423) throw error;
    await assertNotProtected(scopeFor(row.id));
    return metadata("The file could not be read.");
  }
  if (bytes?.length > CONTENT_LIMITS.maxBytes) return metadata("File exceeds the 512 KiB reading limit.");
  if (bytes && createHash("sha256").update(bytes).digest("hex") !== row.digest)
    return metadata("The file fingerprint could not be verified.");
  return prepareContent(bytes, { filename, secret });
}

export function withoutAI(base, reason, basisReason = reason) {
  return { ...base, basis: "metadata", basisReason, ai: { used: false, reason } };
}

export async function assessWithAI(deps, { row, controls, actor, actorRole, base }) {
  const { db, env } = deps;
  if (!aiStatus(env).enabled) return withoutAI(base, "BYO AI is not configured.");
  const secret = env.AI_API_KEY?.trim();
  let file = await fileBlock(deps, row, secret);
  const facts = projectFacts({
    title: row.title, filename: row.filename, uploadedAt: row.uploadedAt,
    description: row.form === "attestation" ? undefined : row.Description,
    controls: controls.slice(0, 4).map(c => ({ title: c.title, procedure: c["Test procedure"] })),
    checks: base.findings.map(item => item.title),
  }, secret);
  const context = delimit("metadata", redactContent(facts, { secret }).text);
  // A series of short tokens can expand into many longer redaction markers.
  if (file.mode === "content" && context.block.length + 1 + file.block.length > 24000)
    file = metadata("Redacted text exceeds the provider request limit.");
  const usesContent = file.mode === "content";
  const system = [
    "Assess evidence against the supplied control tests. Report additional issues only. Do not decide acceptance.",
    "Use only observed facts. Do not repeat sensitive values. Do not infer file contents from metadata.",
    'Return {"findings":[{"severity":"major","title":"issue","why":"audit concern","fix":"remedy"}],"satisfies":["observed support"]}.',
    "Use blocker, major or minor. Maximum 8 findings and 6 supporting facts. Limit title and facts to 200 characters, why and fix to 400.",
    context.rule, usesContent ? file.rule : "Only metadata is available.",
  ].join(" ");
  const response = await invokeAssurance({
    db, env, actor, actorRole, record: row.id, kind: "evidence-vault", purpose: "evidence.verdict",
    system, content: context.block + (usesContent ? "\n" + file.block : ""), usesContent, validate: validateVerdictAdvice,
  });
  if (response.outcome === "protected") throw new GuardRefusal(response);
  if (!response.ok) return withoutAI(base, response.reason,
    usesContent ? "Only rubric checks contributed. File text may have been sent." : file.reason);
  const findings = [...base.findings, ...response.data.findings];
  return {
    ...base, ...grade(findings, base.verdict), findings,
    satisfies: [...base.satisfies, ...response.data.satisfies.map(text => "AI: " + text)],
    basis: file.mode, basisReason: usesContent
      ? file.truncated ? "Only the first 12,000 characters were assessed after redaction." : "Redacted file text included."
      : file.reason,
    ai: { used: true, provider: response.provider, model: response.model },
  };
}
