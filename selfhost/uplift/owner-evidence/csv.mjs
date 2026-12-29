/**
 * CSV export for one owner's year-over-year evidence.
 * Every cell is quoted. A cell that starts with =, +, -, @, tab or carriage
 * return gets a leading single quote so spreadsheet tools never evaluate it.
 */
import { formulaPrefix } from "../../inventory-import.mjs";
import { STATUS_LABELS } from "./compare.mjs";

/** The shared guard also catches leading whitespace, newlines and compatibility characters (NFKC). */
export function csvCell(value) {
  let text = String(value ?? "");
  if (formulaPrefix(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

export const csvRow = cells => cells.map(csvCell).join(",");

export function ownerCsv(group, periods) {
  const header = ["Owner", "Control ID", "Control", "Status",
    "Last year file", "Last year date", "Last year status", "Last year link",
    "This year file", "This year date", "This year status", "This year link",
    "Last year period", "This year period"];
  const span = p => p.start + " to " + p.end;
  const lines = [csvRow(header)];
  for (const row of group.controls) lines.push(csvRow([group.label, row.controlId, row.title, STATUS_LABELS[row.status],
    row.prior?.filename, row.prior?.date, row.prior?.status, row.prior?.link,
    row.current?.filename, row.current?.date, row.current?.status, row.current?.link,
    span(periods.prior), span(periods.current)]));
  return lines.join("\r\n") + "\r\n";
}

/** Safe file name stem for Content-Disposition. */
export const csvName = label => "owner-evidence-" + (String(label).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "owner") + ".csv";
