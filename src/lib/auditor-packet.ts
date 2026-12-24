import { csvDocument } from "./csv-cell";
import { READINESS_DISCLAIMER } from "./hosting-copy";
import type { PeriodCoverage } from "./audit-period-coverage";
import { drawKind } from "./auditor-portal/requests";

type Row = Record<string, string>;
export interface PacketInput {
  audit: Row;
  control?: Row;
  coverage: PeriodCoverage | null;
  eligible: { title: string; version: number; form: string }[];
  requests: Row[];
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

// Select fields explicitly. Never include storage handles, response text or file contents.
export function auditorPacket({ audit, control, coverage, eligible, requests }: PacketInput) {
  const rows = [
    ["Section", "Item", "Detail", "Status"],
    ["Audit", audit.title, audit.Scope, coverage ? audit["Period start"] + " to " + audit["Period end"] + " UTC" : "Period unavailable"],
    ["Control", control?.title || audit.Control, control?.Owner, audit.Frequency],
    coverage ? ["Tests", coverage.passed + " passed", coverage.failed + " failed", coverage.total + " recorded"] :
      ["Tests", "Select a control and period to calculate coverage.", "", ""],
    ...(coverage?.occurrences ?? []).map(t => ["Test", t.at, "UTC", t.result]),
    ...eligible.map(e => ["Eligible evidence", e.title, e.form === "attestation" ? "Written attestation" : "File", "Version " + e.version]),
    ...requests.filter(r => r.Audit === audit.id).map(r => [
      drawKind(r) === "receipt" ? "Mapping receipt request" : "Evidence request", r.title, r["Due date"], r.Status,
    ]),
    ["DISCLAIMER", READINESS_DISCLAIMER, "", ""],
  ];
  const table = rows.map((row, index) => {
    const tag = index ? "td" : "th";
    return "<tr>" + row.map(value => `<${tag}>${escapeHtml(value || "")}</${tag}>`).join("") + "</tr>";
  }).join("");
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Auditor packet</title>
    <style>body{font:14px system-ui;margin:2rem}table{width:100%;border-collapse:collapse;table-layout:fixed}
    th,td{border:1px solid;padding:.5rem;text-align:left;overflow-wrap:anywhere;white-space:pre-wrap}tr{break-inside:avoid}</style>
    <h1>Auditor packet</h1><table>${table}</table></html>`;
  return { html, csv: csvDocument(rows) };
}
