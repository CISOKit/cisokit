export const fields = ["Title", "Evidence request", "Due date", "Owner", "Control", "Sample", "Method"];
const aliases = [
  ["request title", "name", "subject"], ["request", "description", "details"],
  ["due", "deadline"], ["assignee", "assigned to"], ["control id"], [], [],
];
const key = text => text.trim().toLowerCase().replace(/[\s_-]+/g, " ");
export function suggest(headers) {
  const names = headers.map(key);
  return fields.map((name, i) => {
    const exact = names.indexOf(key(name));
    return exact >= 0 ? exact : names.findIndex(h => aliases[i].includes(h));
  });
}

export function validMapping(map, width) {
  if (!Array.isArray(map) || map.length !== fields.length) return false;
  const used = new Set();
  return map.every((column, i) => {
    if (column === -1 && i >= 2) return true;
    if (!Number.isInteger(column) || column < 0 || column >= width || used.has(column)) return false;
    used.add(column);
    return true;
  });
}

// Preserve physical line numbers even when a quoted request spans several lines.
export function parseCsv(input) {
  if (typeof input !== "string" || new TextEncoder().encode(input).length > 1048576)
    throw Error("Choose a UTF-8 CSV file up to 1 MiB.");
  const source = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|\p{Cs}/u.test(source))
    throw Error("Remove control characters and save as UTF-8 CSV.");
  let line = 1, start = 1, quoted = false, closed = false, value = "", cells = [];
  const records = [];
  for (let i = 0; i <= source.length; i++) {
    const c = source[i] ?? "\n";
    if (quoted) {
      if (c === '"') {
        if (source[i + 1] === '"') { value += '"'; i++; }
        else { quoted = false; closed = true; }
      } else {
        if (c === "\n") line++;
        value += c;
      }
    } else if (c === "," || c === "\n") {
      cells.push(value.trim());
      if (cells.length > 64) throw Error("Use at most 64 columns.");
      value = "";
      closed = false;
      if (c === "\n") {
        if (cells.some(Boolean)) records.push({ line: start, cells });
        if (records.length > 501) throw Error("Import at most 500 requests at a time.");
        cells = [];
        start = ++line;
      }
    } else if (closed && /[ \t]/.test(c)) {
      continue;
    } else if (closed || (c === '"' && value)) {
      throw Error("Check quotation marks on line " + line + ".");
    } else if (c === '"') quoted = true;
    else value += c;
  }
  if (quoted) throw Error("Close the quoted field starting in the row on line " + start + ".");
  const headers = records.shift()?.cells;
  if (!headers || headers.length < 2 || headers.some(h => !h || h.length > 160))
    throw Error("Start with a comma-separated header. Name every column using up to 160 characters.");
  if (!records.length) throw Error("Add at least one request below the header.");
  return { headers, records };
}
