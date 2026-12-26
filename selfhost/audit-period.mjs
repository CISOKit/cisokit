/**
 * Select historical evidence for audit previews, draws and comparisons.
 * Callers supply tenant-scoped records. A dated audit uses the last version
 * available by the end of its final UTC day. Mapping receipts can support
 * requests but never enter the sample population.
 */
export function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10) === value;
}
export function validPeriod(row) {
  const start = row["Period start"], end = row["Period end"];
  return (!start && !end) || (validDate(start) && validDate(end) && start <= end);
}
// History includes metadata-only edits. Deduplicate by sealed object ID.
export function versionsFor(file, history) {
  const objects = new Map();
  for (const row of [file,...history.filter(h=>h.kind==="evidence-vault" && h.previous?.id===file.id).map(h=>h.previous)]) {
    if (row.object && !objects.has(row.object)) objects.set(row.object, {
      Evidence:file.id, Object:row.object, Digest:row.digest || null, Form:row.form || "file",
      // A metadata revision becomes available at revision time but keeps the original freshness clock.
      Uploaded:Date.parse(row.versionedAt) > Date.parse(row.uploadedAt) ? row.versionedAt : row.uploadedAt || row.updated
    });
  }
  return [...objects.values()].sort((a,b)=>Date.parse(a.Uploaded)-Date.parse(b.Uploaded))
    .map((v,i)=>({...v, Version:i+1}));
}
export function atPeriodEnd(file, history, end) {
  if (!end) return file;
  const selected = versionsFor(file,history).filter(v=>Date.parse(v.Uploaded)<Date.parse(end)+86400000).at(-1);
  const source = selected && (file.object===selected.Object ? file :
    history.find(h=>h.kind==="evidence-vault" && h.previous?.id===file.id &&
      h.previous.object===selected.Object)?.previous);
  return {...file,title:source?.title ?? file.title,object:selected?.Object,form:selected?.Form,
    digest:selected?.Digest,uploadedAt:selected?.Uploaded};
}

// The preview and the draw must use identical scope, object and UTC cutoff rules.
export function auditPopulation(audit, vault, links, history) {
  const {files,excluded} = eligibleFiles(audit,vault,links,history);
  if (files.length) return {files,eligible:files.length};
  const code = !excluded.length ? "mapping" : excluded.some(e=>e.reason==="after-period") ? "period" : "upload";
  const reason = {mapping:"no-evidence",period:"after-period",upload:"no-file"}[code];
  return {files,code,error:reasonCodes[reason][0]};
}

export const reasonCodes = {
  "no-control": ["Select a control for this audit.", "audits", "Choose a control"],
  "no-auditor": ["Enter the auditor email before drawing a sample.", "audits", "Add the auditor email"],
  "invalid-period": ["Set both dates in order or leave both blank.", "audits", "Fix the period dates"],
  "no-evidence": ["No evidence is linked to this control.", "evidence-mapping", "Map evidence to this control"],
  "no-file": ["Linked evidence needs a sealed file.", "evidence-vault", "Add a file or written attestation"],
  "after-period": ["No sealed version was available by the period end (UTC).", "audits", "Check the period end date"]
};

function eligibleFiles(audit, vault, links, history) {
  const excluded = [], population = [], files = [];
  const mapped = new Set(links.filter(l => l.Control === audit.Control && l.source!=="replay").map(l => l.Evidence));
  for (const file of vault) {
    if (file.archivedAt || file.supersededBy) continue;
    if (file.source==="replay" || !!file.practice !== !!audit.practice) continue;
    if (file.Control !== audit.Control && !mapped.has(file.id)) continue;
    const chosen = atPeriodEnd(file, history, audit["Period end"]);
    if (!chosen.object) {
      excluded.push({id:file.id, reason:file.object ? "after-period" : "no-file"});
      continue;
    }
    const version = versionsFor(file, history).find(v => v.Object === chosen.object);
    population.push({id:file.id, title:chosen.title, version:version.Version, uploadedAt:version.Uploaded, form:version.Form});
    files.push(chosen);
  }
  return {files,excluded,population};
}

export function explainPopulation(audit, vault, links, history) {
  const reasons = [];
  const {files,excluded,population} = audit.Control && validPeriod(audit) ? eligibleFiles(audit,vault,links,history) : {files:[],excluded:[],population:[]};
  if (!audit.Control) reasons.push("no-control");
  if (!audit["Auditor email"]) reasons.push("no-auditor");
  if (!validPeriod(audit)) reasons.push("invalid-period");
  if (audit.Control && validPeriod(audit)) {
    if (!population.length) reasons.push(...(excluded.length ? new Set(excluded.map(e=>e.reason)) : ["no-evidence"]));
  }
  const code = reasons[0];
  const [message, route, label] = reasonCodes[code] || [];
  const fix = code && {href:"/"+route+(route==="audits"?"#"+audit.id:route==="evidence-vault"?"#"+excluded[0].id:""), label};
  // A mapping receipt can support a request for missing evidence. It must
  // never enter the population of uploaded control evidence or alter coverage.
  const requests = [];
  if (reasons.length === 1 && code === "no-file") {
    const missing = new Set(excluded.map(e=>e.id));
    for (const link of links) {
      if (link.source==="replay" || link.Control !== audit.Control || !missing.has(link.Evidence) || !link.object) continue;
      if (audit["Period end"] && !(Date.parse(link.recordedAt) < Date.parse(audit["Period end"])+86400000)) continue;
      requests.push({id:link.Evidence, title:"Mapping receipt for " + link.evidenceTitle, object:link.object});
      missing.delete(link.Evidence);
    }
  }
  return {files, requests, preview:{ready:!code, population, excluded, reasons, code, message, fix,
    requestPopulation:requests.map(({id,title})=>({id,title}))}};
}

export function mappingReceipt(mapping, evidence, recordedAt) {
  return {type:"evidence-request", recordedAt, control:mapping.Control,
    evidence:evidence.id, title:evidence.title, attachment:"Missing at mapping time"};
}

export async function populationReader(store) {
  const vault = await store.list("evidence-vault");
  const links = await store.list("evidence-mapping");
  const history = await store.list("history");
  return audit => explainPopulation(audit, vault, links, history);
}

// Audit links are resolved only against the current tenant's records.
export function validPriorAudit(id, priorId, audits) {
  const seen = new Set([id]);
  while (priorId) {
    if (seen.has(priorId)) return false;
    seen.add(priorId);
    const prior = audits.find(a => a.id === priorId);
    if (!prior) return false;
    priorId = prior.prior_audit_id || prior.priorAuditId;
  }
  return true;
}

export function yearOverYear(current, prior, controls, requests, evidence, history = []) {
  const relevant = audit => requests.filter(r => r.Audit === audit.id);
  const controlId = (request, audit) => request.Control || audit.Control;
  const currentRequests = relevant(current), priorRequests = relevant(prior);
  const ids = new Set([...currentRequests.map(r => controlId(r,current)), ...priorRequests.map(r => controlId(r,prior)), current.Control, prior.Control].filter(Boolean));
  const rank = status => ({open:0, pending:0, rejected:0, submitted:1, answered:1, responded:1, approved:2, accepted:2})[(status || '').toLowerCase()] ?? 0;
  const statusFor = (audit, rows, id) => {
    const matching = rows.filter(r => controlId(r,audit) === id);
    if (matching.length) return matching.reduce((a,b) => rank(a.Status) <= rank(b.Status) ? a : b).Status || 'Open';
    return audit.Control === id ? (audit.Status || 'Open') : null;
  };
  const rows = [...ids].map(id => {
    const oldStatus = statusFor(prior, priorRequests, id), newStatus = statusFor(current, currentRequests, id);
    const delta = !oldStatus ? 'New' : !newStatus ? 'Removed' : rank(newStatus) > rank(oldStatus) ? 'Improved' : rank(newStatus) < rank(oldStatus) ? 'Regressed' : 'Unchanged';
    const control = controls.find(c => c.id === id);
    const accepted = priorRequests.filter(r => controlId(r,prior) === id && /^(approved|accepted)$/i.test(r.Status || '') && r.evidenceId);
    const priorAcceptedEvidence = accepted.flatMap(r => {
      const file = [...evidence, ...history.filter(h => h.kind === "evidence-vault").map(h => h.previous)].find(f => f?.id === r.evidenceId && f.object === r.objectId);
      if (!file || !r.objectId) return [];
      return [{requestId:r.id, filename:file.title, capturedAt:file.uploadedAt || file.updated, owner:file.Owner || '', sha256:r.evidenceDigest || file.digest || ''}];
    });
    return {controlId:id, controlTitle:control?.title || id, framework:control?.Framework || control?.framework || '', priorStatus:oldStatus, currentStatus:newStatus, delta, priorAcceptedEvidence, openRequests:currentRequests.filter(r => controlId(r,current) === id && /^(open|pending)$/i.test(r.Status || 'Open')).map(r => ({id:r.id,title:r['Evidence request'] || r.title}))};
  });
  const summary = {improved:0, regressed:0, unchanged:0, new:0, removed:0};
  for (const row of rows) summary[row.delta.toLowerCase()]++;
  const auditView = a => ({id:a.id, title:a.title, "Period start":a["Period start"], "Period end":a["Period end"], Control:a.Control});
  return {currentAudit:auditView(current), priorAudit:auditView(prior), summary, rows};
}
