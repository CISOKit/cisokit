import { createHash } from "node:crypto";
import { lstatSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const genesis = "0".repeat(64);
const digest = value => createHash("sha256").update(value).digest("hex");
const isHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  return "{" + Object.keys(value).sort().filter(k => value[k] !== undefined)
    .map(k => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

export function computeRecordHash(rec) {
  const payload = {
    tenant: String(rec.tenant),
    seq: Number(rec.seq),
    evidence_id: String(rec.evidence_id),
    record_type: String(rec.record_type),
    capture_id: rec.capture_id ? String(rec.capture_id) : null,
    content_sha256: rec.content_sha256 ? String(rec.content_sha256) : null,
    content_bytes: rec.content_bytes == null ? null : Number(rec.content_bytes),
    actor_id: String(rec.actor_id),
    actor_name: String(rec.actor_name),
    policy_rules_hash: String(rec.policy_rules_hash),
    rubric_version: String(rec.rubric_version),
    signoff_decision: rec.signoff_decision ? String(rec.signoff_decision) : null,
    note: String(rec.note ?? ""),
    metadata: rec.metadata ?? {},
    captured_at: new Date(rec.captured_at).toISOString(),
    prev_hash: String(rec.prev_hash),
  };
  return digest(canonicalJson(payload));
}

function matchingFile(dir, rec) {
  for (const name of [rec.evidence_id, rec.metadata?.filename]) {
    // Exported names are untrusted. Only open regular files directly under dir.
    if (typeof name !== "string" || !name || /[\\/:\0]/.test(name) || name === "." || name === "..") continue;
    const path = join(dir, name);
    if (lstatSync(path, { throwIfNoEntry: false })?.isFile()) return path;
  }
}

export function verifyExportBundle(bundle, { anchor, filesDir } = {}) {
  if (!isObject(bundle) || !Array.isArray(bundle.records) ||
      ("schemaVersion" in bundle && bundle.schemaVersion !== "1.0"))
    throw new Error("Expected an evidence export with a records array (schema 1.0).");
  if (anchor !== undefined && !isHash(anchor)) throw new Error("Expected a 64-character lowercase SHA-256 anchor.");
  if (filesDir !== undefined && (!filesDir || !statSync(filesDir).isDirectory()))
    throw new Error("Expected an evidence directory.");

  const { records } = bundle;
  const tenant = bundle.tenant ?? records[0]?.tenant;
  const breaks = [];
  let checkedFiles = 0;
  let skippedFiles = 0;
  let matchedAtSeq = null;
  let previous = genesis;
  for (const [index, rec] of records.entries()) {
    if (!isObject(rec)) throw new Error("Invalid record at position " + (index + 1));
    const seq = Number(rec.seq);
    const validTime = typeof rec.captured_at === "string" && Number.isFinite(Date.parse(rec.captured_at));
    function report(reason, expected, actual) {
      breaks.push({ seq, id: rec.id, evidenceId: rec.evidence_id, reason, expected, actual });
    }
    if (!Number.isSafeInteger(seq) || seq !== index + 1) report("seq_gap", index + 1, rec.seq);
    if (rec.prev_hash !== previous) report("prev_hash_mismatch", previous, rec.prev_hash);
    if (rec.tenant !== tenant) report("tenant_mismatch", tenant, rec.tenant);
    if (!["capture", "signoff"].includes(rec.record_type) ||
        !["tenant", "evidence_id", "actor_id", "actor_name", "policy_rules_hash", "rubric_version", "captured_at"]
          .every(key => typeof rec[key] === "string") ||
        !validTime || !["number", "string"].includes(typeof rec.seq) ||
        (rec.metadata != null && !isObject(rec.metadata)) ||
        (rec.content_sha256 != null && !isHash(rec.content_sha256)) ||
        (rec.content_bytes != null && (!Number.isSafeInteger(Number(rec.content_bytes)) || Number(rec.content_bytes) < 0))) {
      report("invalid_record");
    }
    if (validTime) {
      const hash = computeRecordHash(rec);
      if (rec.record_hash !== hash) report("record_hash_mismatch", hash, rec.record_hash);
    }
    if (anchor !== undefined && rec.record_hash === anchor) matchedAtSeq = seq;
    previous = rec.record_hash;

    if (filesDir && rec.content_sha256) {
      const path = matchingFile(filesDir, rec);
      if (!path) {
        skippedFiles++;
        continue;
      }
      const actual = digest(readFileSync(path));
      checkedFiles++;
      if (actual !== rec.content_sha256) report("file_hash_mismatch", rec.content_sha256, actual);
    }
  }

  const totalRecords = records.length;
  const headSeq = totalRecords ? Number(records.at(-1).seq) : 0;
  const headHash = totalRecords ? previous : null;
  for (const [field, expected, reason] of [
    ["headHash", headHash, "head_hash_mismatch"],
    ["headSeq", headSeq, "head_seq_mismatch"],
    ["totalRecords", totalRecords, "total_records_mismatch"],
  ]) {
    if (field in bundle && bundle[field] !== expected)
      breaks.push({ reason, expected, actual: bundle[field] });
  }

  let anchorCheck = null;
  if (anchor !== undefined) {
    const matched = matchedAtSeq !== null;
    const isCurrentHead = matched && anchor === headHash;
    const message = !matched ? "Anchor absent from the chain." :
      "Anchor matches " + (isCurrentHead ? "the current head" : "a historical checkpoint") + " at seq " + matchedAtSeq + ".";
    anchorCheck = { supplied: anchor, matched, matchedAtSeq, isCurrentHead, message };
    if (!matched) breaks.push({ reason: "anchor_mismatch", expected: anchor, actual: headHash });
  }
  const ok = breaks.length === 0;
  return { ok, status: !ok ? "tampered" : totalRecords ? "intact" : "empty",
    totalRecords, headSeq, headHash, checkedFiles, skippedFiles, anchorCheck, breaks };
}

function main(args) {
  const json = args.includes("--json");
  try {
    const [file, ...flags] = args;
    const options = {};
    if (!file || file.startsWith("--"))
      throw new Error("Usage: node scripts/verify-evidence-chain.mjs <bundle.json> [--anchor <sha256-hex>] [--files-dir <dir>] [--json]");
    for (let i = 0; i < flags.length; i++) {
      const flag = flags[i];
      if (flag === "--json") continue;
      const key = flag === "--anchor" ? "anchor" : flag === "--files-dir" ? "filesDir" : null;
      if (!key || key in options || !flags[i + 1] || flags[i + 1].startsWith("--"))
        throw new Error("Invalid or incomplete option: " + flag);
      options[key] = flags[++i];
    }
    const result = verifyExportBundle(JSON.parse(readFileSync(file, "utf8")), options);
    if (json) console.log(JSON.stringify(result));
    else {
      console.log("Chain " + result.status + " (" + result.totalRecords + " records). Head: " + (result.headHash ?? "none"));
      if (result.anchorCheck) console.log(result.anchorCheck.message);
      if (options.filesDir) console.log("Files checked: " + result.checkedFiles + ", unmatched: " + result.skippedFiles);
      for (const item of result.breaks) console.log(item.reason + (item.seq == null ? "" : " at seq " + item.seq));
    }
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    if (json) console.log(JSON.stringify({ ok: false, status: "error", error: error.message }));
    else console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
