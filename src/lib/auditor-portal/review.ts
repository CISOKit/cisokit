/**
 * Organize an assigned engagement for external review.
 * Print and CSV share a projection that excludes free-form discussion and responses.
 */
import { csvDocument } from "../csv-cell";
import { drawKind, isResponded, type AuditorRow } from "./requests";

export const statuses = ["Submitted", "Open", "Returned", "Accepted"] as const;
export type Status = typeof statuses[number];
export type Filter = Status | "All" | "Needs my review";

export function statusOf(row: AuditorRow): Status {
  if (row.Status === "Approved") return "Accepted";
  if (row.Status === "Returned" || row.Status === "Accepted" || row.Status === "Open") return row.Status;
  return row.Status === "Submitted" || isResponded(row) ? "Submitted" : "Open";
}

export function needsReview(row: AuditorRow) {
  return !row.auditClosed && row.Status === "Responded";
}

export function reviewCounts(rows: AuditorRow[]) {
  const counts = {All:rows.length, "Needs my review":0, Submitted:0, Open:0, Returned:0, Accepted:0};
  let files = 0, receipts = 0;
  for (const row of rows) {
    counts[statusOf(row)]++;
    if (needsReview(row)) counts["Needs my review"]++;
    if (!row.file && !row.objectId) continue;
    if (evidenceType(row) === "Mapping receipt") receipts++;
    else files++;
  }
  return {counts, files, receipts};
}

export function filterRequests(rows: AuditorRow[], filter: Filter, query = "") {
  const terms = query.toLowerCase().trim().split(/\s+/);
  return rows.filter(row => {
    if (filter === "Needs my review" ? !needsReview(row) : filter !== "All" && statusOf(row) !== filter) return false;
    if (!terms[0]) return true;
    const text = [row.title, row["Evidence request"], row.Sample, row.Method, row.Response,
      row["Due date"], row.evidenceDigest, statusOf(row), evidenceType(row)].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
}

export function adjacent(rows: AuditorRow[], index: number, delta: -1 | 1) {
  return index >= 0 && index < rows.length ? rows[index + delta] : undefined;
}

export function nextReview(rows: AuditorRow[], index: number) {
  return [...rows.slice(index + 1), ...rows.slice(0, index)].find(needsReview);
}

export function navigationKey(event: Pick<KeyboardEvent, "key" | "target" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "defaultPrevented" | "isComposing">) {
  const target = event.target as HTMLElement | null;
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
      target?.isContentEditable || target?.closest?.("input, textarea, select, [contenteditable], [role=textbox], [role=dialog], dialog, [role=slider], [role=tab], [role=combobox], [role=radio]")) return;
  if (event.key === "ArrowRight") return 1;
  if (event.key === "ArrowLeft") return -1;
}

export function evidenceType(row: AuditorRow) {
  if (drawKind(row) === "receipt" || row.form === "receipt") return "Mapping receipt";
  if (!row.file && !row.objectId) return "No attachment";
  return row.form === "attestation" ? "Written attestation" : "Sealed evidence file";
}

type Engagement = {id:string; title:string; "Period start"?:string; "Period end"?:string};

export function pbcSummary(audit: Engagement, rows: AuditorRow[]) {
  return rows.filter(row => audit.id && row.Audit === audit.id).map(row => [
    audit.title, audit["Period start"] || "", audit["Period end"] || "", String(row.title || "Evidence request"), statusOf(row), String(row["Due date"] || ""),
    evidenceType(row), String(row.Sample || ""), String(row.evidenceDigest || ""),
  ]);
}

export const headings = ["Engagement", "Period start", "Period end", "Request", "Status", "Due date", "Attachment", "Sample", "SHA-256"];

export function pbcCsv(audit: Engagement, rows: AuditorRow[]) {
  return csvDocument([headings, ...pbcSummary(audit, rows)]);
}
