/** Bounded, untrusted ticket populations and custom requirement libraries. */
import { randomBytes } from "node:crypto";
import { drawSample, method, populationDigest } from "./sampling.mjs";

function check(ok) {
  if (!ok) throw new Error("Invalid import");
}
// Apply the same spreadsheet guard to CSV cells, JSON strings and pack metadata.
export function formulaPrefix(value) {
  return /^\s*[=+@\t\r\n-]/.test(value.normalize("NFKC"));
}
function safeCell(value) {
  return !formulaPrefix(value) && !/[\ud800-\udfff]/u.test(value);
}
function bounded(text) {
  check(typeof text === "string" && !text.includes("\ufffd"));
  if (Buffer.byteLength(text) > 1048576) throw new RangeError("File too large");
  return text.replace(/^\ufeff/, "");
}

// Parse quoted commas, escaped quotes and embedded newlines. Reject ambiguous
// quoting, ragged records and spreadsheet instructions before trimming cells.
export function parseInventoryCsv(input, {neutralize = false} = {}) {
  const text = bounded(input);
  const rows = [];
  let row = [], cell = "", quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    check(cell.length <= 4096);
    const c = text[i];
    if (quoted) {
      check(c !== undefined);
      if (c !== '"') cell += c;
      else if (text[i+1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === undefined || c === "," || c === "\n" || c === "\r") {
      if (c === undefined && !row.length && !cell && !closed) break;
      if (neutralize) {
        // Inspect the original prefix before whitespace normalization can hide it.
        const escape = formulaPrefix(cell);
        cell = cell.replace(/\r\n?/g, "\n").trim();
        if (escape && cell) cell = "'" + cell;
      }
      check(row.length < 32 && !/[\x00-\x09\x0b-\x0d\x0e-\x1f]/.test(cell));
      check(safeCell(cell));
      row.push(cell.trim());
      cell = "";
      closed = false;
      if (c === ",") continue;
      if (c === "\r") { check(text[i+1] === "\n"); i++; }
      check(rows.length <= 5000 && (!rows.length || row.length === rows[0].length));
      rows.push(row);
      row = [];
    } else {
      check(!closed);
      if (c === '"') { check(!cell); quoted = true; }
      else cell += c;
    }
  }
  check(rows.length > 1);
  const headers = rows.shift().map(h => h.toLowerCase());
  check(headers.every(h => h && h.length <= 80) && new Set(headers).size === headers.length);
  return {headers, rows};
}

export function ticketSample({csv: text, size, seed = randomBytes(16).toString("hex")}) {
  const {headers, rows} = parseInventoryCsv(text);
  const key = headers.indexOf(headers.includes("id") ? "id" : "title");
  check(key >= 0 && Number.isInteger(size) && size > 0 && size <= rows.length);
  check(typeof seed === "string" && /^(?:[a-f0-9]{2}){16,64}$/.test(seed));
  const tickets = new Map(rows.map(row => [row[key], row]));
  const populationIds = [...tickets.keys()];
  // The shared digest joins IDs with newlines. Keep that encoding unambiguous.
  check(tickets.size === rows.length && populationIds.every(id => id && !id.includes("\n")));
  const selected = drawSample(seed, populationIds, size);
  return {mode:"tickets", seed, method, size, populationIds, population:rows.length,
    populationSha256:populationDigest(populationIds), selected, headers, drawnRows:selected.map(id => tickets.get(id))};
}

export function library({title, version, source, content, format}) {
  const file = bounded(content);
  check(format === "csv" || format === "json");
  let entries;
  if (format === "json") entries = JSON.parse(file);
  else {
    const {headers, rows} = parseInventoryCsv(file);
    entries = rows.map(row => Object.fromEntries(headers.map((h,i) => [h,row[i]])));
  }
  check(Array.isArray(entries) && entries.length > 0 && entries.length <= 1000);
  function field(value, max) {
    check(typeof value === "string" && value.trim() && value.length <= max && safeCell(value) && !/[\x00-\x1f]/.test(value));
    return value.trim();
  }
  const codes = new Set();
  const requirements = entries.map(row => {
    check(row && Object.keys(row).length === 3);
    const code = field(row.code, 64);
    check(/^[\w][\w. /:-]*$/.test(code) && !codes.has(code.toUpperCase()));
    codes.add(code.toUpperCase());
    return {code, requirementTitle:field(row.title, 200), summary:field(row.description, 4096)};
  });
  return {title:field(title, 160), version:field(version, 80), source:field(source, 300), requirements};
}
