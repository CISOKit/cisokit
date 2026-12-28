// Continuous evidence collectors. Each check reads state, never changes it, and returns
// { result: "Passed" | "Failed" | "Error" | "Not run", detail }. Details hold counts only, never record values.
import { targets } from "./policy-exceptions.mjs";
import { directoryChecks } from "./collectors-adapters.mjs";
import { recordReceipts, sealPopulations, POPULATION, AWS_SCOPE } from "./collectors-receipts.mjs";
import { needsReviewDate } from "./coverage.mjs";
import { awsChecks } from "./aws-checks.mjs";
import { idpChecks } from "./idp-checks.mjs";
import { githubChecks } from "./github-checks.mjs";
import { redact } from "./crypto.mjs";
import { choices, singleton } from "./model.mjs";

const DAY = 86400000;
const passed = (detail) => ({ result: "Passed", detail });
const failed = (detail) => ({ result: "Failed", detail });
const notRun = (detail) => ({ result: "Not run", detail });
const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
const today = (now) => new Date(now).toISOString().slice(0, 10);
export function vendorDue(vendor) {
  if (vendor["Review date"]) return vendor["Review date"];
  const days = {Critical:180,High:365,Medium:365,Low:730}[vendor.Tier];
  const reviewed = Date.parse(vendor.reviewedAt);
  return days && Number.isFinite(reviewed) ? today(reviewed+days*DAY) : null;
}
const closed = (status) => /^(done|closed|complete|completed|resolved)$/i.test(status || "");

// Source adapters supply aggregate counts. Never propagate provider responses or error text.
export function countCheck({ id, collector, label, read }) {
  return { id, collector, label, async run(ctx) {
    const counts = await read(ctx);
    if (counts == null) return notRun("Source unavailable");
    const { total, violations } = counts;
    if (![total, violations].every(n => Number.isSafeInteger(n) && n >= 0) || violations > total)
      throw Error("Invalid counts");
    if (!total) return notRun("No records reported");
    return (violations ? failed : passed)(violations + " of " + total + " need review");
  }};
}

export function defineCheck(check, registered) {
  if (!/^[a-z0-9-]{3,64}$/.test(check.id) || registered.has(check.id) ||
      !["instance","directory","program","aws","github","idp","entra","google"].includes(check.collector) ||
      !check.label || typeof check.run !== "function") throw Error("Invalid check");
  registered.add(check.id);
  return {...check, async run(ctx) {
    const outcome = await check.run(ctx);
    const {result, detail, total, failures, accounts} = outcome;
    const items = outcome[POPULATION] ?? outcome.items;
    if (!choices["Test result"].includes(result) || typeof detail !== "string" || detail.length > 200 ||
        redact(detail) !== detail) throw Error("Invalid result");
    const row = {result, detail, ...(total == null ? {} : {total, failures}), ...(accounts ? {accounts} : {})};
    // Item identifiers stay off every serialized view of the row. Only the sealing step reads them.
    if (Array.isArray(items) && total != null) row[POPULATION] = items;
    if (outcome[AWS_SCOPE]) row[AWS_SCOPE] = outcome[AWS_SCOPE];
    return row;
  }};
}
const registered = new Set();
export const checks = [
  countCheck({
    id: "asset-inventory",
    collector: "program",
    label: "Every asset has an owner and a location",
    async read(ctx) {
      const assets = await ctx.list("assets");
      return { total: assets.length, violations: assets.filter(a => !a.Owner?.trim() || !a.Location?.trim()).length };
    },
  }),
  countCheck({
    id: "directory-inactive-members",
    collector: "directory",
    label: "Directory group members have active accounts",
    async read(ctx) {
      const users = new Set((await ctx.list("Users")).filter(user => user.active).map(user => user.id));
      const members = new Set((await ctx.list("Groups")).filter(group => group.active !== false).flatMap(group => (group.members || []).map(member => member.value)));
      return { total: members.size, violations: [...members].filter(id => !users.has(id)).length };
    },
  }),
  {
    id: "instance-sealed",
    collector: "instance",
    label: "Evidence objects are sealed with the current data key",
    async run(ctx) {
      if (!ctx.canary) return notRun("Object store not connected");
      return (await ctx.canary()) ? passed("Canary object sealed and opened") : failed("Canary object did not match");
    },
  },
  {
    id: "storage-private",
    collector: "instance",
    label: "Evidence bucket blocks public access",
    async run(ctx) {
      const checks = await ctx.inspect();
      if (!checks) return notRun("Local object store has no public endpoint");
      return checks.privateAccess ? passed("All four public access blocks are on") : failed("A public access block is off");
    },
  },
  {
    id: "storage-versioned",
    collector: "instance",
    label: "Evidence bucket keeps object versions",
    async run(ctx) {
      const checks = await ctx.inspect();
      if (!checks) return notRun("Local object store, use encrypted exports for recovery");
      return checks.versioned ? passed("Versioning is enabled") : failed("Versioning is off");
    },
  },
  {
    id: "key-rotation",
    collector: "instance",
    label: "Data keys are rotated within a year",
    async run(ctx) {
      const age = Math.floor((ctx.now - Date.parse(ctx.keyCreated)) / DAY);
      if (!Number.isFinite(age)) return notRun("Key age unknown");
      if (age > 365) return failed("Data key version " + ctx.keyVersion + " is " + age + " days old");
      if (ctx.kmsRotation) {
        const enabled = await ctx.kmsRotation();
        if (!enabled) return failed("Automatic rotation is off for the wrapping key");
      }
      return passed("Data key version " + ctx.keyVersion + " is " + age + " days old");
    },
  },
  {
    id: "export-recent",
    collector: "instance",
    label: "An encrypted export was made in the last 30 days",
    async run(ctx) {
      const events = await ctx.list("events");
      const last = events.filter((e) => e.action === "export").map((e) => Date.parse(e.updated)).sort().pop();
      if (!last) return failed("No encrypted export yet");
      const days = Math.floor((ctx.now - last) / DAY);
      return days <= 30 ? passed("Last export " + days + " days ago") : failed("Last export " + days + " days ago");
    },
  },
  {
    id: "directory-deactivated",
    collector: "directory",
    label: "People who left have no active directory account",
    async run(ctx) {
      const [people, users] = await Promise.all([ctx.list("people"), ctx.list("Users")]);
      if (!people.length && !users.length) return notRun("No people or directory accounts yet");
      const active = new Set(users.filter((u) => u.active).map((u) => String(u.userName).toLowerCase()));
      const left = people.filter((p) => /^(left|inactive|departed)$/i.test(p.Status || ""));
      const open = left.filter((p) => active.has(String(p.Email || "").toLowerCase())).length;
      return open ? failed(plural(open, "person") + " marked as left still active") : passed(plural(left.length, "departure") + " checked");
    },
  },
  {
    id: "access-review-current",
    collector: "program",
    label: "Access review entries have decisions",
    async run(ctx) {
      const rows = await ctx.list("access");
      if (!rows.length) return notRun("No access review entries");
      const pending = rows.filter((r) => !r.Decision || r.Decision === "Pending").length;
      return pending ? failed(plural(pending, "entry") + " waiting for a decision") : passed(plural(rows.length, "entry") + " decided");
    },
  },
  {
    id: "vendors-reviewed",
    collector: "program",
    label: "Suppliers have a reviewed questionnaire and a decision",
    async run(ctx) {
      const rows = await ctx.list("vendors");
      if (!rows.length) return notRun("No suppliers recorded");
      const open = rows.filter((v) => v["Questionnaire status"] !== "Reviewed" || !v.Decision || v.Decision === "Pending").length;
      const overdue = rows.filter((v) => vendorDue(v) && vendorDue(v) < today(ctx.now)).length;
      if (open || overdue) return failed(plural(open, "supplier") + " not reviewed, " + overdue + " past review date");
      return passed(plural(rows.length, "supplier") + " reviewed");
    },
  },
  {
    id: "actions-overdue",
    collector: "program",
    label: "No remediation item is past due",
    async run(ctx) {
      const rows = await ctx.list("actions");
      const overdue = rows.filter((a) => !closed(a.Status) && a["Due date"] && a["Due date"] < today(ctx.now)).length;
      return overdue ? failed(plural(overdue, "item") + " past due") : passed(plural(rows.filter((a) => !closed(a.Status)).length, "open item") + " on time");
    },
  },
  {
    id: "policies-approved",
    collector: "program",
    label: "Every policy has an approved version",
    async run(ctx) {
      const rows = await ctx.list("policies");
      if (!rows.length) return notRun("No policies yet");
      const draft = rows.filter((p) => p["Review state"] !== "Approved").length;
      return draft ? failed(draft + " of " + rows.length + " policies not approved") : passed(rows.length + " of " + rows.length + " policies approved");
    },
  },
  {
    id: "policies-acknowledged",
    collector: "program",
    label: "People acknowledged the current policy versions",
    async run(ctx) {
      const [policies, acks, people] = await Promise.all([ctx.list("policies"), ctx.list("acknowledgements"), ctx.list("people")]);
      const approved = policies.filter((p) => p["Review state"] === "Approved");
      if (!approved.length) return notRun("No approved policies yet");
      const audience = people.filter(p => !/^(left|inactive|departed)$/i.test(p.Status?.trim() || ""));
      if (!audience.length) return notRun("No active people to check");
      const normalize = value => String(value || "").trim().toLowerCase();
      let short = 0;
      for (const p of approved) {
        const actors = new Set(acks.filter((a) => a.policy === p.id && a.version === p.version).map(a => normalize(a.actor)));
        if (audience.some(person => !person.Email?.trim() || !actors.has(normalize(person.Email)))) short++;
      }
      return short ? failed(short + " of " + approved.length + " approved policies below full acknowledgement") : passed("All " + approved.length + " approved policies acknowledged");
    },
  },
  {
    id: "risks-reviewed",
    collector: "program",
    label: "Open risks have a current review date",
    async run(ctx) {
      const rows = await ctx.list("risks");
      if (!rows.length) return notRun("No risks recorded");
      const stale = rows.filter((r) => needsReviewDate(r, today(ctx.now))).length;
      return stale ? failed(plural(stale, "risk") + " without a current review date") : passed(plural(rows.length, "risk") + " reviewed on schedule");
    },
  },
  ...awsChecks,
  ...githubChecks,
  ...idpChecks,
  ...directoryChecks,
].map(check => defineCheck(check, registered));

export async function runChecks(ctx, list = checks) {
  const results = [];
  let snapshot;
  if (ctx.idp) {
    const read = ctx.idp;
    ctx = {...ctx, idp: () => snapshot ??= read(ctx)};
  }
  if (ctx.aws?.session) {
    // Assume each declared role at most once per collection run. Credentials are dropped with ctx.
    const sessions = new Map(), aws = ctx.aws;
    ctx = {...ctx, aws:{...aws, session:account => {
      if (!sessions.has(account)) sessions.set(account, aws.session(account));
      return sessions.get(account);
    }}};
  }
  for (const check of list) {
    let outcome;
    try {
      outcome = await check.run(ctx);
    } catch {
      outcome = { result: "Error", detail: "Check could not complete" };
    }
    // Never let item identifiers become a plain, serializable property of a result row.
    const { items, ...summary } = outcome;
    const row = { id: check.id, collector: check.collector, label: check.label, ...(check.scope ? {scope:check.scope} : {}), ...summary };
    const population = outcome[POPULATION] ?? items;
    if (Array.isArray(population) && summary.total != null) row[POPULATION] = population;
    results.push(row);
  }
  return results;
}

// Applies results to bound controls, keeps a daily test history and raises drift on a pass to fail change.
export async function auditResults(db, results, controls, actor) {
  const rows = results.flatMap(r => targets([r],controls).map(({policy_key,control_id,subject}) =>
    ({policy_key,control_id,subject,result:r.result})));
  return db.policies.evaluate(rows,actor);
}

export async function record(db, results, now = Date.now(), actor) {
  // Seal populations first so a row that cannot be sealed is recorded as Error, never as a pass.
  const files = await sealPopulations(db, results, now);
  const [controls, snapshots, actions] = await Promise.all([db.list("controls"), db.list("snapshot"), db.list("actions")]);
  const decisions = actor || db.policies ? await auditResults(db, results, controls, actor || "System") : [];
  const previous = snapshots.find((s) => s.id === singleton)?.checks ?? {};
  const state = {};
  let drift = 0;
  for (const r of results) {
    const before = previous[r.id];
    const changed = !before || before.result !== r.result || before.detail !== r.detail || before.collector !== r.collector;
    const age = now - Date.parse(before?.at);
    const stale = !Number.isFinite(age) || age < 0 || age >= DAY;
    const bound = controls.filter((c) => c.check === r.id);
    state[r.id] = { result: r.result, detail: r.detail, collector:r.collector, controls:bound.map(c => c.id),
      at: changed || stale ? new Date(now).toISOString() : before.at };
    const evaluated = decisions.filter(d => d.policy_key === r.id);
    if (evaluated.length) state[r.id].decisions = evaluated;
    for (const control of bound) {
      // A check may already have a snapshot before setup binds the first control.
      const skipped = r.result === "Not run" || r.result === "Skipped";
      const recordTest = changed || stale || (skipped && !before?.controls?.includes(control.id)) ||
        (!skipped && !control["Last tested"]) || control["Test result"] !== r.result;
      if (recordTest) {
        const { id, updated, ...data } = control;
        await db.put("controls", { ...data, "Test result": r.result, "Last tested": skipped ? "" : new Date(now).toISOString() }, id);
      }
      if (recordTest)
        await db.put("control-tests", { title: r.label, control: control.id, check: r.id,
          source: "automated", collector: r.collector, result: r.result, detail: r.detail, at: new Date(now).toISOString() });
      const waived = rows => rows?.some(d => d.control_id === control.id && d.decision === "excepted");
      const regressed = !waived(evaluated) && (before?.result === "Passed" || waived(before?.decisions))
        && ["Failed", "Error"].includes(r.result);
      if (regressed) {
        drift++;
        await db.put("observations", { title: "Control test changed to " + r.result, control: control.id, check: r.id, previous: "Passed", detail: r.detail, observed: new Date(now).toISOString() });
        if (!actions.some((a) => a.control === control.id && !closed(a.Status)))
          await db.put("actions", {
            title: "Investigate: " + control.title,
            Owner: control.Owner || "",
            "Due date": today(now + 7 * DAY),
            Status: "Open",
            control: control.id,
          });
      }
    }
  }
  await recordReceipts(db,results,controls,now,files,decisions);
  return { state, drift };
}
