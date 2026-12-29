/**
 * Policy authoring and acknowledgement campaign routes.
 *
 * Every route names its role check. Each mutation locks the policy record,
 * compares the revision the browser read and writes the history snapshot, the
 * change and an event in one transaction. Published versions are written once
 * and never updated. Approval stays an administrator decision, independent of
 * the version author, and a named approver must be among the approvals.
 */
import { randomUUID } from "node:crypto";
import { can } from "../../policy.mjs";
import { notePolicyChange } from "../policy-monitoring/schedule.mjs";
import { choices } from "../../model.mjs";
import { policyTypes } from "../../libraries.mjs";
import { requirementCatalog } from "../../catalog.mjs";
import { approvalState } from "../../workflows.mjs";
import {
  CAMPAIGN_KIND, LIMITS, VERSION_KIND, applyNamedApprover, campaignProgress, campaignRecipients, currentDay,
  currentPublication, lifecycleStage, renewalDate, snapshotOf, validDay, versionsOf,
} from "./lifecycle.mjs";

const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,}$/i;
const CONTENT = ["title", "Policy text"];
const META = ["Owner", "Approver", "Classification", "Policy type", "Review frequency", "Review date"];
const lower = value => String(value ?? "").trim().toLowerCase();
const strip = ({ id, updated, ...data }) => data;
const fail = (status, code, message, extra = {}) => ({ status, body: { code, message, ...extra } });
const iso = value => value instanceof Date ? value.toISOString() : value;

/** Validates the editable policy fields. Returns the trimmed values or a problem. */
export function draftFields(body, previous = {}) {
  const data = {};
  for (const field of [...CONTENT, ...META, "changeNote"]) {
    const has = Object.hasOwn(body ?? {}, field);
    const value = has ? body[field] : previous[field] ?? "";
    if (typeof value !== "string") return { problem: fail(400, "invalid-field", "Check the " + field + " field.") };
    data[field] = field === "Policy text" ? value.replace(/\r\n?/g, "\n").trimEnd() : value.trim();
  }
  if (!data.title || data.title.length > LIMITS.title)
    return { problem: fail(400, "invalid-title", "Enter a policy name of up to " + LIMITS.title + " characters.") };
  if (data["Policy text"].length > LIMITS.text)
    return { problem: fail(400, "text-too-long", "Policy text is limited to " + LIMITS.text + " characters.") };
  if (data.Owner.length > LIMITS.person) return { problem: fail(400, "invalid-owner", "Shorten the owner.") };
  if (data.Approver && (data.Approver.length > LIMITS.person || !EMAIL.test(data.Approver)))
    return { problem: fail(400, "invalid-approver", "Enter the approver as an email address, or leave it empty.") };
  for (const field of ["Classification", "Policy type", "Review frequency"])
    if (data[field] && !choices[field].includes(data[field]))
      return { problem: fail(400, "invalid-choice", "Choose a listed " + field.toLowerCase() + ".") };
  if (data["Review date"] && !validDay(data["Review date"]))
    return { problem: fail(400, "invalid-review-date", "Enter the review date as YYYY-MM-DD.") };
  if (data.changeNote.length > LIMITS.note) return { problem: fail(400, "note-too-long", "Shorten the change note.") };
  return { data };
}

/** Writes the published snapshot unless one already exists for this version. */
export async function ensurePublication(store, policy, details = {}) {
  if (!policy?.id) return null;
  const existing = (await store.list(VERSION_KIND)).find(v => v.policy === policy.id && Number(v.version) === Number(policy.version || 1));
  if (existing) return existing;
  const snapshot = snapshotOf(policy, details);
  const id = await store.put(VERSION_KIND, snapshot);
  return { ...snapshot, id };
}

/** Closes open campaigns that asked people to acknowledge an earlier version. */
async function supersedeCampaigns(store, policyId, version, actor) {
  for (const c of await store.list(CAMPAIGN_KIND)) {
    if (c.policy !== policyId || c.status !== "Open" || Number(c.version) >= Number(version)) continue;
    await store.put(CAMPAIGN_KIND, { ...strip(c), status: "Superseded", closedAt: new Date().toISOString(), closedBy: actor }, c.id);
  }
}

/**
 * Generic record route hook, called in the same transaction after a policy save.
 * Leaving an approved version records its snapshot first. Reaching approval
 * publishes the new version.
 */
export async function syncPublication(store, policy, previous, actor) {
  if (previous?.["Review state"] === "Approved" &&
      (policy["Review state"] !== "Approved" || Number(previous.version) !== Number(policy.version)))
    await ensurePublication(store, previous, { publishedAt: previous.publishedAt || iso(previous.updated), backfilled: !previous.publishedAt });
  if (policy["Review state"] === "Approved" && previous?.["Review state"] !== "Approved") {
    await ensurePublication(store, policy, { publishedAt: policy.publishedAt, publishedBy: policy.approvedBy || actor });
    await supersedeCampaigns(store, policy.id, policy.version, actor);
  }
}

/** Generic record route hook before the save: named approver rule and publication stamps. */
export function stampPolicy(data, previous, local, day = currentDay()) {
  if (data["Review state"] !== "Approved" || previous?.["Review state"] === "Approved") return data;
  Object.assign(data, applyNamedApprover({ approvals: data.approvals || [], "Review state": data["Review state"], approvedBy: data.approvedBy },
    { Approver: data.Approver }, local));
  delete data.waitingFor;
  if (data["Review state"] !== "Approved") delete data.approvedBy;
  else {
    data.publishedAt = new Date().toISOString();
    data.publishedVersion = data.version;
    if (!data["Review date"]) data["Review date"] = renewalDate(data, day) || "";
  }
  return data;
}

function summarize(policy, versions, campaigns, acks, day) {
  const published = currentPublication(policy, versions);
  const own = campaigns.filter(c => c.policy === policy.id)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const campaign = own.find(c => c.status === "Open") ?? own[0] ?? null;
  const acknowledged = published ? acks.filter(a => a.policy === policy.id && Number(a.version) === Number(published.version)).length : 0;
  return {
    ...policy, updated: iso(policy.updated), stage: lifecycleStage(policy, published, day),
    requirements: policyTypes.find(t => t.type === policy["Policy type"])?.requirements ?? [],
    published: published && { version: Number(published.version), digest: published.digest, title: published.title,
      publishedAt: published.publishedAt, publishedBy: published.publishedBy, recorded: !published.virtual },
    acknowledged,
    versionCount: versionsOf(versions, policy.id).length,
    campaign: campaign && { ...strip(campaign), id: campaign.id, progress: campaignProgress(campaign, acks, day) },
    campaigns: own.length,
  };
}

export function mountPolicyLifecycle(app, { db, actorOf }) {
  const staffOnly = (req, res, next) => (can(req.user.role, "staff") ? next() : res.sendStatus(403));
  const writer = (req, res, next) => (can(req.user.role, "write", "policies") ? next() : res.sendStatus(403));
  const adminOnly = (req, res, next) => (can(req.user.role, "admin") ? next() : res.sendStatus(403));
  const send = (res, outcome) => res.status(outcome.status).json(outcome.body);
  const validId = (req, res, next) => (ID.test(req.params.id) ? next() : res.sendStatus(404));

  // Locks the policy and checks the revision the browser read, then runs the change.
  const withPolicy = (req, work, { revision = true } = {}) => db.transaction(async store => {
    const policy = await store.lockRecord("policies", req.params.id);
    if (!policy) return fail(404, "not-found", "This policy no longer exists.");
    if (revision && (policy.revision ?? "") !== (req.body?.revision ?? ""))
      return fail(409, "stale-policy", "This policy changed while you were working on it. Reload and try again.",
        { fix: { href: "/policies?policy=" + policy.id, label: "Reload the policy" } });
    return work(store, policy);
  });
  const save = async (store, previous, next, event, actor) => {
    if (previous) await store.put("history", { kind: "policies", previous });
    const revision = randomUUID();
    const id = await store.put("policies", { ...strip(next), revision }, previous?.id);
    await store.put("events", { title: event.title, kind: "policies", record: id, actor, ...event });
    await notePolicyChange(store, "policy-change");
    return { status: 200, body: { id, revision, "Review state": next["Review state"], version: next.version } };
  };

  app.get("/api/policies/workspace", staffOnly, async (req, res) => {
    const [policies, versions, campaigns, acks, company, people] = await Promise.all(
      ["policies", VERSION_KIND, CAMPAIGN_KIND, "acknowledgements", "company", "people"].map(k => db.list(k)));
    const day = currentDay();
    const me = lower(req.user.email);
    const rows = policies.map(p => summarize(p, versions, campaigns, acks, day))
      .sort((a, b) => String(a.title).localeCompare(String(b.title)));
    const mine = me ? rows.filter(p => p.campaign?.status === "Open" && p.published &&
      p.campaign.recipients?.some(r => lower(r.email) === me) &&
      !acks.some(a => a.policy === p.id && Number(a.version) === p.published.version && lower(a.actor) === me))
      .map(p => ({ policy: p.id, title: p.published.title, version: p.published.version, digest: p.published.digest,
        dueDate: p.campaign.dueDate || "", campaign: p.campaign.id })) : [];
    const acknowledgedByMe = me ? acks.filter(a => lower(a.actor) === me)
      .map(a => ({ policy: a.policy, version: Number(a.version), at: a.at || iso(a.updated) })) : [];
    res.set("Cache-Control", "no-store").json({
      today: day, approvalCount: Number(company[0]?.approvalCount || 1), actor: actorOf(req.user),
      policies: rows, mine, acknowledgedByMe,
      types: policyTypes.map(t => ({ type: t.type, requirements: t.requirements.map(id =>
        ({ id, title: requirementCatalog.find(r => r.id === id)?.title || id })) })),
      teams: [...new Set(people.filter(p => p.Status !== "Left" && p.Team).map(p => String(p.Team)))].sort(),
      activePeople: campaignRecipients(people).length,
    });
  });

  app.get("/api/policies/:id/versions", staffOnly, validId, async (req, res) => {
    const [policies, versions, acks] = await Promise.all(["policies", VERSION_KIND, "acknowledgements"].map(k => db.list(k)));
    const policy = policies.find(p => p.id === req.params.id);
    if (!policy) return res.sendStatus(404);
    const list = versionsOf(versions, policy.id);
    const current = currentPublication(policy, versions);
    if (current?.virtual) list.unshift(current);
    res.set("Cache-Control", "no-store").json(list.map(v => ({ ...v, updated: iso(v.updated),
      inForce: Number(v.version) === Number(current?.version),
      acknowledged: acks.filter(a => a.policy === policy.id && Number(a.version) === Number(v.version)).length })));
  });

  app.get("/api/policies/:id/versions/:version/markdown", staffOnly, validId, async (req, res) => {
    const [policies, versions] = await Promise.all(["policies", VERSION_KIND].map(k => db.list(k)));
    const policy = policies.find(p => p.id === req.params.id);
    if (!policy) return res.sendStatus(404);
    const current = currentPublication(policy, versions);
    const version = [...versionsOf(versions, policy.id), ...(current?.virtual ? [current] : [])]
      .find(v => String(v.version) === req.params.version);
    if (!version) return res.sendStatus(404);
    const name = String(version.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "policy";
    const header = ["# " + version.title, "", "Version " + version.version + ". Published " + String(version.publishedAt).slice(0, 10) +
      (version.publishedBy ? " by " + version.publishedBy : "") + ".", "Owner: " + (version.Owner || "Not set") + ".",
      "SHA-256: " + version.digest, "", "---", ""].join("\n");
    res.set("Cache-Control", "no-store").type("text/markdown; charset=utf-8")
      .attachment(name + "-v" + version.version + ".md").send(header + version["Policy text"] + "\n");
  });

  app.post("/api/policies", writer, async (req, res) => {
    const { data, problem } = draftFields(req.body);
    if (problem) return send(res, problem);
    const actor = actorOf(req.user);
    const outcome = await db.transaction(store => save(store, null, {
      ...data, "Review state": "Draft", version: 1, editedBy: actor, approvals: [], createdBy: actor,
      createdAt: new Date().toISOString(),
    }, { title: "Draft policy", action: "create", version: 1 }, actor));
    send(res, outcome);
  });

  app.post("/api/policies/:id/draft", writer, validId, async (req, res) => {
    const actor = actorOf(req.user);
    send(res, await withPolicy(req, async (store, policy) => {
      const { data, problem } = draftFields(req.body, policy);
      if (problem) return problem;
      const contentChanged = CONTENT.some(k => data[k] !== (policy[k] ?? ""));
      const metaChanged = META.some(k => data[k] !== (policy[k] ?? ""));
      if (!contentChanged && !metaChanged) return fail(409, "no-change", "Nothing changed since the last save.");
      const state = policy["Review state"] || "Draft";
      const next = { ...policy, ...data };
      if (state === "Approved" && !contentChanged) {
        // Governance details only. The published text, version and acknowledgements stay as they are.
        next.changeNote = policy.changeNote || "";
        return save(store, policy, next, { title: "Update policy details", action: "update", version: policy.version }, actor);
      }
      if (state === "Approved") {
        // Editing a published policy starts the next version. The published snapshot stays in force.
        await ensurePublication(store, policy, { publishedAt: policy.publishedAt || iso(policy.updated), backfilled: !policy.publishedAt });
        Object.assign(next, { version: (Number(policy.version) || 1) + 1 });
        if (!Object.hasOwn(req.body ?? {}, "changeNote")) next.changeNote = "";
        for (const key of ["publishedAt", "publishedVersion", "submittedAt", "submittedBy"]) delete next[key];
      }
      Object.assign(next, { "Review state": "Draft", approvals: [], approvedBy: undefined, editedBy: contentChanged ? actor : policy.editedBy || actor,
        returnNote: state === "In review" ? policy.returnNote : undefined });
      for (const key of ["approvedBy", "returnNote"]) if (next[key] === undefined) delete next[key];
      return save(store, policy, next, { title: state === "Approved" ? "Start policy revision" : "Save policy draft",
        action: state === "Approved" ? "revise" : "update", version: next.version }, actor);
    }));
  });

  app.post("/api/policies/:id/submit", writer, validId, async (req, res) => {
    const actor = actorOf(req.user);
    send(res, await withPolicy(req, async (store, policy) => {
      if ((policy["Review state"] || "Draft") !== "Draft") return fail(409, "not-draft", "Only a draft can be sent for review.");
      if (!String(policy["Policy text"] || "").trim()) return fail(400, "text-required", "Write the policy text before sending it for review.");
      if (!String(policy.Owner || "").trim()) return fail(400, "owner-required", "Name an owner before sending the policy for review.");
      if (policy.Approver && lower(policy.Approver) === lower(policy.editedBy))
        return fail(400, "approver-is-author", "The named approver wrote this version. Name someone else to approve it.");
      const next = { ...policy, "Review state": "In review", approvals: [], submittedAt: new Date().toISOString(), submittedBy: actor };
      delete next.returnNote;
      return save(store, policy, next, { title: "Send policy for review", action: "submit", version: policy.version }, actor);
    }));
  });

  app.post("/api/policies/:id/approve", adminOnly, validId, async (req, res) => {
    const actor = actorOf(req.user);
    const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
    if (note.length > LIMITS.note) return send(res, fail(400, "note-too-long", "Shorten the approval note."));
    const required = Number((await db.list("company"))[0]?.approvalCount || 1);
    send(res, await withPolicy(req, async (store, policy) => {
      if (policy["Review state"] !== "In review") return fail(409, "not-in-review", "Send the policy for review before approving it.");
      if (!req.user.local && lower(policy.editedBy) === lower(actor))
        return fail(403, "author-cannot-approve", "You wrote this version. Someone else must approve it.");
      if ((policy.approvals || []).some(a => lower(a.actor) === lower(actor)))
        return fail(409, "already-approved", "You already approved this version.");
      const state = applyNamedApprover(approvalState(policy, actor, required, req.user.local), policy, req.user.local);
      const approvals = state.approvals.map(a => lower(a.actor) === lower(actor) && note ? { ...a, note } : a);
      const next = { ...policy, approvals, "Review state": state["Review state"] };
      if (state["Review state"] !== "Approved") {
        delete next.approvedBy;
        const saved = await save(store, policy, next, { title: "Approve policy version", action: "approve", version: policy.version }, actor);
        const waiting = state.waitingFor ? "Approval recorded. Waiting for the named approver, " + state.waitingFor + "."
          : "Approval recorded. " + (required - new Set(approvals.map(a => lower(a.actor))).size) + " more approval needed.";
        return { ...saved, body: { ...saved.body, message: waiting } };
      }
      const publishedAt = new Date().toISOString();
      Object.assign(next, { approvedBy: state.approvedBy, publishedAt, publishedVersion: policy.version });
      if (!next["Review date"]) next["Review date"] = renewalDate(next) || "";
      await store.put("events", { title: "Approve policy version", kind: "policies", record: policy.id, action: "approve", version: policy.version, actor });
      const snapshot = await ensurePublication(store, { ...next, id: policy.id }, { publishedAt, publishedBy: actor });
      await supersedeCampaigns(store, policy.id, policy.version, actor);
      const saved = await save(store, policy, next, { title: "Publish policy version", action: "publish", version: policy.version, digest: snapshot.digest }, actor);
      return { ...saved, body: { ...saved.body, digest: snapshot.digest, message: "Version " + policy.version + " is published." } };
    }));
  });

  app.post("/api/policies/:id/return", adminOnly, validId, async (req, res) => {
    const actor = actorOf(req.user);
    const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
    if (!note || note.length > LIMITS.note) return send(res, fail(400, "note-required", "Explain what needs to change."));
    send(res, await withPolicy(req, async (store, policy) => {
      if (policy["Review state"] !== "In review") return fail(409, "not-in-review", "Only a policy in review can be returned.");
      const next = { ...policy, "Review state": "Draft", approvals: [], returnNote: note, returnedBy: actor, returnedAt: new Date().toISOString() };
      return save(store, policy, next, { title: "Return policy to draft", action: "return", version: policy.version }, actor);
    }));
  });

  app.post("/api/policies/:id/renew", adminOnly, validId, async (req, res) => {
    const actor = actorOf(req.user);
    const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
    const requested = typeof req.body?.nextReview === "string" ? req.body.nextReview.trim() : "";
    if (!note || note.length > LIMITS.note) return send(res, fail(400, "note-required", "Record what the review confirmed."));
    const day = currentDay();
    if (requested && (!validDay(requested) || requested <= day))
      return send(res, fail(400, "invalid-next-review", "Choose a future date for the next review."));
    send(res, await withPolicy(req, async (store, policy) => {
      if (policy["Review state"] !== "Approved")
        return fail(409, "not-published", "Renew the published version. A revision in progress is approved through review instead.");
      const nextReview = requested || renewalDate(policy, day);
      if (!nextReview) return fail(400, "next-review-required", "Choose the next review date or set a review frequency.");
      await ensurePublication(store, policy, { publishedAt: policy.publishedAt || iso(policy.updated), backfilled: !policy.publishedAt });
      const renewals = [...(Array.isArray(policy.renewals) ? policy.renewals : []),
        { at: new Date().toISOString(), by: actor, note, version: policy.version, previous: policy["Review date"] || "", next: nextReview }]
        .slice(-LIMITS.renewals);
      const next = { ...policy, "Review date": nextReview, lastReviewedAt: renewals.at(-1).at, lastReviewedBy: actor, renewals };
      return save(store, policy, next, { title: "Renew policy", action: "renew", version: policy.version }, actor);
    }));
  });

  app.post("/api/policies/:id/campaigns", writer, validId, async (req, res) => {
    const actor = actorOf(req.user);
    const audience = req.body?.audience === "team" ? "team" : req.body?.audience === "everyone" ? "everyone" : null;
    const team = typeof req.body?.team === "string" ? req.body.team.trim() : "";
    const dueDate = typeof req.body?.dueDate === "string" ? req.body.dueDate.trim() : "";
    if (!audience || (audience === "team" && !team)) return send(res, fail(400, "invalid-audience", "Choose everyone or one team."));
    if (!validDay(dueDate) || dueDate < currentDay()) return send(res, fail(400, "invalid-due-date", "Choose a due date from today onwards."));
    send(res, await withPolicy(req, async (store, policy) => {
      const versions = await store.list(VERSION_KIND);
      const current = currentPublication(policy, versions);
      if (!current) return fail(409, "not-published", "Publish a version before asking people to acknowledge it.");
      const published = current.virtual ? await ensurePublication(store, policy, { publishedAt: current.publishedAt, backfilled: true }) : current;
      if ((await store.list(CAMPAIGN_KIND)).some(c => c.policy === policy.id && c.status === "Open"))
        return fail(409, "campaign-open", "Close the open campaign for this policy first.");
      const recipients = campaignRecipients(await store.list("people"), { audience, team });
      if (!recipients.length) return fail(400, "no-recipients", "No active people with an email match this audience. Add them in People first.",
        { fix: { href: "/people", label: "Open People" } });
      if (recipients.length > LIMITS.recipients) return fail(400, "too-many-recipients", "Split this campaign by team.");
      const campaign = { title: published.title + " v" + published.version, policy: policy.id, version: Number(published.version),
        digest: published.digest, audience, team: audience === "team" ? team : "", dueDate, recipients, status: "Open",
        createdAt: new Date().toISOString(), createdBy: actor };
      const id = await store.put(CAMPAIGN_KIND, campaign);
      await store.put("events", { title: "Start acknowledgement campaign", kind: "policies", record: policy.id, action: "campaign",
        campaign: id, version: campaign.version, actor });
      return { status: 200, body: { id, recipients: recipients.length } };
    }, { revision: false }));
  });

  app.post("/api/policies/:id/campaigns/:campaign/close", writer, validId, async (req, res) => {
    const actor = actorOf(req.user);
    if (!ID.test(req.params.campaign)) return res.sendStatus(404);
    send(res, await withPolicy(req, async store => {
      const campaign = await store.lockRecord(CAMPAIGN_KIND, req.params.campaign);
      if (!campaign || campaign.policy !== req.params.id) return fail(404, "not-found", "This campaign no longer exists.");
      if (campaign.status !== "Open") return fail(409, "campaign-closed", "This campaign is already closed.");
      const progress = campaignProgress(campaign, await store.list("acknowledgements"));
      await store.put(CAMPAIGN_KIND, { ...strip(campaign), status: "Closed", closedAt: new Date().toISOString(), closedBy: actor,
        summary: { total: progress.total, acknowledged: progress.acknowledged, pending: progress.pending.length } }, campaign.id);
      await store.put("events", { title: "Close acknowledgement campaign", kind: "policies", record: req.params.id, action: "campaign-close",
        campaign: campaign.id, version: campaign.version, actor });
      return { status: 200, body: { id: campaign.id, acknowledged: progress.acknowledged, pending: progress.pending.length } };
    }, { revision: false }));
  });

  app.post("/api/policies/:id/acknowledge", staffOnly, validId, async (req, res) => {
    const actor = actorOf(req.user);
    const version = Number(req.body?.version);
    const digest = req.body?.digest;
    if (!Number.isSafeInteger(version) || version < 1 || typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest))
      return send(res, fail(400, "invalid-acknowledgement", "Open the published version and acknowledge it from there."));
    send(res, await withPolicy(req, async (store, policy) => {
      const current = currentPublication(policy, await store.list(VERSION_KIND));
      if (!current || Number(current.version) !== version)
        return fail(409, "not-current", "A newer version is in force. Read it before acknowledging.",
          { fix: { href: "/policies?policy=" + policy.id, label: "Open the current version" } });
      if (current.digest !== digest)
        return fail(409, "text-changed", "The text you read is not the published text. Reload and read it again.",
          { fix: { href: "/policies?policy=" + policy.id, label: "Reload the policy" } });
      const published = current.virtual ? await ensurePublication(store, policy, { publishedAt: current.publishedAt, backfilled: true }) : current;
      const acks = await store.list("acknowledgements");
      const existing = acks.find(a => a.policy === policy.id && Number(a.version) === version && lower(a.actor) === lower(actor));
      if (existing) return { status: 200, body: { ok: true, already: true, at: existing.at || iso(existing.updated) } };
      const campaign = (await store.list(CAMPAIGN_KIND)).find(c => c.policy === policy.id && c.status === "Open" &&
        Number(c.version) === version && c.recipients?.some(r => lower(r.email) === lower(actor)));
      const at = new Date().toISOString();
      await store.put("acknowledgements", { title: published.title, policy: policy.id, version, actor, digest: published.digest, at,
        ...(campaign && { campaign: campaign.id }) });
      await store.put("events", { title: "Acknowledge policy", action: "acknowledge", kind: "policies", record: policy.id, version, actor,
        ...(campaign && { campaign: campaign.id }) });
      return { status: 200, body: { ok: true, at } };
    }, { revision: false }));
  });
}
