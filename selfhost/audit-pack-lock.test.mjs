/**
 * Verify the shareable audit archive and its evidence index.
 * Inspect the generated entries and checksums directly.
 */
import { test } from "vitest";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { buildAuditPack, readZip } from "./audit-pack.mjs";

test("audit pack contains only accepted files and verifies all checksums", () => {
  const item = {status:"Accepted", framework:"../SOC 2", controlId:"../../A", controlTitle:"<script>", owner:"=formula", filename:"../proof.txt", bytes:Buffer.from("proof")};
  const zip = buildAuditPack({title:"<Audit>"}, [item, {...item, status:"Draft"}, {...item, status:"Pending"}, {...item, status:"Rejected"}, {...item, internal:true}]);
  assert.deepEqual(zip, buildAuditPack({title:"<Audit>"}, [item, {...item, status:"Draft"}, {...item, status:"Pending"}, {...item, status:"Rejected"}, {...item, internal:true}]));
  const entries = readZip(zip);
  assert.equal(Object.keys(entries).filter(x => x.startsWith("evidence/")).length, 1);
  assert.ok(Object.keys(entries).every(x => !x.includes("..") && !x.includes("\\")));
  assert.match(entries["index.html"].toString(), /&lt;Audit&gt;/);
  assert.match(entries["index.html"].toString(), /&lt;script&gt;/);
  assert.match(entries["control-mapping.csv"].toString(), /"'=formula"/);
  assert.ok(!entries["verify-pack.sh"].includes(13));
  const lines = Object.keys(entries).filter(x => x !== "SHA256SUMS.txt").sort().map(x => createHash("sha256").update(entries[x]).digest("hex") + "  " + x + "\n").join("");
  assert.equal(entries["SHA256SUMS.txt"].toString(), lines);
});


test("neutralizes whitespace and full-width formulas in ZIP spreadsheets", () => {
  const item = {status:"Accepted", owner:"  \uff1d1", bytes:Buffer.from("data")};
  const entries = readZip(buildAuditPack({},[item],{samples:[{seed:" \t=1"}]}));
  assert.ok(entries["control-mapping.csv"].toString().includes("\"'  \uff1d1\""));
  assert.ok(entries["samples.csv"].toString().includes("\"' \t=1\""));
});

test("long and case-varied names are safe and mappings share a file", () => {
  const base = {status:"Approved", filename:"a".repeat(120) + ".pdf", bytes:Buffer.from("same"), framework:"SOC 2", controlId:"A"};
  const entries = readZip(buildAuditPack({title:"Review"}, [base, {...base, framework:"ISO 27001"}, {...base, filename:"A".repeat(120) + ".pdf", bytes:Buffer.from("other")} ]));
  const paths = Object.keys(entries).filter(p => p.startsWith("evidence/"));
  assert.equal(paths.length, 2);
  assert.equal(new Set(paths.map(p => p.toLowerCase())).size, 2);
  assert.ok(paths.every(p => p.split("/").at(-1).length <= 100));
  assert.ok(entries["control-mapping.csv"].subarray(0,3).equals(Buffer.from([0xef,0xbb,0xbf])));
  assert.ok(entries["manifest.json"]);
  assert.ok(entries["samples.csv"]);
});


test("packages accepted attestations separately and explains excluded receipts", () => {
  const entries = readZip(buildAuditPack({title:"Review"}, [
    {status:"Accepted", form:"file", filename:"file.txt", bytes:Buffer.from("file")},
    {status:"Accepted", form:"attestation", filename:"statement.json", bytes:Buffer.from("statement")},
    {status:"Accepted", form:"receipt", filename:"receipt.json", bytes:Buffer.from("receipt")}
  ], {receipts:{"receipt.json":Buffer.from("receipt")}, excluded:[{title:"Receipt",reason:"receipt"}]}));
  assert.equal(Object.keys(entries).filter(name => name.startsWith("evidence/_files/")).length, 1);
  assert.equal(Object.keys(entries).filter(name => name.startsWith("evidence/_attestations/")).length, 1);
  assert.equal(entries["receipts/receipt.json"].toString(), "receipt");
  assert.match(entries["index.html"].toString(), /Mapping receipt, listed under receipts/);
});
