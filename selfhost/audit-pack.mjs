/**
 * Package caller-scoped audit material and checksums for external review.
 * Only approved or accepted items qualify for the evidence directory.
 * Receipts travel separately and checksums alone cannot establish authorship.
 */
import { formulaPrefix } from "./inventory-import.mjs";
import { createHash } from "node:crypto";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const crcTable = Array.from({length:256}, (_, n) => { for (let i=0; i<8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0); return n >>> 0; });
const crc32 = bytes => { let c = 0xffffffff; for (const b of bytes) c = (c >>> 8) ^ crcTable[(c ^ b) & 255]; return (c ^ 0xffffffff) >>> 0; };
export function safeName(value) {
  let s = String(value || "").replace(/[^A-Za-z0-9._-]/g, "_").replace(/\.{2,}/g, "_").replace(/^\.+/, "").replace(/[.]+$/, "");
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)) s = "_" + s;
  if (s.length > 100) {
    const dot = s.lastIndexOf(".");
    const ext = dot > 0 && s.length - dot <= 20 ? s.slice(dot) : "";
    s = s.slice(0, 100 - ext.length).replace(/\.+$/, "") + ext;
  }
  return s || "unnamed";
}
export function writeZip(entries) {
  const local = [], central = []; let offset = 0;
  for (const [name, value] of Object.entries(entries).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)) {
    if (!name || name.split("/").some(part => safeName(part) !== part)) throw Error("Invalid ZIP path");
    const path = Buffer.from(name), bytes = Buffer.from(value), crc = crc32(bytes);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20,4); h.writeUInt16LE(0x800,6); h.writeUInt16LE(33,12); h.writeUInt32LE(crc,14); h.writeUInt32LE(bytes.length,18); h.writeUInt32LE(bytes.length,22); h.writeUInt16LE(path.length,26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20,4); c.writeUInt16LE(20,6); c.writeUInt16LE(0x800,8); c.writeUInt16LE(33,14); c.writeUInt32LE(crc,16); c.writeUInt32LE(bytes.length,20); c.writeUInt32LE(bytes.length,24); c.writeUInt16LE(path.length,28); c.writeUInt32LE(offset,42);
    local.push(h,path,bytes); central.push(c,path); offset += h.length + path.length + bytes.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(central.length/2,8); end.writeUInt16LE(central.length/2,10); end.writeUInt32LE(directory.length,12); end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,directory,end]);
}
export function readZip(zip) {
  const result = {}; let p = 0;
  while (p + 30 <= zip.length && zip.readUInt32LE(p) === 0x04034b50) {
    const size = zip.readUInt32LE(p+18), length = zip.readUInt16LE(p+26), extra = zip.readUInt16LE(p+28), name = zip.subarray(p+30,p+30+length).toString();
    const start = p+30+length+extra, bytes = zip.subarray(start,start+size);
    if (zip.readUInt16LE(p+8) !== 0 || crc32(bytes) !== zip.readUInt32LE(p+14)) throw Error("Invalid ZIP entry");
    result[name] = bytes; p = start+size;
  }
  return result;
}
const reasonText = {receipt:"Mapping receipt, listed under receipts/", superseded:"Replaced by a newer version before packaging", unverified:"File could not be verified against its recorded SHA-256"};
const escape = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const csv = s => { s = String(s ?? ""); if (formulaPrefix(s)) s = "'" + s; return '"' + s.replaceAll('"','""') + '"'; };
const sh = `#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum -c SHA256SUMS.txt
else
  shasum -a 256 -c SHA256SUMS.txt
fi
find . -type f | LC_ALL=C sort | while IFS= read -r path; do
  path=\${path#./}
  [ "$path" = SHA256SUMS.txt ] && continue
  awk -v p="$path" 'substr($0, 67) == p {found=1} END {exit !found}' SHA256SUMS.txt || exit 1
done
`;
const ps = `$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($PSScriptRoot) + [IO.Path]::DirectorySeparatorChar
$listed = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($line in [IO.File]::ReadAllLines((Join-Path $root 'SHA256SUMS.txt'))) {
  if ($line -notmatch '^([a-f0-9]{64})  (.+)$') { throw 'Invalid checksum line' }
  $expected = $Matches[1]; $relative = $Matches[2]
  if (-not $listed.Add($relative.Replace('/', [IO.Path]::DirectorySeparatorChar))) { throw 'Duplicate checksum path' }
  $path = [IO.Path]::GetFullPath((Join-Path $root $relative))
  if (-not $path.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw 'Path outside pack' }
  if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) { throw "Checksum mismatch: $relative" }
}
Get-ChildItem -LiteralPath $root -Recurse -File | ForEach-Object {
  $relative = $_.FullName.Substring($root.Length)
  if ($relative -ne 'SHA256SUMS.txt' -and -not $listed.Contains($relative)) { throw "Unexpected file: $relative" }
}
Write-Output 'Checksums verified'
`;
export function buildAuditPack(audit, items, options = {}) {
  const entries = {"verify-pack.sh":Buffer.from(sh), "verify-pack.ps1":Buffer.from(ps)};
  const rows = [["Framework","Requirement reference","Internal control ID","Control title","Owner","Status","Capture/Upload Timestamp","Evidence filename","SHA-256"]];
  const paths = new Map(), used = new Set(), excluded = options.excluded || [];
  for (const item of items) {
    if (!/^(approved|accepted)$/i.test(item.status || "") || !item.bytes || item.internal || item.mode === "requests" || item.form === "receipt") continue;
    const hash = sha(item.bytes), key = item.objectId || hash;
    let path = paths.get(key);
    if (!path) {
      const base = safeName(item.filename), prefix = hash + "-";
      let filename = safeName(prefix + base), n = 2;
      path = "evidence/" + (item.form === "attestation" ? "_attestations/" : "_files/") + filename;
      while (used.has(path.toLowerCase())) { filename = safeName(prefix + n++ + "-" + base); path = "evidence/" + (item.form === "attestation" ? "_attestations/" : "_files/") + filename; }
      used.add(path.toLowerCase()); paths.set(key, path); entries[path] = Buffer.from(item.bytes);
    }
    rows.push([item.framework,item.requirementRef || item.controlId,item.internalControlId || "",item.controlTitle,item.owner,item.status,item.uploadedAt,path,hash]);
  }
  const toCsv = data => Buffer.from("\ufeff" + data.map(row => row.map(csv).join(",")).join("\r\n") + "\r\n");
  entries["control-mapping.csv"] = toCsv(rows);
  entries["manifest.json"] = Buffer.from(JSON.stringify(options.manifest || {audit}, null, 2));
  entries["samples.csv"] = toCsv([["ID","Seed","Population SHA-256","Size","Method"], ...(options.samples || []).map(s => [s.id,s.seed,s.populationSha256,s.size,s.method])]);
  for (const [name, bytes] of Object.entries(options.receipts || {})) entries["receipts/" + safeName(name)] = Buffer.from(bytes);
  // Collection receipts and sealed population files, already checked against their receipts.
  const collection = Object.keys(options.collection || {}).filter(name => name.startsWith("collection/")).sort();
  for (const name of collection) entries[name] = Buffer.from(options.collection[name]);
  entries["index.html"] = Buffer.from(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Audit pack</title><style>body{font-family:sans-serif;max-width:70rem;margin:2rem auto;padding:0 1rem}table{border-collapse:collapse}td,th{border:1px solid #888;padding:.4rem;text-align:left}</style></head><body><h1>${escape(audit.title)}</h1><p>Approved evidence and control index. Mapping receipts are separate in receipts/.</p><table><thead><tr>${rows[0].map(x=>`<th>${escape(x)}</th>`).join("")}</tr></thead><tbody>${rows.slice(1).map(row=>`<tr>${row.map((x,i)=>`<td>${i === 7 ? `<a href="${escape(x)}">${escape(x)}</a>` : escape(x)}</td>`).join("")}</tr>`).join("")}</tbody></table>${collection.length ? `<h2>Collection receipts</h2><p>Automated collection receipts for this control and period are in collection/receipts.json. collection/index.csv lists each receipt digest and the SHA-256 of every population file. Compare those digests with SHA256SUMS.txt. Re-draw a recorded sample with its seed and the population IDs using the method in samples.csv.</p>` : ""}<h2>Excluded items</h2><ul>${excluded.map(x=>`<li>${escape(x.title)}: ${escape(reasonText[x.reason] ?? "Excluded")}</li>`).join("")}</ul></body></html>\n`);
  entries["SHA256SUMS.txt"] = Buffer.from(Object.keys(entries).sort().map(path => `${sha(entries[path])}  ${path}\n`).join(""));
  return writeZip(entries);
}
