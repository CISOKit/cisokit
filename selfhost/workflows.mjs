/**
 * Session scope, external reader projections and workflow decisions.
 * Request access depends on both the recipient and the current audit assignment.
 */
import { outside } from "./policy.mjs";

export const emailPattern = /^[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,}$/i;
const inactive = /^(left|inactive|departed)$/i;

// Public Trust Center access request. Returns the record to store, or null when the body is invalid.
export function trustRequest(body) {
  const { email, title, reason } = body ?? {};
  for (const field of ["name","documents"]) {
    if (body?.[field] !== undefined && (typeof body[field] !== "string" || body[field].length > 500)) return null;
  }
  if (
    typeof email !== "string" ||
    !emailPattern.test(email.trim()) ||
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 200 ||
    (reason !== undefined && (typeof reason !== "string" || reason.length > 2000))
  )
    return null;
  return {
    title: title.trim(),
    Email: email.trim().toLowerCase(),
    Reason: (reason || "").trim(),
    ...(body.name?.trim() && {requester:body.name.trim()}),
    ...(body.documents?.trim() && {requested:body.documents.trim()}),
    Status: "Pending",
  };
}

// Staff decision on a pending request. Returns an HTTP status on refusal, or the updated record.
export function decideTrustRequest(request, decision) {
  if (!["approve", "decline"].includes(decision)) return { status: 404 };
  if (!request) return { status: 404 };
  if (!["Pending","Preapproved"].includes(request.Status)) return { status: 409 };
  const { id, updated, ...data } = request;
  return { id, record: { ...data, Status: decision === "approve" ? "Approved" : "Declined" } };
}

export function assignedRequest(user, row) {
  return user.role === "auditor" && !!user.email &&
    row["Auditor email"]?.trim().toLowerCase() === user.email.toLowerCase() &&
    (!user.invite || (!!user.audit && user.audit === row.Audit));
}

export function assignedAudit(user, audit) {
  return !!audit && assignedRequest(user, {Audit:audit.id, "Auditor email":audit["Auditor email"]});
}

export function auditorContext(audit, controls, links, requirements = []) {
  const control = audit.Control && controls.find(c => c.id === audit.Control);
  const mapped = control ? [
    ...links.filter(link => link.Control === control.id).map(link => requirements.find(r => r.id === link.Requirement)?.title || link.Requirement),
    ...requirements.filter(r => Array.isArray(r.controls) && r.controls.includes(control.id)).map(r => r.title),
  ] : [];
  return {
    scope: audit.Scope || "",
    control: control?.title || "",
    requirements: [...new Set(mapped.filter(Boolean))],
  };
}

function sharedComment(c) {
  return c && typeof c.message === "string" &&
    !c.internal && !c.internalOnly && !c.staffOnly && !c.private && !c.isInternal && !c.isPrivate &&
    (c.visibility === undefined || ["public","shared"].includes(c.visibility)) &&
    (c.action === undefined || ["comment","return"].includes(c.action));
}

function auditorRequest(row) {
  const fields = ["id","Audit","title","Status","Due date","Evidence request","Sample","Method",
    "Response","mode","form","evidenceDigest","resubmittedAt","canAccept","version","uploadedAt"];
  const result = Object.fromEntries(fields.filter(key => Object.hasOwn(row,key)).map(key => [key,row[key]]));
  result.file = !!row.objectId;
  result.comments = (Array.isArray(row.comments) ? row.comments : []).filter(sharedComment)
    .map(({author,role,at,message,action}) => ({author,role,at,message,action}));
  return result;
}

export function eligibleStatement(email, row) {
  return row.Audience==="NDA approved" && !!email &&
    (row.Readers==="Every approved reader" || row["Approved email"]?.trim().toLowerCase()===email.toLowerCase());
}

// What an auditor or NDA reader may see of a register. Staff rows pass through unchanged.
export function visibleRows(user, kind, rows) {
  if (!outside(user.role)) return rows;
  const email = String(user.email || "").toLowerCase();
  return rows
    .filter((r) =>
      kind === "auditor"
        ? assignedRequest(user, r)
        : r.Audience === "Public" ||
          (user.role==="guest" && user.nda && eligibleStatement(email,r) &&
            (!user.invite || user.documents?.includes(r.id))),
    )
    .map(row =>
      kind === "trust"
        ? { title: row.title, Statement: row.Statement, Audience: row.Audience }
        : auditorRequest(row),
    );
}

// Access review campaign: one pending entry per active person who has no open entry for the system.
export function campaignEntries(people, existing, system, campaign) {
  const name = typeof system === "string" ? system.trim() : "";
  if (!name || system.length > 200) return null;
  const entries = [];
  const pending = new Set(existing.filter(a => a.System === name && (!a.Decision || a.Decision === "Pending"))
    .map(a => a.Account?.toLowerCase()));
  for (const person of people) {
    if (!person.Email || inactive.test(person.Status || "")) continue;
    const account = person.Email.toLowerCase();
    if (pending.has(account)) continue;
    pending.add(account);
    entries.push({
      title: "Review " + person.title + " on " + name,
      Reviewer: "",
      Account: person.Email,
      System: name,
      Decision: "Pending",
      campaign,
    });
  }
  return entries;
}

// A rejected access decision opens one remediation item for the reviewer.
export function revocationAction(data, previous, now = Date.now()) {
  if (data.Decision !== "Rejected" || previous?.Decision === "Rejected") return null;
  return {
    title: "Remove access for " + (data.Account || data.title) + (data.System ? " on " + data.System : ""),
    Owner: data.Reviewer,
    "Due date": new Date(now + 7 * 86400000).toISOString().slice(0, 10),
    Status: "Open",
  };
}

export function publicTrust(rows, controls, tests, now = Date.now()) {
  const latest = new Map();
  for (const test of tests) {
    const time = Date.parse(test.at);
    if (Number.isFinite(time) && time > (latest.get(test.control)?.time ?? -Infinity))
      latest.set(test.control, { time, result: test.result });
  }
  const byId = new Map(controls.map(c => [c.id, c]));
  return rows.filter(r => r.Audience === "Public").map(({title, Statement, Control}) => {
    const row = {title, Statement};
    if (!Control) return row;
    const control = byId.get(Control);
    const test = control && latest.get(Control);
    const fresh = test && test.time <= now && now - test.time <= Number(control["Cadence days"] || 30) * 86400000;
    row.monitoring = {
      state: !test || test.result === "Not run" ? "Not tested" :
        fresh && test.result === "Passed" ? "Passing" : "Needs attention",
      checked: test ? new Date(test.time).toISOString().slice(0,10) : null,
    };
    return row;
  });
}

export function publishedCounts(rows, controls, tests, now) {
  const ids = new Set(controls.map(c => c.id));
  const unique = new Map(rows.filter(r => r.Audience === "Public" && ids.has(r.Control)).map(r => [r.Control, r]));
  const counts = {Passing:0, "Needs attention":0, "Not yet tested":0};
  for (const {monitoring} of publicTrust([...unique.values()],controls,tests,now))
    counts[monitoring.state === "Not tested" ? "Not yet tested" : monitoring.state]++;
  return counts;
}

// Area labels come from the starter catalog. Never project control or evidence titles.
const areaNames = new Map(Object.entries({
  ACC:"Access", DAT:"Data protection", RES:"Recovery", SUP:"Suppliers",
  OPS:"Operations", GOV:"Governance", AST:"Assets",
}));
export function publicAreas(rows, controls, tests, now) {
  const linked = new Set(rows.filter(r => r.Audience === "Public" && r.Control).map(r => r.Control));
  const selected = controls.filter(c => linked.has(c.id));
  const summaries = publicTrust(selected.map(c => ({Audience:"Public", Control:c.id})), selected, tests, now);
  const areas = new Map();
  for (const [i, control] of selected.entries()) {
    const code = /^CTL-([A-Z]{3})-/.exec(control.key || "")?.[1];
    const name = areaNames.get(code) || "Other controls";
    const {state, checked} = summaries[i].monitoring;
    const area = areas.get(name) || {name, state:"Passing", checked:null};
    if (state === "Needs attention") area.state = state;
    if (state === "Not tested" && area.state === "Passing") area.state = "Not monitored";
    if (checked && (!area.checked || checked > area.checked)) area.checked = checked;
    areas.set(name, area);
  }
  return [...areas.values()].sort((a,b) => a.name.localeCompare(b.name));
}

export function monitoringStatus(rows) {
  const bound = rows.filter(r => r.monitoring);
  return !bound.length ? "Unknown" : bound.every(r => r.monitoring.state === "Passing") ? "Operational" : "Needs attention";
}

export function approvalState(version, actor, required, local = false) {
  const approvals = [...(version.approvals || [])];
  if ((actor !== version.editedBy || (local && required === 1)) && !approvals.some(a => a.actor === actor))
    approvals.push({actor, at: new Date().toISOString()});
  const approved = new Set(approvals.map(a => a.actor)).size >= required;
  return { approvals, "Review state": approved ? "Approved" : "In review", approvedBy: approved ? approvals.at(-1).actor : undefined };
}

export function questionnaireRound(vendor, template) {
  const rounds = vendor.rounds || [];
  return { number: rounds.length + 1, opened: new Date().toISOString(),
    items: template.map((question, i) => {
      const answer = !rounds.length && vendor["Answer " + (i + 1)] || "";
      return { question, answer, evidence: "", comment: "", status: answer ? "Answered" : "Open" };
    }) };
}

export function vendorStatus(items, decision) {
  if (!items?.length) return "Not sent";
  if (items.every(i => i.status === "Accepted") && ["Approved","Rejected"].includes(decision)) return "Reviewed";
  return items.every(i => i.answer) ? "Responded" : "Sent";
}

export function reviewItems(items, incoming, evidence, actor) {
  if (!Array.isArray(incoming) || incoming.length !== items.length) throw Error("Wrong round");
  return items.map((item, i) => {
    const {question, answer, comment, status, evidence: id} = incoming[i];
    if (question !== item.question || ![answer, comment, id].every(v => typeof v === "string" && v.length <= 16000)
      || (id && !evidence.has(id)) || !["Open","Answered","Accepted","Follow up"].includes(status)
      || (status === "Follow up" && !comment.trim())
      || (!answer.trim() && status !== "Open")) throw Error("Invalid answer");
    const next = {question, answer: answer.trim(), comment: comment.trim(), evidence:id,
      status: answer.trim() && status === "Open" ? "Answered" : status};
    if (Object.keys(next).every(k => item[k] === next[k])) return item;
    return {...next, reviewer: actor, at:new Date().toISOString()};
  });
}
