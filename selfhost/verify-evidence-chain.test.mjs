import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { canonicalJson, computeRecordHash, verifyExportBundle } from "../scripts/verify-evidence-chain.mjs";

const bytes = Buffer.from([0, 255, 10]);
const tenant = "11111111-1111-4111-8111-111111111111";
const evidence = "22222222-2222-4222-8222-222222222222";

function fixture(count = 2) {
  const records = [];
  for (let seq = 1; seq <= count; seq++) {
    const capture = seq === 1;
    const row = {
      id: "33333333-3333-4333-8333-33333333333" + seq,
      tenant, seq, evidence_id: evidence, record_type: capture ? "capture" : "signoff",
      capture_id: capture ? null : records[0].id,
      content_sha256: capture ? createHash("sha256").update(bytes).digest("hex") : null,
      content_bytes: capture ? bytes.length : null,
      actor_id: "reviewer", actor_name: "Lee", policy_rules_hash: "a".repeat(64),
      rubric_version: "1", signoff_decision: capture ? null : "approved", note: "",
      metadata: capture ? { filename: "report.bin" } : {},
      captured_at: "2026-01-01T12:00:00Z", prev_hash: records.at(-1)?.record_hash ?? "0".repeat(64),
    };
    records.push({ ...row, record_hash: computeRecordHash(row) });
  }
  return { schemaVersion: "1.0", tenant, records, headHash: records.at(-1)?.record_hash ?? null,
    totalRecords: count, headSeq: count };
}

function directory(context) {
  const dir = mkdtempSync(join(tmpdir(), "evidence-chain-"));
  context.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function run(dir, bundle, ...flags) {
  const file = join(dir, "bundle.json");
  writeFileSync(file, JSON.stringify(bundle));
  const worker = new Worker(resolve("scripts/verify-evidence-chain.mjs"), {
    argv: [file, ...flags, "--json"], stdout: true, execArgv: [],
  });
  let output = "";
  worker.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
  const code = await new Promise((accept, reject) => {
    worker.once("error", reject);
    worker.once("exit", accept);
  });
  return { code, ...JSON.parse(output) };
}

it("sorts nested keys, omits undefined properties and preserves array order", () => {
  expect(canonicalJson({ z: undefined, b: [{ z: true, a: null }, 2], a: "x" }))
    .toBe('{"a":"x","b":[{"a":null,"z":true},2]}');
});

it("matches a fixed SHA-256 vector with normalized numbers and UTC time", () => {
  const row = fixture().records[0];
  expect(computeRecordHash({ ...row, seq: "1", content_bytes: "3", captured_at: "2026-01-01T13:00:00+01:00" }))
    .toBe("dd28425f87783177748106d5dd751391e6dca07bdfa4c86d2d0fbde8ab2d5885");
});

it("accepts a capture and sign-off", async context => {
  expect(await run(directory(context), fixture())).toMatchObject({ code: 0, status: "intact", breaks: [] });
});

it("detects an edited note", async context => {
  const bundle = fixture();
  bundle.records[1].note = "Edited";
  expect(await run(directory(context), bundle)).toMatchObject({
    code: 1, breaks: [{ seq: 2, reason: "record_hash_mismatch" }],
  });
});

it("detects a missing middle row and broken link", async context => {
  const bundle = fixture(3);
  bundle.records.splice(1, 1);
  const result = await run(directory(context), bundle);
  expect(result.code).toBe(1);
  expect(result.breaks.map(item => item.reason)).toEqual(expect.arrayContaining(["seq_gap", "prev_hash_mismatch"]));
});

it.for([1, 2])("recognizes an anchor at sequence %i", async (seq, context) => {
  const bundle = fixture();
  const result = await run(directory(context), bundle, "--anchor", bundle.records[seq - 1].record_hash);
  expect(result).toMatchObject({ code: 0, ok: true, anchorCheck: {
    matched: true, matchedAtSeq: seq, isCurrentHead: seq === 2,
    message: expect.stringContaining(seq === 2 ? "current head" : "historical checkpoint"),
  } });
});

it("rejects an absent anchor", async context => {
  expect(await run(directory(context), fixture(), "--anchor", "f".repeat(64))).toMatchObject({
    code: 1, breaks: [{ reason: "anchor_mismatch" }],
  });
});

it("checks binary content by filename and prefers the evidence ID", async context => {
  const dir = directory(context);
  const bundle = fixture();
  writeFileSync(join(dir, "report.bin"), bytes);
  expect(await run(dir, bundle, "--files-dir", dir)).toMatchObject({ code: 0, checkedFiles: 1 });
  writeFileSync(join(dir, evidence), "changed");
  expect(await run(dir, bundle, "--files-dir", dir)).toMatchObject({
    code: 1, checkedFiles: 1, breaks: [{ reason: "file_hash_mismatch" }],
  });
});

it("rejects invalid structure and inconsistent head metadata", async context => {
  const dir = directory(context);
  expect(await run(dir, { records: {} })).toMatchObject({ code: 1, status: "error" });
  expect(await run(dir, { ...fixture(), headHash: null })).toMatchObject({
    code: 1, breaks: [{ reason: "head_hash_mismatch" }],
  });
  expect(verifyExportBundle(fixture(0))).toMatchObject({ status: "empty", headHash: null });
});
