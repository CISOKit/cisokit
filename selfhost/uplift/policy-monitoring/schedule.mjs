import { randomUUID } from "node:crypto";
import { singleton } from "../../model.mjs";
import { protectionStatus } from "../../encryption-guard.mjs";
import { assuranceKinds as kinds } from "../assurance/kinds.mjs";
import { baseline, inputs, requirementLimit, snapshot, suggestion, summarize } from "./baseline.mjs";

export const scope = { kind: "policies", purpose: "policy.monitor" };
export const iso = ms => new Date(ms).toISOString();
const cadence = settings => Date.parse(settings.lastRunAt) + settings.cadenceHours * 3600000;
const debounce = 10 * 60000;
export const dataOf = ({ id, updated, ...data }) => data;

export async function settingsOf(store, lock = false) {
  const row = lock ? await store.lockRecord(kinds.policyMonitor, singleton)
    : (await store.list(kinds.policyMonitor)).find(r => r.id === singleton);
  return row ? dataOf(row) : { enabled: false, cadenceHours: 24, useAI: false,
    lastRunAt: null, nextRunAt: null, lastInputHash: null, pendingReason: null, updatedBy: null };
}

export const saveSettings = (store, settings) => store.put(kinds.policyMonitor, settings, singleton);

export async function configure(store, changes, actor, now) {
  const current = await settingsOf(store, true);
  const settings = { ...current, ...changes, updatedBy: actor };
  if (!settings.enabled) {
    settings.nextRunAt = settings.pendingReason = null;
  } else if (!current.enabled) {
    settings.nextRunAt = iso(now);
    settings.pendingReason = "schedule";
  } else if (current.pendingReason && settings.lastRunAt) {
    settings.nextRunAt = iso(Math.min(Date.parse(settings.nextRunAt), cadence(settings)));
  } else if (!current.pendingReason) {
    settings.nextRunAt = iso(Math.max(now, cadence(settings) || now));
  }
  if (!settings.enabled || !settings.useAI) {
    const [run] = await recent(store, 1);
    if (run?.aiPending) await store.put(kinds.policyRuns, { ...dataOf(run), aiPending: false,
      lease: null, aiReason: "AI monitoring was switched off." }, run.id);
  }
  await saveSettings(store, settings);
  return settings;
}

// Policy writes already own the policy row. Take only the settings row lock
// here, never wait for a collection lock while holding a policy row.
export async function notePolicyChange(store, reason = "policy-change", now = Date.now()) {
  const settings = await settingsOf(store, true);
  if (!settings.enabled || ["manual", "schedule"].includes(settings.pendingReason)) return;
  await saveSettings(store, { ...settings, pendingReason: reason, pendingHash: null,
    nextRunAt: iso(Math.min(now + debounce, cadence(settings))) });
}

export async function recent(store, n) {
  const rows = store.listRecent ? await store.listRecent(kinds.policyRuns, n) : await store.list(kinds.policyRuns);
  return rows.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, n);
}

// Keep decisions for the retained history and preserve an accepted draft while
// the proposed wording is still in its working copy, even beyond that history.
async function updateSuggestions(store, run, history, working) {
  const drafts = new Map(working.filter(p => p["Review state"] !== "Approved").map(p => [p.id, p]));
  const retained = new Set(history.slice(0, 29).map(r => r.runId));
  const pending = new Map(), reusable = [];
  for (const slot of await store.list(kinds.policySuggestions)) {
    const draft = drafts.get(slot.acceptedDraftPolicyId);
    if (slot.state === "Accepted" && draft?.["Policy text"]?.includes(slot.proposedText)) {
      pending.set(slot.requirementId, draft.id);
    } else if (!retained.has(slot.runId) || !["Accepted", "Dismissed"].includes(slot.state)) {
      reusable.push(slot);
    }
  }
  for (const row of run.results) {
    if (row.status !== "gap") continue;
    if (pending.has(row.requirementId)) {
      row.pendingDraftId = pending.get(row.requirementId);
      continue;
    }
    await store.put(kinds.policySuggestions, suggestion(run.runId, row), reusable.pop()?.id);
  }
  for (const slot of reusable) {
    if (slot.runId) await store.put(kinds.policySuggestions, { state: "Retired" }, slot.id);
  }
}

export async function runMonitor(db, { now = Date.now() } = {}) {
  if ((await protectionStatus(scope)).protected) return;
  const observed = await settingsOf(db);
  if (!observed.enabled) return;
  // An idle tick must not serialize other writers. Only a due run or a new
  // input hash needs a locked recheck, including a second read of settings.
  if (Date.parse(observed.nextRunAt) > now) {
    const { inputHash } = await snapshot(db, now);
    if (inputHash === observed.lastInputHash || inputHash === observed.pendingHash) return;
  }
  return db.withCollectionLock(async store => {
    const settings = await settingsOf(store, true);
    if (!settings.enabled || (await protectionStatus(scope)).protected) return;
    const started = Date.now();
    const [previous] = await recent(store, 1);
    const input = await inputs(store, now, previous);
    const due = settings.lastRunAt && now >= cadence(settings);
    if (due && settings.pendingReason !== "manual") settings.pendingReason = "schedule";
    const changed = settings.lastInputHash && input.inputHash !== settings.lastInputHash;
    const reason = settings.requirementHash !== input.requirementHash ? "requirements-change" : "policy-change";
    // Detect changes from framework loads, expiry and generic record writes.
    // Remember the observed hash so polling cannot keep moving the deadline.
    if (changed && settings.pendingReason !== "manual" && settings.pendingReason !== "schedule" &&
        input.inputHash !== settings.pendingHash) {
      const hooked = settings.pendingReason === "policy-change" && !settings.pendingHash;
      const nextRunAt = hooked ? settings.nextRunAt : iso(Math.min(now + debounce, cadence(settings)));
      Object.assign(settings, { pendingReason: reason, pendingHash: input.inputHash, nextRunAt });
      await saveSettings(store, settings);
    }
    if (!due && Date.parse(settings.nextRunAt) > now) return;
    if (!changed && settings.lastRunAt && now < cadence(settings) &&
        !["manual", "schedule"].includes(settings.pendingReason)) {
      if (settings.pendingReason) await saveSettings(store, { ...settings, pendingReason: null,
        pendingHash: null, nextRunAt: iso(cadence(settings)) });
      return;
    }
    const history = await recent(store, 30);
    const results = baseline(input).map(row => ({ ...row, checkedAt: iso(now) }));
    const run = { runId: randomUUID(), startedAt: iso(now), trigger: settings.pendingReason || "schedule",
      inputHash: input.inputHash, total: input.total, requirementLimit, results, carried: input.carried, method: "baseline",
      cursor: 0,
      ...summarize([...results, ...input.carried], previous) };
    await updateSuggestions(store, run, history, input.working);
    run.aiPending = settings.useAI && results.some(r => r.status !== "covered" && !r.pendingDraftId);
    run.finishedAt = iso(now + Math.max(0, Date.now() - started));
    await store.put(kinds.policyRuns, run, history[29]?.id);
    await saveSettings(store, { ...settings, lastRunAt: run.startedAt, lastInputHash: input.inputHash,
      requirementHash: input.requirementHash, pendingReason: null, pendingHash: null,
      nextRunAt: iso(now + settings.cadenceHours * 3600000) });
    return run;
  });
}
