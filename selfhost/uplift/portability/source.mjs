import { createHash } from "node:crypto";
import { pack, unpack } from "../../archive.mjs";
import { guardSecrets } from "../../cloud-migration.mjs";
import { choices, levels, sections } from "../../model.mjs";
import { validDay } from "../../risk-register.mjs";
import { validPeriod } from "../../audit-period.mjs";
import { validPhrase } from "../cloud-export/envelope.mjs";
import { supported } from "./collections.mjs";
import { parseCsv } from "../bulk-pbc/csv.mjs";
import { attachment } from "../evidence-storage/transport.mjs";

export const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const hash = value => createHash("sha256").update(value).digest("hex");
export { supported };
const format = "cisokit-cloud-workspace";
const assert = condition => { if (!condition) throw Error("Invalid Cloud data"); };

function csvRows(input, organization_id) {
  const {headers, records} = parseCsv(input);
  const risk = headers.includes("Risk ID") && headers.includes("Title");
  assert(new Set(headers).size === headers.length && (risk || headers.includes("Step ID") && headers.includes("Step")));
  return records.map(({cells}) => {
    assert(cells.length === headers.length);
    const row = Object.fromEntries(headers.map((key,i) => [key,cells[i]]));
    row.closedAt = row["Closed at"];
    return {organization_id, collection:risk ? "risks" : "actions", record_id:row[risk ? "Risk ID" : "Step ID"],
      data:risk ? {...row,title:row.Title,Likelihood:row["Inherent likelihood"],Impact:row["Inherent impact"],
        Treatment:row["Treatment plan"],"Review date":row["Next review"],"Remediation due date":row["Remediation deadline"],
        "Risk tier":row.Tier,"Risk source":row.Source,"Parent risk":"","Linked evidence":"",
        unmappedLinks:!!(row["Parent risk"] || row["Linked controls"] || row["Linked evidence"])}
      : {...row,title:row.Step,"Due date":row.Deadline,unmappedLinks:!!row.Risk}};
  });
}

function validate(source) {
  assert(source?.format === format && source.version === 1 && typeof source.organization === "string" && uuid.test(source.organization) &&
    Array.isArray(source.rows) && source.rows.length && source.rows.length <= 10000);
  const seen = new Set();
  guardSecrets(source);
  for (const {organization_id,collection,record_id,data} of source.rows) {
    const key = collection + "/" + record_id;
    assert(organization_id === source.organization && typeof collection === "string" &&
      /^[a-z][a-z0-9-]{0,62}$/.test(collection) && typeof record_id === "string" && uuid.test(record_id) &&
      !seen.has(key) && data && typeof data === "object" && !Array.isArray(data));
    seen.add(key);
  }
  return source;
}

// Preserve the original Cloud fields inside the authenticated archive. Only the
// local editable field allowlist below may become operational records.
export function packageSource(input, organization, phrase) {
  assert(validPhrase(phrase));
  const rows = input.trimStart().startsWith("[") ? JSON.parse(input) : csvRows(input, organization);
  const source = validate({format,version:1,organization,rows});
  return pack(phrase, {"cloud-source":[source]}, {});
}

export function readSource(bundle, phrase) {
  assert(validPhrase(phrase));
  const {schemaVersion,records,files} = unpack(phrase,bundle);
  assert(schemaVersion === 2 && Object.keys(records).length === 1 &&
    records["cloud-source"]?.length === 1 && !Object.keys(files).length);
  return validate(records["cloud-source"][0]);
}

function riskFields(raw) {
  const tier = raw.tier ?? raw["Risk tier"];
  const source = raw.source ?? raw["Risk source"];
  return {...raw,
    Description:raw.description ?? raw.Description, Category:raw.category ?? raw.Category,
    Priority:raw.priority ?? raw.Priority, "Parent risk":raw.parentRiskId ?? raw["Parent risk"],
    "Risk tier":new Map([["Enterprise","Business risk"],["Business unit","Theme"],["System or process","Finding"]]).get(tier) ?? tier,
    "Risk source":source==="Manual entry" ? "Self identified" : source==="Threat report" ? "" : source,
    "Linked evidence":Array.isArray(raw.linkedEvidence) ? raw.linkedEvidence.join(", ") : raw["Linked evidence"],
    "Acceptance expiry":raw.acceptance?.expiresOn ?? raw["Acceptance expires"] ?? raw["Acceptance expiry"],
    "Acceptance rationale":raw.acceptance?.rationale ?? raw["Acceptance rationale"],
    "Transferred to":raw.transfer?.counterparty ?? raw["Transferred to"],
    "Remediation due date":raw.dueDate ?? raw["Remediation due date"],
    "Review frequency":new Map([[30,"Monthly"],[90,"Quarterly"],[180,"Semiannual"],[365,"Annual"]])
      .get(Number(raw.reviewCadenceDays ?? raw["Review cadence days"])) ?? raw["Review frequency"],
  };
}

export function candidate({collection:kind,record_id:id,data:raw}) {
  if (!supported.includes(kind)) return null;
  if (raw.archivedAt || raw.supersededBy || raw.closedAt || raw.closure?.closedAt || raw.Status==="Closed") return null;
  if (kind==="risks") raw = riskFields(raw);
  if (kind==="control-crosswalk" && !raw.title) raw = {...raw,title:raw.Requirement};
  if (kind==="evidence-mapping" && !raw.title) raw = {...raw,title:"Evidence link"};
  const data = {};
  for (const field of ["title", ...sections[kind].slice(1)]) {
    let value = raw[field] ?? "";
    if (kind === "risks" && ["Likelihood","Impact","Residual likelihood","Residual impact"].includes(field)) {
      if (/^[1-5]$/.test(String(value))) value = levels[Number(value)-1];
      if (value === "Unassessed") value = "";
      if (value && !levels.includes(value)) return null;
    }
    if (typeof value !== "string" || value.length > 16000) return null;
    data[field] = value.trim();
  }
  if (!data.title) return null;
  // Never replay approvals, public visibility, invitations or review decisions.
  if (kind === "policies") Object.assign(data, {"Review state":"Draft",version:1,Approver:""});
  if (kind === "controls") data["Test result"] = "Not run";
  if (kind === "vendors") Object.assign(data, {"Public subprocessor":"No","Questionnaire status":"Not sent"});
  if (kind === "audits") {
    if (!validPeriod(data)) return null;
    data["Auditor email"] = "";
  }
  if (kind === "access" || kind === "vendors") data.Decision = "Pending";
  if (kind === "actions") {
    Object.assign(data,{Status:"Open",Verification:""});
    if (raw.riskId || raw.risk) {
      data.risk = raw.riskId ?? raw.risk;
      if (typeof data.risk !== "string" || !uuid.test(data.risk)) return null;
    }
  }
  if (kind === "risks" && (!data.Likelihood || !data.Impact ||
      !!data["Residual likelihood"] !== !!data["Residual impact"] ||
      data.Response === "Mitigate" && !data.Treatment)) return null;
  for (const [field,value] of Object.entries(data)) {
    if (value && Object.hasOwn(choices,field) && !choices[field].includes(value)) return null;
    if (value && / date$|^Period |^Acceptance expiry$/.test(field) && !validDay(value)) return null;
  }
  if (data["Cadence days"] && !/^[1-9][0-9]{0,3}$/.test(data["Cadence days"])) return null;
  let file;
  if (kind === "evidence-vault") {
    const pin = raw.attachment ?? raw;
    file = pin.contentBase64 ?? pin.file;
    if (file !== undefined) {
      const filename = pin.fileName ?? pin.filename ?? data.title;
      const mimeType = pin.fileType ?? pin.mimeType ?? "";
      const bytes = attachment({file,filename,mimeType,size:pin.fileSize ?? pin.fileBytes,sha256:pin.sha256,digest:raw.digest});
      assert(bytes);
      Object.assign(data,{filename,mimeType,form:"file",fileBytes:bytes.length,digest:hash(bytes)});
    } else if (raw.object || raw.objectId || raw.attachment || raw.fileName || raw.digest || raw.form === "file" || raw.form === "attestation") return null;
  }
  return {kind,id,data,file,unmapped:!!raw.unmappedLinks,sourceHash:hash(JSON.stringify(data))};
}
