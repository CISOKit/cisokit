/**
 * csv-cell.ts:the one safe way to write a CSV cell.
 *
 * Two things go wrong with hand-rolled CSV escaping, and both have bitten
 * exports before:
 *
 *  1. **Quoting.** A value containing a comma, quote, or newline must be
 *     wrapped and its quotes doubled, or the row silently shifts columns.
 *  2. **Formula injection.** Excel, Google Sheets and Numbers evaluate any cell
 *     starting with `= + - @` (or a leading tab / CR) as a formula. An auditor
 *     opening our packet should never execute a payload that arrived through a
 *     control label, an owner name, or a reviewer note. We prefix those with a
 *     single quote so the cell renders as text.
 *
 * Use `csvCell` for every value and `csvRow` for every line. Guarded by
 * `scripts/check-csv-injection.mjs`.
 */

/**
 * Characters a spreadsheet treats as "this cell is a formula".
 * `\n` is in the set because we normalise CR to LF first, and a cell that
 * *begins* with a break still hands the next line to the formula parser.
 */
const FORMULA_PREFIX = /^[=+\-@\t\r\n]/;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = typeof value === "string" ? value : String(value);
  // Normalise newlines so a CRLF inside a quoted cell can't break a parser.
  s = s.replace(/\r\n?/g, "\n");
  if (FORMULA_PREFIX.test(s)) s = `'${s}`;
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function csvRow(values: unknown[]): string {
  return values.map(csvCell).join(",");
}

/**
 * Join rows with CRLF (RFC 4180) and prepend a UTF-8 BOM so Excel on Windows
 * reads accented names correctly instead of mojibake.
 */
export function csvDocument(rows: unknown[][]): string {
  return "\uFEFF" + rows.map(csvRow).join("\r\n") + "\r\n";
}

/** Trigger a browser download of a CSV string. */
export function downloadCsv(csv: string, filename: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
