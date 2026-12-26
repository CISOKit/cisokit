/**
 * Serialize spreadsheet cells and download UTF-8 CSV documents.
 * Normalize compatibility characters for prefix detection only.
 */
const FORMULA_PREFIX = /^[\s\p{Cf}\p{Cc}]*[=+\-@\t\r\n]/u;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = typeof value === "string" ? value : String(value);
  // Normalise newlines so a CRLF inside a quoted cell can't break a parser.
  s = s.replace(/\r\n?/g, "\n");
  if (FORMULA_PREFIX.test(s.normalize("NFKC"))) s = `'${s}`;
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
