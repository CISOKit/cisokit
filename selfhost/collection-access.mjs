/**
 * Collection receipts and their sealed population files, scoped to one audit's control
 * and period. Listings carry digests and counts only. Population files hold item
 * identifiers, so only an administrator or the auditor assigned to that audit can
 * download them, and every download is recorded.
 */
import { randomBytes } from "node:crypto";
import { digest, stableUuid, populationFiles, populationId, populationKind } from "./collectors-receipts.mjs";
import { method, plan, populationDigest } from "./sampling.mjs";
import { formulaPrefix } from "./inventory-import.mjs";
import { assignedAudit } from "./workflows.mjs";

const periodPattern = /^\d{4}-\d{2}-\d{2}$/;
const pinnedId = sha => stableUuid(["sample-population",sha]);

function inPeriod(audit, period) {
  const start = audit["Period start"], end = audit["Period end"];
  return periodPattern.test(period) && (!start || period >= start) && (!end || period <= end);
}

// The receipts for the audit's control inside its period, newest first, with an
// integrity flag recomputed from each receipt body.
export async function auditReceipts(db, audit) {
  const control = audit.Control && (await db.list("controls")).find(c => c.id === audit.Control);
  if (!control?.check) return {control:control || null, receipts:[]};
  const days = (await db.list("collection-receipts"))
    .filter(day => inPeriod(audit, day.period))
    .sort((a,b) => b.period.localeCompare(a.period));
  const receipts = [];
  for (const day of days) {
    const found = (day.receipts ?? []).find(r => r.control === control.id && r.assertion?.rule === control.check);
    if (!found) continue;
    const {sha256, ...body} = found;
    let intact = false;
    try { intact = digest(body) === sha256 && found.period === day.period; } catch { intact = false; }
    receipts.push({...found, intact});
  }
  return {control, receipts};
}

export const listing = receipt => ({
  period:receipt.period, control:receipt.control, rule:receipt.assertion.rule, collector:receipt.collector,
  collectedAt:receipt.collectedAt, result:receipt.assertion.result, total:receipt.assertion.total,
  failures:receipt.assertion.failures, exceptions:receipt.assertion.exceptions, summary:receipt.summary,
  receiptSha256:receipt.sha256, intact:receipt.intact,
  population:{status:receipt.populationFile?.status ?? "Not provided", sha256:receipt.populationFile?.sha256 ?? null,
    csvSha256:receipt.populationFile?.csvSha256 ?? null, populationSha256:receipt.populationFile?.populationSha256 ?? null,
    items:receipt.populationFile?.items ?? null},
});

// Opens the sealed file a receipt references and proves it still matches that receipt.
export async function openPopulation(db, receipt, id = populationId(receipt.period, receipt.assertion.rule)) {
  const ref = receipt.populationFile;
  if (!receipt.intact || ref?.status !== "Sealed") return {status:"unavailable"};
  const record = await db.lockRecord(populationKind, id);
  if (!record) return {status:"pruned"};
  let files;
  try { files = populationFiles(record); } catch { return {status:"mismatch"}; }
  if (record.rule !== receipt.assertion.rule || record.period !== receipt.period || record.total !== receipt.assertion.total ||
      record.csvSha256 !== ref.csvSha256 || files.fileSha256 !== ref.sha256 || record.fileSha256 !== ref.sha256 || files.csvSha256 !== ref.csvSha256 ||
      record.populationSha256 !== ref.populationSha256 ||
      populationDigest(record.items.map(i => i.id)) !== ref.populationSha256) return {status:"mismatch"};
  return {status:"ok", record, ...files};
}

export const canDownload = (user, audit) => user.role === "admin" || (user.role === "auditor" && assignedAudit(user, audit));

// Draws a seeded sample from a sealed population. The stored sample keeps digests only;
// the selected identifiers are recomputed from the sealed file when an authorized reader asks.
export async function collectionSample(store, audit, body) {
  const {period, seed = randomBytes(16).toString("hex")} = body ?? {};
  if (typeof period !== "string" || !inPeriod(audit, period) || typeof seed !== "string" || !/^(?:[a-f0-9]{2}){16,64}$/.test(seed))
    return {status:400};
  const {control, receipts} = await auditReceipts(store, audit);
  const receipt = receipts.find(r => r.period === period);
  if (!control || !receipt) return {status:404};
  const opened = await openPopulation(store, receipt);
  if (opened.status !== "ok") return {status:409, code:"population-" + opened.status};
  const ids = opened.record.items.map(i => i.id);
  const drawn = plan(audit.Frequency || "Quarterly", ids, seed);
  if (drawn.populationSha256 !== receipt.populationFile.populationSha256) return {status:409, code:"population-mismatch"};
  // Daily receipts are replaced on each run. Pin only explicitly sampled versions,
  // sharing identical files across draws and applying the same retention policy.
  const populationRecord = pinnedId(opened.fileSha256);
  const {id,updated,...file} = opened.record;
  if (!await store.lockRecord(populationKind,populationRecord)) await store.put(populationKind,file,populationRecord);
  if ((await openPopulation(store,receipt,populationRecord)).status !== "ok") return {status:409};
  const {intact,...snapshot} = receipt;
  return {status:200, sample:{title:audit.title, audit:audit.id, mode:"collection", period, rule:receipt.assertion.rule,
    control:control.id, receiptSha256:receipt.sha256, populationRecord, receipt:snapshot,
    populationFileSha256:receipt.populationFile.sha256, populationSha256:drawn.populationSha256, population:drawn.population,
    size:drawn.size, seed:drawn.seed, method:drawn.method, frequency:audit.Frequency || "Quarterly",
    selectedSha256:populationDigest(drawn.selected)}};
}

export async function sampleSelection(db, audit, sample) {
  if (sample.audit !== audit.id || sample.control !== audit.Control || !inPeriod(audit,sample.period)) return {status:"unavailable"};
  const {sha256,...body} = sample.receipt ?? {};
  if (!sha256 || digest(body) !== sha256 || sha256 !== sample.receiptSha256 || body.control !== sample.control ||
      body.period !== sample.period || body.assertion?.rule !== sample.rule || sample.method !== method ||
      body.populationFile?.sha256 !== sample.populationFileSha256 || pinnedId(sample.populationFileSha256) !== sample.populationRecord ||
      !/^(?:[a-f0-9]{2}){16,64}$/.test(sample.seed)) return {status:"mismatch"};
  const opened = await openPopulation(db,{...sample.receipt,intact:true},sample.populationRecord);
  if (opened.status !== "ok") return {status:opened.status};
  const byId = new Map(opened.record.items.map(i => [i.id, i]));
  const {selected,size,population,populationSha256} = plan(sample.frequency,[...byId.keys()],sample.seed);
  if (size !== sample.size || population !== sample.population || populationDigest(selected) !== sample.selectedSha256 ||
      populationSha256 !== sample.populationSha256) return {status:"mismatch"};
  return {status:"ok", opened, selection:{sample:sample.id, period:sample.period, rule:sample.rule, seed:sample.seed,
    size:sample.size, method, population:sample.population, populationSha256:sample.populationSha256,
    populationFileSha256:sample.populationFileSha256, selected:selected.map(id => byId.get(id))}};
}

const cell = s => { s = String(s ?? ""); if (formulaPrefix(s)) s = "'" + s; return '"' + s.replaceAll('"','""') + '"'; };
// Pack entries under collection/. Includes every in-period receipt, the latest sealed
// population and any population a collection sample was drawn from. A file that no
// longer matches its receipt stops the pack, like a mismatched evidence file.
export async function collectionPack(db, audit, samples) {
  const {receipts} = await auditReceipts(db, audit);
  const entries = {}, rows = [["Period","Rule","Control","Result","Receipt SHA-256","Receipt intact","Population status",
    "Population file","Population file SHA-256","Population CSV SHA-256","Population SHA-256","Items"]];
  if (receipts.some(r => !r.intact)) return {status:409};
  const drawn = samples.filter(s => s.mode === "collection");
  if (!receipts.length && !drawn.length) return {entries};
  let bytes = 0;
  const tooLarge = extra => (bytes += extra) > 32 * 1024 * 1024;
  const latest = receipts.find(r => r.populationFile?.status === "Sealed" && r.intact);
  const wanted = new Set([latest?.period, ...drawn.map(s => s.period)].filter(Boolean));
  const included = new Map();
  for (const receipt of receipts) {
    let status = receipt.populationFile?.status ?? "Not provided", path = "";
    if (wanted.has(receipt.period) && status === "Sealed") {
      const opened = await openPopulation(db, receipt);
      if (opened.status === "mismatch") return {status:409};
      if (opened.status === "ok") {
        path = "collection/populations/" + receipt.period + "-" + receipt.assertion.rule;
        entries[path + ".json"] = opened.json;
        entries[path + ".csv"] = opened.csv;
        if (tooLarge(opened.json.length + opened.csv.length)) return {status:413};
        included.set(opened.fileSha256,path);
        status = "Included";
        path += ".json";
      } else status = opened.status === "pruned" ? "Pruned by retention" : "Unavailable";
    } else if (status === "Sealed") status = "Sealed, available on request";
    rows.push([receipt.period, receipt.assertion.rule, receipt.control, receipt.assertion.result, receipt.sha256,
      receipt.intact ? "Yes" : "No", status, path, receipt.populationFile?.sha256 ?? "", receipt.populationFile?.csvSha256 ?? "",
      receipt.populationFile?.populationSha256 ?? "", receipt.populationFile?.items ?? ""]);
  }
  for (const sample of drawn) {
    const result = await sampleSelection(db, audit, sample);
    if (result.status === "pruned") {
      rows.push([sample.period,sample.rule,sample.control,"Sample",sample.receiptSha256,"Yes","Sample pruned by retention","",sample.populationFileSha256,"",sample.populationSha256,sample.population]);
      continue;
    }
    if (result.status !== "ok") return {status:409};
    const {opened,selection} = result;
    let path = included.get(opened.fileSha256);
    if (!path) {
      if (tooLarge(opened.json.length + opened.csv.length)) return {status:413};
      path = "collection/populations/" + opened.fileSha256;
      entries[path+".json"] = opened.json;
      entries[path+".csv"] = opened.csv;
      included.set(opened.fileSha256,path);
    }
    const data = Buffer.from(JSON.stringify({...selection,receipt:sample.receipt,file:path+".json"},null,2)+"\n");
    if (tooLarge(data.length)) return {status:413};
    entries["collection/samples/" + sample.id + ".json"] = data;
  }
  entries["collection/receipts.json"] = Buffer.from(JSON.stringify(receipts.map(({intact, ...r}) => r), null, 2) + "\n");
  entries["collection/index.csv"] = Buffer.from("﻿" + rows.map(r => r.map(cell).join(",")).join("\r\n") + "\r\n");
  return {entries};
}

export function mountCollectionAccess(app, {db, actorOf}) {
  const audit = async id => (await db.list("audits")).find(a => a.id === id);
  // Staff and the assigned auditor see digests and counts. No identifiers.
  app.get("/api/audits/:id/collection", async (req, res) => {
    if (!["admin","editor","viewer","auditor"].includes(req.user.role)) return res.sendStatus(403);
    const row = await audit(req.params.id);
    if (!row || (req.user.role === "auditor" && !assignedAudit(req.user, row))) return res.sendStatus(404);
    const {control, receipts} = await auditReceipts(db, row);
    const samples = (await db.list("audit-samples")).filter(s => s.audit === row.id && s.mode === "collection")
      .map(({id, period, rule, seed, size, population, populationSha256, populationFileSha256, selectedSha256, method}) =>
        ({id, period, rule, seed, size, population, populationSha256, populationFileSha256, selectedSha256, method}));
    res.json({check:control?.check ?? null, receipts:receipts.map(listing), samples, download:canDownload(req.user, row)});
  });
  app.get("/api/audits/:id/collection/:period/population", async (req, res) => {
    if (!["admin","auditor"].includes(req.user.role)) return res.sendStatus(403);
    const row = await audit(req.params.id);
    if (!row || !canDownload(req.user, row)) return res.sendStatus(404);
    const format = req.query.format ?? "json";
    if (!["json","csv"].includes(format) || !inPeriod(row, req.params.period)) return res.sendStatus(400);
    const {receipts} = await auditReceipts(db, row);
    const receipt = receipts.find(r => r.period === req.params.period);
    if (!receipt) return res.sendStatus(404);
    const opened = await openPopulation(db, receipt);
    if (opened.status === "mismatch") return res.sendStatus(409);
    if (opened.status !== "ok") return res.sendStatus(404);
    await db.put("events", {title:"Population download", action:"population", kind:"audits", record:row.id,
      actor:actorOf(req.user), actorRole:req.user.role, period:receipt.period, rule:receipt.assertion.rule,
      sha256:format === "csv" ? opened.csvSha256 : opened.fileSha256});
    res.set("Cache-Control","private, no-store");
    res.set("X-Content-SHA256", format === "csv" ? opened.csvSha256 : opened.fileSha256);
    res.attachment(receipt.period + "-" + receipt.assertion.rule + "." + format)
      .type(format === "csv" ? "text/csv" : "application/json").send(format === "csv" ? opened.csv : opened.json);
  });
  app.get("/api/audits/:id/collection/samples/:sample", async (req, res) => {
    if (!["admin","auditor"].includes(req.user.role)) return res.sendStatus(403);
    const row = await audit(req.params.id);
    if (!row || !canDownload(req.user, row)) return res.sendStatus(404);
    const sample = (await db.list("audit-samples")).find(s => s.id === req.params.sample && s.audit === row.id && s.mode === "collection");
    if (!sample) return res.sendStatus(404);
    const result = await sampleSelection(db, row, sample);
    if (result.status === "mismatch") return res.sendStatus(409);
    if (result.status !== "ok") return res.sendStatus(404);
    await db.put("events", {title:"Population sample read", action:"population", kind:"audits", record:row.id,
      actor:actorOf(req.user), actorRole:req.user.role, sample:sample.id});
    res.set("Cache-Control","private, no-store").json(result.selection);
  });
}
