import { createHmac, hkdfSync } from "node:crypto";
import { populationReader } from "./audit-period.mjs";
import { acceptanceStatus } from "./risk-register.mjs";
import { fileDeadlines } from "./coverage.mjs";
import { choices, sections } from "./model.mjs";

// Only project navigation data. Exclude bodies, contact fields and history. Owner matches never return the owner.
export const searchable = [
  "controls", "evidence-vault", "evidence-mapping", "control-crosswalk",
  "policies", "vendors", "risks", "actions", "audits", "assets", "access", "people",
  "auditor", "trust", "integrations",
];

export const words = text => [...new Set(text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
const facets = ["Test result", "Review state", "Tier", "Questionnaire status", "Priority", "Classification", "Risk tier", "Decision"];
const statuses = ["Open", "Closed", "Active", "Left", "Responded", "In progress", "Complete"];
function labels(kind, row) {
  const values = facets.filter(field => sections[kind].includes(field) && choices[field].includes(row[field]))
    .map(field => row[field]);
  if (sections[kind].includes("Status") && statuses.includes(row.Status)) values.push(row.Status);
  if (kind === "trust" && ["Private","Public","NDA approved"].includes(row.Audience)) values.push(row.Audience);
  return values;
}
const terms = (kind, row) => words([sections[kind][0], kind, kind==="audits" ? "sample audit pack" : "", kind==="evidence-vault" && row.form==="attestation" ? "written attestation" : "", row.title, row.Owner, ...labels(kind, row)].join(" "));
function hashes(key, tokens) {
  const derived = hkdfSync("sha256", key, "", "record-search-v1", 32);
  return tokens.map(t => createHmac("sha256", derived).update(t).digest("base64"));
}

// A non-word marker triggers a one-time backfill when searchable fields change.
export const indexMarker = key => hashes(key, ["!facets-v5"]);

export function recordTerms(key, kind, row) {
  if (!searchable.includes(kind)) return [];
  const prefixes = new Set();
  for (const word of terms(kind, row)) {
    for (let i = 2; i <= Math.min(12, word.length); i++)
      prefixes.add(word.slice(0, i));
  }
  return [...indexMarker(key), ...hashes(key, [...prefixes])];
}

export function queryTerms(key, tokens) {
  return hashes(key, tokens.map(t => t.slice(0, 12)));
}

export function matches(kind, row, tokens) {
  const values = terms(kind, row);
  return tokens.every(t => values.some(v => v.startsWith(t)));
}

// The caller applies the same recipient and audit scope as the portal before matching.
export function requestIndex(rows, query) {
  const tokens = words(query).filter(t => t.length >= 2);
  if (!tokens.length) return [];
  return rows.filter(row => row.title && matches("auditor", {title:row.title, Status:row.Status}, tokens))
    .slice(0, 5).map(row => ({title:row.title, section:sections.auditor[0], href:"/auditor#" + row.id}));
}

export async function recordIndex(db, query) {
  const tokens = words(query).filter(t => t.length >= 2);
  if (!tokens.length) return [];
  const results = [];
  let previews, controls, links;
  for (const { kind, id, data } of await db.search(tokens)) {
    if (kind === "evidence-vault" && (data.archivedAt || data.supersededBy)) continue;
    if (!searchable.includes(kind) || !data.title || !matches(kind, data, tokens)) continue;
    let status;
    if (["vendors","risks"].includes(kind) && data["Review date"] && data["Review date"] < new Date().toISOString().slice(0,10))
      status = "Review overdue";
    if (kind==="risks" && acceptanceStatus(data)==="Expired") status="Acceptance expired";
    if (kind === "audits" && db.list) {
      previews ??= await populationReader(db);
      if (!previews({...data,id}).preview.ready) status = "Not ready to sample";
    }
    if (kind === "evidence-vault" && data.object) {
      controls ??= await db.list("controls");
      links ??= await db.list("evidence-mapping");
      if (fileDeadlines([{...data,id}],controls,links)[0].freshness==="Stale") status = "Stale evidence";
    }
    results.push({title:data.title, section:[sections[kind][0], ...labels(kind,data)].join(" / "),
      href:"/"+kind+"#"+id, ...(status && {status})});
    if (results.length === 5) break;
  }
  return results;
}
