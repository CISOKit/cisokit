/** Staff reminder queue, delivery and program reporting. */
import { redact } from "./instance-logs.mjs";
import { validDate } from "./audit-period.mjs";
import { vendorDue } from "./collectors.mjs";
import { mailbox, isMailConfigured } from "./mailer.mjs";
import { coverage, frameworkRows, fileDeadlines } from "./coverage.mjs";
import { frameworkState } from "./framework-packs.mjs";
import { requirements } from "./model.mjs";
import { riskAssessment } from "./risk-register.mjs";
import { redactAuditPayload, sendWebhook } from "./siem-audit.mjs";

const open = row => !/^(done|closed|complete|completed|resolved)$/i.test(String(row.Status || "").trim());
const day = time => new Date(time).toISOString().slice(0, 10);
function timestamp(value) {
  if (value instanceof Date) return value.getTime();
  // Date.parse alone normalizes impossible dates such as February 31.
  if (typeof value !== "string" || !validDate(value.slice(0,10)) ||
      (value.length !== 10 && !/T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value.slice(10)))) return NaN;
  return Date.parse(value);
}
function after(time, days) {
  return Number.isFinite(time) ? day(time + days * 86400000) : null;
}

export function reminders(records, now = Date.now(), days = 14) {
  const today = day(now), end = day(Number(now) + days * 86400000);
  const tests = new Map();
  for (const test of records["control-tests"] || []) {
    if (test.result === "Not run") continue;
    const at = timestamp(test.recordedAt || test.at);
    if (at <= now && at > (tests.get(test.control) ?? -Infinity)) tests.set(test.control, at);
  }
  // An explicit assignment replaces only the same control's same-day cadence.
  // Distinct assignments retain their own IDs even when two testers share a deadline.
  const assigned = r => r.source === "assigned" && ["Scheduled","In progress"].includes(r.status);
  const dates = new Set((records["control-tests"] || []).filter(assigned).map(r => r.control + ":" + r.dueDate));
  const due = {
    "control-tests": r => assigned(r) && r.dueDate,
    controls: r => {
      if (!/^[1-9]\d{0,3}$/.test(r["Cadence days"])) return null;
      const last = r["Test result"] === "Not run" ? null : r["Last tested"];
      const at = timestamp(last);
      const latest = Math.max(at <= now ? at : -Infinity, tests.get(r.id) ?? -Infinity);
      if (!Number.isFinite(latest)) return last ? null : today;
      return after(latest, Number(r["Cadence days"]));
    },
    policies: r => r["Review date"] || after(timestamp(r.approvals?.at(-1)?.at || r.updated), 365),
    vendors: r => r["Review date"] || (Number.isFinite(timestamp(r.reviewedAt)) && vendorDue(r)),
    risks: r => r["Review date"],
    actions: r => open(r) && r["Due date"],
  };
  const items = [];
  for (const [kind, date] of Object.entries(due)) {
    for (const row of records[kind] || []) {
      const dueDate = date(row);
      if (typeof dueDate !== "string" || !validDate(dueDate) || dueDate > end) continue;
      if (kind === "controls" && dates.has(row.id + ":" + dueDate)) continue;
      items.push({kind, id:row.id, title:row.title, dueDate, owner:row.Owner || "",
        state:dueDate < today ? "overdue" : "upcoming", href:kind === "control-tests" ? "/controls#run-" + encodeURIComponent(row.id) : "/" + kind + "#" + encodeURIComponent(row.id)});
    }
  }
  return items.sort((a,b) => a.dueDate.localeCompare(b.dueDate));
}

export async function deliverReminders(url, items, send = sendWebhook) {
  if (!url) return false;
  const overdue = items.filter(i => i.state === "overdue").length;
  const digest = {overdue, upcoming:items.length - overdue,
    items:items.map(({kind,title,dueDate,state}) => ({kind, dueDate, state,
      title:typeof title !== "string" || /password|secret|token|bearer|credential|api.?key|private.?key|https?:\/\//i.test(title)
        ? "[redacted]" : redactAuditPayload(redact(title))}))};
  await send(url, null, JSON.stringify(digest), false);
  return true;
}

function breakdown(rows, key) {
  const counts = new Map();
  for (const row of rows) {
    const label = row[key] || "Unspecified";
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return Array.from(counts, ([label, count]) => label + ": " + count);
}

export function programSections(data, items) {
  const section = (heading, lines) => ({heading, lines:lines.length ? lines : ["None"]});
  const score = r => riskAssessment(r).inherentScore || 0;
  const risks = data.risks.filter(open).sort((a,b) => score(b) - score(a));
  const actions = data.actions.filter(open).sort((a,b) => (a["Due date"] || "z").localeCompare(b["Due date"] || "z"));
  return [
    section("Control status breakdown", breakdown(data.controls, "Status")),
    section("Open and overdue reminders", items.map(i => [i.dueDate, i.state, i.kind, i.title].join(" - "))),
    section("Top open risks", risks.slice(0,5).map(r => r.title + " - inherent score " + (score(r) || "unrated"))),
    section("Open remediation actions", actions.map(r => r.title + " - " + (r["Due date"] || "No due date"))),
    section("Vendor risk tiers", breakdown(data.vendors, "Tier")),
    section("Active audit status", data.audits.filter(a => !a.closedAt).map(a => {
      const requests = data.auditor.filter(r => r.Audit === a.id).map(r => ({
        Status:r.Status === "Responded" ? (r.resubmittedAt ? "Resubmitted" : "Submitted") : r.Status,
      }));
      return a.title + " - " + (breakdown(requests, "Status").join(", ") || "No requests");
    })),
  ];
}

async function rollups(data) {
  const {loadedFrameworks} = await frameworkState({list:async kind => data[kind]});
  if (loadedFrameworks.length) return {heading:"Framework coverage", lines:loadedFrameworks.map(f =>
    f.shortName + ": " + f.totals.Covered + " covered, " + f.totals.Partial + " partial, " + f.totals.Gap + " gaps")};
  const {rows} = coverage({requirements, controls:data.controls, crosswalk:data["control-crosswalk"],
    evidence:data["evidence-vault"], mapping:data["evidence-mapping"], exceptions:data.exceptions});
  const groups = new Map();
  for (const {library,status} of frameworkRows(rows)) {
    if (!groups.has(library)) groups.set(library, {Covered:0, Partial:0, Gap:0});
    groups.get(library)[status]++;
  }
  return {heading:"Framework coverage", lines:Array.from(groups, ([name,c]) =>
    name + ": " + c.Covered + " covered, " + c.Partial + " partial, " + c.Gap + " gaps")};
}

export function printable(sections) {
  const escape = value => String(value).replace(/[&<>"']/g, c =>
    ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"})[c]);
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Executive summary</title>
<style>body{max-width:48rem;margin:2rem auto;padding:0 1rem;color:#172c40;font:11pt/1.5 system-ui;overflow-wrap:anywhere}
h2{font-size:14pt;border-bottom:1px solid #adc0cc;break-after:avoid}li{break-inside:avoid}
@media print{body{margin:0;padding:0}@page{margin:18mm}}</style>
<h1>Executive summary</h1><p>Generated ${day(Date.now())} UTC. Coverage is not an audit opinion.</p>
${sections.map(s => "<h2>" + escape(s.heading) + "</h2><ul>" +
    s.lines.map(line => "<li>" + escape(line) + "</li>").join("") + "</ul>").join("")}</html>`;
}

export async function emailOwners(db,items,notify,template,link) {
  const counts = {attempted:0,sent:0,unresolved:0};
  const normalize = value => typeof value === "string" ? value.trim().toLowerCase() : "";
  try {
    const names = new Map(), addresses = new Map(), groups = new Map();
    for (const person of await db.list("people")) {
      for (const [index,value] of [[names,person.title],[addresses,person.Email]]) {
        const key = normalize(value);
        if (key) index.set(key,index.has(key) ? null : person);
      }
    }
    for (const item of items) {
      const owner = normalize(item.owner);
      const match = (mailbox(owner) ? addresses : names).get(owner);
      const recipient = match === undefined ? item.owner : match?.Email;
      if (typeof item.owner !== "string" || /\p{Cc}/u.test(item.owner) || !mailbox(recipient) ||
          (match && addresses.get(normalize(recipient)) !== match) ||
          /^(left|inactive|departed|disabled|terminated)$/i.test(normalize(match?.Status))) {
        counts.unresolved++;
        continue;
      }
      const key = normalize(recipient);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(item);
    }
    const queue = groups.entries();
    async function worker() {
      for (const [to,rows] of queue) {
        const detail = template === "reminders" ? rows.map(row=>row.kind+" due "+row.dueDate).join("\n") : "";
        const result = await notify(template,to,link,detail);
        if (result.attempted) counts.attempted++;
        if (result.sent) counts.sent++;
      }
    }
    await Promise.all(Array.from({length:4},worker));
  } catch { counts.unresolved = items.length; }
  return counts;
}

export function mountProgram(app, {db, env, staffOnly, adminOnly, actorOf, notify, origin, send = sendWebhook}) {
  async function load(extra = []) {
    const kinds = ["controls","control-tests","policies","vendors","risks","actions", ...extra];
    return Object.fromEntries(await Promise.all(kinds.map(async k => [k, await db.list(k)])));
  }
  app.get("/api/reminders", staffOnly, async (req,res) => {
    res.json(reminders(await load()));
  });
  app.post("/api/reminders/send", adminOnly, async (req,res) => {
    if (Object.hasOwn(req.body ?? {},"sendEmail")) {
      if (req.body.sendEmail !== true || !isMailConfigured(env)) return res.json({sent:false,configured:false});
      const data = await load(["evidence-vault","evidence-mapping"]);
      const items = reminders(data).filter(row=>row.state === "overdue");
      for (const file of fileDeadlines(data["evidence-vault"],data.controls,data["evidence-mapping"])) {
        if (!file.practice && !file.archivedAt && !file.supersededBy && file.source !== "replay" && Date.parse(file.expiresAt) < Date.now())
          items.push({kind:"evidence",owner:file.Owner,dueDate:file.expiresAt.slice(0,10)});
      }
      const email = await emailOwners(db,items,notify,"reminders",origin+"/my-items");
      return res.json({sent:email.sent > 0,email});
    }
    const url = env.REMINDER_WEBHOOK_URL?.trim();
    if (!url) return res.json({sent:false});
    const items = reminders(await load());
    try {
      await deliverReminders(url, items, send);
    } catch {
      return res.status(502).json({sent:false});
    }
    await db.put("events", {title:"Reminder digest sent", kind:"actions", action:"send", actor:actorOf(req.user), count:items.length});
    res.json({sent:true});
  });
  app.get("/api/executive-summary", staffOnly, async (req,res) => {
    const json = req.query.format === "json";
    const sources = ["frameworks","framework-requirements","setup","control-crosswalk","evidence-vault","evidence-mapping","exceptions"];
    const data = await load(["audits","auditor", ...sources]);
    const items = reminders(data), sections = [await rollups(data), ...programSections(data, items)];
    res.set("Cache-Control","no-store");
    if (json) return res.json({items, sections, digestEnabled:req.user.role === "admin" && !!env.REMINDER_WEBHOOK_URL?.trim()});
    res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'")
      .type("html").send(printable(sections));
  });
}
