import { createHash } from "node:crypto";
import { requirements } from "../../model.mjs";

const sha = data => createHash("sha256").update(data).digest("hex");
// Match the Cloud planner's content identity regardless of JSON key order.
function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  return JSON.stringify(value);
}

const targets = new Map(Object.entries({
  Control:"controls", control:"controls", controls:"controls", "Mitigating controls":"controls",
  linkedControls:"controls", Requirement:"framework-requirements", Evidence:"evidence-vault",
  evidence:"evidence-vault", evidenceId:"evidence-vault", ndaEvidenceId:"evidence-vault",
  supersedesId:"evidence-vault", supersededBy:"evidence-vault", selected:"evidence-vault",
  selectedVersions:"evidence-vault", populationIds:"evidence-vault", Audit:"audits", audit:"audits",
  prior_audit_id:"audits", sample:"audit-samples", policy:"policies", policies:"policies",
  policyId:"policies", riskId:"risks", risk:"risks", parentRiskId:"risks", vendorId:"vendors",
  treatmentAction:"actions", parentEvidenceId:"evidence-vault", controlId:"controls",
}));

export function reconcile(records, files, roster) {
  const index = new Map();
  const items = [];
  const relationships = [];
  // Repeated links can expand a compact array well beyond the ZIP ceiling.
  let manifestBytes = 0;
  function append(list, item) {
    manifestBytes += Buffer.byteLength(JSON.stringify(item));
    if (manifestBytes > 32 * 1024 * 1024) throw Error("Migration bundle size limit");
    list.push(item);
  }
  const objects = new Map(Object.entries(files).map(([id,data]) => {
    const bytes = Buffer.from(data,"base64");
    return [id, {id, bytes:bytes.length, sha256:sha(bytes), references:[], exceedsInlineLimit:bytes.length > 32768}];
  }));
  for (const [kind, rows] of Object.entries(records)) {
    const ids = new Set();
    index.set(kind, ids);
    for (const row of rows) {
      const id = row.id;
      if (id == null) continue;
      if (typeof id !== "string" || !id.trim() || ids.has(id.toLowerCase())) throw Error("Invalid or duplicate source ID");
      ids.add(id.toLowerCase());
    }
  }

  const requirementNames = new Set([...requirements, ...records["framework-requirements"].map(r => r.title)]);
  for (const [kind, rows] of Object.entries(records)) {
    for (const [offset, row] of rows.entries()) {
      const sha256 = sha(canonical(row));
      const id = row.id ?? "content:" + sha256;
      const source = {kind, id, offset};
      append(items, {...source, sha256, updated:row.updated, version:row.version, revision:row.revision});
      const value = kind === "history" ? row.previous : row;
      if (!value) continue;
      function link(field, target, ref) {
        if (typeof ref !== "string" || !ref.trim()) return;
        const targetId = ref.trim();
        const resolved = Boolean(index.get(target)?.has(targetId.toLowerCase()) ||
          (target === "framework-requirements" && requirementNames.has(targetId)));
        append(relationships, {...source, field, target, targetId, resolved});
      }
      if (kind === "history") {
        link("previous.id", row.kind, value.id);
        items.at(-1).previous = {kind:row.kind, id:value.id, version:value.version,
          revision:value.revision, updated:value.updated, sha256:sha(canonical(value))};
      }
      if (kind === "events" && index.has(row.kind)) link("record", row.kind, row.record);
      function collect(data, prefix) {
        for (const [field, raw] of Object.entries(data)) {
          const target = targets.get(field);
          if (!target) continue;
          const refs = field === "Mitigating controls" && typeof raw === "string" ? raw.split(",") :
            Array.isArray(raw) ? raw : [raw];
          for (const ref of refs) link(prefix + field, target, ref?.id ?? ref);
        }
      }
      const prefix = kind === "history" ? "previous." : "";
      collect(value, prefix);
      const reminder = /^(policy|vendor):([^:]+):/.exec(value.reminder);
      if (reminder) link(prefix + "reminder", reminder[1] === "policy" ? "policies" : "vendors", reminder[2]);
      if (Array.isArray(value.rows)) value.rows.forEach((answer,i) => collect(answer, prefix + "rows." + i + "."));
      const object = value.objectId || value.object;
      if (value.attachment?.object && !object) throw Error("Missing evidence snapshot reference");
      if (object) {
        const file = objects.get(object);
        if (!file || (value.fileSize != null && value.fileSize !== file.bytes))
          throw Error("Evidence size or reference mismatch");
        if (value.attachment && (value.attachment.object !== object || value.attachment.digest !== file.sha256 ||
            value.attachment.id !== value.evidenceId)) throw Error("Evidence snapshot mismatch");
        file.references.push({...source, pinned:Boolean(value.objectId ? value.evidenceDigest : value.digest),
          version:value.version, uploadedAt:value.uploadedAt, evidenceId:value.evidenceId ??
            ((kind === "history" ? row.kind : kind) === "evidence-vault" ? value.id : undefined)});
      }
    }
  }
  const attachments = [...objects.values()];
  return {
    version:1, items, relationships, attachments,
    totals:{
      records:items.length, roster:roster.length, relationships:relationships.length,
      risks:records.risks.length, policies:records.policies.length, evidence:records["evidence-vault"].length,
      audits:records.audits.length, requests:records.auditor.length,
      unresolved:relationships.filter(r => !r.resolved).length,
      attachments:attachments.length, bytes:attachments.reduce((n,f) => n + f.bytes, 0),
      overInlineLimit:attachments.filter(f => f.exceedsInlineLimit).length,
      unpinned:attachments.filter(f => f.references.every(r => !r.pinned)).length,
    },
    excluded:["sign-in data","invitations","access grants","runtime diagnostics"],
  };
}
