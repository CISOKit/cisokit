import { randomUUID } from "node:crypto";
import { singleton } from "../../model.mjs";
import { protectionStatus } from "../../encryption-guard.mjs";
import { assuranceKinds as kinds } from "../assurance/kinds.mjs";
import { baseline, inputs, requirementLimit, suggestion, summarize } from "./baseline.mjs";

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
  if (!settings.enabled || settings.pendingReason === "manual") return;
  await saveSettings(store, { ...settings, pendingReason: reason, pendingHash: null,
    nextRunAt: iso(now + debounce) });
}

export async function recent(store, n) {
  const rows = store.listRecent ? await store.listRecent(kinds.policyRuns, n) : await store.list(kinds.policyRuns);
  return rows.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, n);
}

export async function runMonitor(db, { now = Date.now() } = {}) {
  if ((await protectionStatus(scope)).protected || !(await settingsOf(db)).enabled) return;
  return db.withCollectionLock(async store => {
    const settings = await settingsOf(store, true);
    if (!settings.enabled || (await protectionStatus(scope)).protected) return;
    const started = Date.now();
    const input = await inputs(store, now);
    const changed = settings.lastInputHash && input.inputHash !== settings.lastInputHash;
    const reason = settings.requirementHash !== input.requirementHash ? "requirements-change" : "policy-change";
    // Detect changes from framework loads, expiry and generic record writes.
    // Remember the observed hash so polling cannot keep moving the deadline.
    if (changed && settings.pendingReason !== "manual" && settings.pendingReason !== "schedule" &&
        input.inputHash !== settings.pendingHash) {
      const hooked = settings.pendingReason === "policy-change" && !settings.pendingHash;
      const nextRunAt = hooked ? settings.nextRunAt : iso(now + debounce);
      Object.assign(settings, { pendingReason: reason, pendingHash: input.inputHash, nextRunAt });
      await saveSettings(store, settings);
    }
    if (Date.parse(settings.nextRunAt) > now) return;
    if (!changed && settings.lastRunAt && now < cadence(settings) &&
        !["manual", "schedule"].includes(settings.pendingReason)) {
      if (settings.pendingReason) await saveSettings(store, { ...settings, pendingReason: null,
        pendingHash: null, nextRunAt: iso(cadence(settings)) });
      return;
    }
    const history = await recent(store, 30);
    const results = baseline(input);
    const run = { runId: randomUUID(), startedAt: iso(now), trigger: settings.pendingReason || "schedule",
      inputHash: input.inputHash, total: input.total, requirementLimit, results, method: "baseline",
      aiPending: settings.useAI && results.some(r => r.status !== "covered"), cursor: 0,
      ...summarize(results, history[0]) };
    // The repository has no general delete. Recycle storage slots, never public
    // identities. Only the current run has actionable suggestions.
    const slots = await store.list(kinds.policySuggestions);
    const gaps = results.filter(r => r.status === "gap");
    for (const [i, row] of gaps.entries()) {
      await store.put(kinds.policySuggestions, suggestion(run.runId, row), slots[i]?.id);
    }
    for (const slot of slots.slice(gaps.length)) {
      if (slot.runId) await store.put(kinds.policySuggestions, { state: "Retired" }, slot.id);
    }
    run.finishedAt = iso(now + Math.max(0, Date.now() - started));
    await store.put(kinds.policyRuns, run, history[29]?.id);
    await saveSettings(store, { ...settings, lastRunAt: run.startedAt, lastInputHash: input.inputHash,
      requirementHash: input.requirementHash, pendingReason: null, pendingHash: null,
      nextRunAt: iso(now + settings.cadenceHours * 3600000) });
    return run;
  });
}
