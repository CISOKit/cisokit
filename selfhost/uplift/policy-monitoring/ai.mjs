import { randomUUID } from "node:crypto";
import { aiStatus } from "../../ai-advisor.mjs";
import { clip, invokeAssurance, PURPOSES, readAISettings } from "../../ai-invoke.mjs";
import { prepareText, redactContent } from "../../ai-content.mjs";
import { protectionStatus } from "../../encryption-guard.mjs";
import { assuranceKinds as kinds } from "../assurance/kinds.mjs";
import { allResults, candidates, passages, snapshot, summarize } from "./baseline.mjs";
import { dataOf, recent, saveSettings, scope, settingsOf } from "./schedule.mjs";

const normalize = text => text.normalize("NFKC").replace(/\s+/g, " ").trim();
const exact = (object, keys) => object && typeof object === "object" && !Array.isArray(object) &&
  Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));

export function validateClaim(value, supplied) {
  if (exact(value, [])) return {};
  const withSuggestion = exact(value, ["status", "policyId", "passage", "suggestion"]);
  if (!withSuggestion && !exact(value, ["status", "policyId", "passage"])) return;
  let suggestion;
  if (withSuggestion) {
    if (!exact(value.suggestion, ["summary", "proposedText"])) return;
    const summary = clip(value.suggestion.summary, 300);
    const proposedText = clip(value.suggestion.proposedText, 1500);
    if (!summary || !proposedText) return;
    suggestion = { summary, proposedText };
  }
  if (value.status === "gap" && value.policyId === null && value.passage === null && suggestion)
    return { status: "gap", policyId: null, passage: null, suggestion };
  if (!(["covered", "partial"].includes(value.status) || (value.status === "gap" && suggestion)) ||
      typeof value.passage !== "string" || value.passage.length > 300) return;
  const passage = normalize(value.passage);
  if (!/[\p{L}\p{N}]{3,}/u.test(passage) || passage.length > 300 || passage.includes("[redacted:")) return;
  const source = supplied.find(row => row.policyId === value.policyId &&
    normalize(row.sent).includes(passage) && normalize(row.passage).includes(passage) &&
    (!row.original || row.original.includes(passage)));
  if (!source) return;
  return { status: value.status, policyId: source.policyId, policyTitle: source.policyTitle,
    passage, ...(value.status === "gap" && { suggestion }) };
}

async function assess(db, env, row, rows, originals, record) {
  const secret = env.AI_API_KEY?.trim();
  const requirement = prepareText(row.code + " " + row.title, { label: row.requirementId, secret });
  const supplied = candidates(row, rows).map(candidate => {
    const part = prepareText(candidate.passage, { label: candidate.policyId, secret });
    return { ...candidate, original: originals.get(candidate.policyId), part, sent: part.block.slice(part.block.indexOf("\n") + 1, part.block.lastIndexOf("\n")) };
  });
  const system = [
    "The first block is the requirement. Each subsequent block has a policy UUID as its first label after untrusted.",
    "Assess only these excerpts. Quote a contiguous relevant passage of up to 300 characters verbatim.",
    'For support return {"status":"covered|partial","policyId":"supplied id","passage":"quote"}.',
    row.status === "gap"
      ? 'For no support, including no supplied excerpts, return {"status":"gap","policyId":null,"passage":null,"suggestion":{"summary":"up to 300 characters","proposedText":"original proposed policy language up to 1500 characters"}}.'
      : "For a partial match, assess support only. Do not suggest wording.",
    "Do not reproduce framework language. Return {} for no change.",
    requirement.rule, ...supplied.map(s => s.part.rule),
  ].join(" ");
  const content = [requirement.block, ...supplied.map(s => s.part.block)].join("\n");
  return invokeAssurance({ db, env, system, content, record, kind: scope.kind, purpose: scope.purpose,
    actor: "system:assurance", usesContent: true, validate: value => validateClaim(value, supplied) });
}

const reviewQueue = run => run.results.filter(r => !r.pendingDraftId && (r.baselineStatus ?? r.status) !== "covered");
const available = (run, settings, now) => run?.aiPending && !(run.lease?.until > now || run.retryAt > now || settings.nextBatchAt > now);

// Commit the lease before network I/O so a crashed replica leaves the cursor
// available after the ten provider timeouts expire.
async function claim(db, env, now) {
  return db.withCollectionLock(async store => {
    const settings = await settingsOf(store, true);
    if (!settings.enabled || !settings.useAI) return;
    const [run] = await recent(store, 1);
    if (!available(run, settings, now)) return;
    const stop = aiReason => store.put(kinds.policyRuns, { ...dataOf(run), aiPending: false, aiReason }, run.id);
    if (!(await readAISettings(store)).contentAccess) { await stop("Content access for AI is off."); return; }
    if (!aiStatus(env).enabled) { await stop("BYO AI is not configured."); return; }
    const input = await snapshot(store, now);
    if (input.inputHash !== run.inputHash) { await stop("Inputs changed before enrichment."); return; }
    // Reserve before sending so staggered API replicas share the same ceiling.
    // A crash may consume a reservation, but cannot erase it by restarting.
    const hour = Math.floor(now / 3600000);
    const used = settings.aiHour === hour ? settings.aiReserved : 0;
    const remaining = reviewQueue(run).length - run.cursor;
    const limit = Math.min(10, remaining, PURPOSES[scope.purpose] - used);
    if (limit <= 0) {
      await store.put(kinds.policyRuns, { ...dataOf(run), retryAt: (hour + 1) * 3600000,
        aiReason: "Hourly AI limit reached. Review will resume next hour." }, run.id);
      return;
    }
    await saveSettings(store, { ...settings, aiHour: hour, aiReserved: used + limit, nextBatchAt: now + 60000 });
    run.lease = { token: randomUUID(), until: now + 240000 };
    await store.put(kinds.policyRuns, dataOf(run), run.id);
    return { run, policies: input.policies, limit };
  });
}

export async function enrichMonitor(db, { env, now = Date.now() }) {
  if ((await protectionStatus(scope)).protected) return;
  const settings = await settingsOf(db);
  if (!settings.enabled || !settings.useAI) return;
  if (!available((await recent(db, 1))[0], settings, now)) return;
  const batch = await claim(db, env, now);
  if (!batch) return;
  const { run, policies, limit } = batch;
  const originals = new Map(policies.map(p => [p.id, normalize(p["Policy text"] || "")]));
  // Redact entire documents before splitting so multiline credentials cannot
  // be split across candidate boundaries. Fence and redact each excerpt again.
  const rows = passages(policies.map(p => ({ ...p, "Policy text": redactContent(
    (p["Policy text"] || "").normalize("NFKC").replace(/\p{Cf}/gu, ""), { secret: env.AI_API_KEY?.trim() }).text })));
  const queue = reviewQueue(run);
  const changes = new Map();
  let cursor = run.cursor, retryAt = null, aiReason = null;
  for (; cursor < run.cursor + limit; cursor++) {
    if ((await protectionStatus(scope)).protected) return;
    const current = await settingsOf(db);
    if (current.lastRunAt !== run.startedAt) return;
    if (!current.enabled || !current.useAI || !(await readAISettings(db)).contentAccess) {
      aiReason = "AI monitoring or content access is off."; cursor = queue.length; break;
    }
    const row = queue[cursor];
    const reply = await assess(db, env, row, rows, originals, run.runId);
    if (reply.ok) {
      if (reply.data.status && (row.status !== "partial" || reply.data.status !== "gap"))
        changes.set(row.requirementId, reply.data);
    } else {
      aiReason = reply.reason;
      if (reply.outcome === "protected") return;
      if (reply.outcome === "budget") { retryAt = (Math.floor(now / 3600000) + 1) * 3600000; break; }
      if (["disabled", "content-off"].includes(reply.outcome)) { cursor = queue.length; break; }
    }
  }
  await db.withCollectionLock(async store => {
    if ((await protectionStatus(scope)).protected) return;
    const [latest, previous] = await recent(store, 2);
    if (latest?.lease?.token !== run.lease.token) return;
    const suggestions = await store.list(kinds.policySuggestions);
    for (const row of latest.results) {
      const claim = changes.get(row.requirementId);
      if (!claim) continue;
      const item = suggestions.find(s => s.runId === run.runId && s.requirementId === row.requirementId);
      if (item && item.state !== "Open") continue;
      if (item) await store.put(kinds.policySuggestions, { ...dataOf(item), ...claim.suggestion,
        suggestionId: randomUUID(), policyId: claim.policyId, source: "ai",
        state: claim.status === "gap" ? "Open" : "Resolved" }, item.id);
      if (claim.status !== "gap") {
        const { suggestion, ...citation } = claim;
        Object.assign(row, citation, { method: "ai" });
      }
      latest.method = "baseline+ai";
    }
    await store.put(kinds.policyRuns, { ...dataOf(latest), ...summarize(allResults(latest), previous),
      lease: null, cursor, retryAt, aiReason, aiPending: cursor < queue.length }, latest.id);
  });
}
