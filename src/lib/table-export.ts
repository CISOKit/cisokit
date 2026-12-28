import { csvDocument, downloadCsv } from "./csv-cell";
import { DISCLAIMER } from "@/selfhost/components/HostingPrompt";

export function tableCsv(headers: string[], rows: string[][]) {
  return csvDocument([headers, ...rows, ["Notice", DISCLAIMER]]);
}

export function tableJson(headers: string[], rows: string[][]) {
  return JSON.stringify(rows.map(row => Object.fromEntries(headers.map((key, i) => [key, row[i]]))), null, 2);
}

/** Read only the summary cells. Expanded panels and action controls are excluded. */
export function exportTable(table: HTMLTableElement, name: string, format: "csv" | "json") {
  const headers = Array.from(table.querySelectorAll<HTMLElement>("thead [data-column]"), el => el.dataset.column!);
  const rows = Array.from(table.querySelectorAll<HTMLTableSectionElement>(":scope > tbody[data-record]"), body =>
    Array.from(body.rows[0].cells).filter(cell => !cell.hasAttribute("data-skip")).map(cell => cell.innerText.trim()));
  if (format === "csv") return downloadCsv(tableCsv(headers, rows), name);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([tableJson(headers, rows)], { type: "application/json" }));
  link.download = name + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 500);
}
