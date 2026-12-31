import { createHash, randomUUID } from "node:crypto";
import { effectivePolicies, policyEligible, VERSION_KIND } from "./uplift/policies/lifecycle.mjs";
import { rubricVerdict } from "./uplift/evidence-verdict/rubric.mjs";

export const GENESIS_HASH = "0".repeat(64);
export const sha256Hex = value => createHash("sha256").update(value).digest("hex");

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  return "{" + Object.keys(value).sort().filter(k => value[k] !== undefined)
    .map(k => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

function payload(rec) {
  return {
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
    prev_hash: String(rec.prev_hash)
  };
}

export const computeRecordHash = rec => sha256Hex(canonicalJson(payload(rec)));

export function computePolicyRulesHash(activePolicies, rubricVersion) {
  const policies = activePolicies.map(canonicalJson).sort();
  return sha256Hex(canonicalJson({policies,rubricVersion:String(rubricVersion)}));
}

const fields = ("tenant id seq evidence_id record_type capture_id content_sha256 content_bytes actor_id actor_name " +
  "policy_rules_hash rubric_version signoff_decision note metadata captured_at prev_hash record_hash").split(" ");

function publicRecord({tenant, ...row}) {
  return Object.fromEntries(Object.entries(row).map(([key,value]) =>
    [key.replace(/_([a-z])/g, (_,letter) => letter.toUpperCase()),value]));
}

// Call on the same transaction and connection as the vault or review write.
async function append(client, store, input, type) {
  const tenant = input.tenant.toLowerCase(), evidenceId = input.evidenceId.toLowerCase();
  // Repository-only transaction adapters hold their records in the scoped store.
  const local = client.query ? null : (await store.list("evidence-capture-records"))
    .filter(row => row.tenant === tenant).sort((a,b) => a.seq-b.seq);
  if (!local) await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text, 5))", [tenant]);
  let capture;
  if (type === "signoff") {
    if (local) capture = local.findLast(row => row.evidence_id === evidenceId &&
      row.record_type === "capture" && (!input.captureId || row.id === input.captureId));
    else [capture] = (await client.query(
      "SELECT id,content_sha256 FROM evidence_capture_records WHERE tenant=$1 AND evidence_id=$2 AND record_type='capture' AND ($3::uuid IS NULL OR id=$3) ORDER BY seq DESC LIMIT 1",
      [tenant,evidenceId,input.captureId ?? null])).rows;
    if (!capture || (input.digest && capture.content_sha256 !== input.digest)) return null;
  }
  const head = local ? local.at(-1) : (await client.query(
    "SELECT seq,record_hash FROM evidence_capture_records WHERE tenant=$1 ORDER BY seq DESC LIMIT 1", [tenant])).rows[0];
  const working = await store.list("policies");
  const versions = await store.list(VERSION_KIND);
  const now = Date.now();
  const policies = effectivePolicies(working,versions).filter(p => policyEligible(p,now))
    .map(p => ({id:p.id, version:p.version, title:p.title, text:p["Policy text"], rules:p.rules}));
  const {rubricVersion} = rubricVerdict({});
  const row = payload({
    tenant, seq:Number(head?.seq ?? 0)+1, evidence_id:evidenceId, record_type:type,
    capture_id:capture?.id, content_sha256:capture ? null : input.contentSha256,
    content_bytes:capture ? null : input.contentBytes, actor_id:input.actorId, actor_name:input.actorName,
    policy_rules_hash:computePolicyRulesHash(policies,rubricVersion), rubric_version:rubricVersion,
    signoff_decision:capture ? input.decision : null, note:input.note, metadata:input.metadata,
    captured_at:now, prev_hash:head?.record_hash ?? GENESIS_HASH
  });
  row.id = randomUUID();
  row.record_hash = computeRecordHash(row);
  if (local) await store.put("evidence-capture-records",row,row.id);
  else await client.query("INSERT INTO evidence_capture_records (tenant,id,seq,evidence_id,record_type,capture_id,content_sha256,content_bytes,actor_id,actor_name,policy_rules_hash,rubric_version,signoff_decision,note,metadata,captured_at,prev_hash,record_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)", fields.map(k => row[k]));
  return publicRecord(row);
}

export function appendCaptureRecord(client, store, input) {
  const {bytes} = input;
  return append(client,store,bytes == null ? input :
    {...input,contentSha256:sha256Hex(bytes),contentBytes:bytes.length},"capture");
}

export function appendSignoffRecord(client, store, input) {
  return append(client,store,input,"signoff");
}

async function chain(client, tenant) {
  const {rows} = await client.query("SELECT tenant,id,seq,evidence_id,record_type,capture_id,content_sha256,content_bytes,actor_id,actor_name,policy_rules_hash,rubric_version,signoff_decision,note,metadata,captured_at,prev_hash,record_hash FROM evidence_capture_records WHERE tenant=$1 ORDER BY seq ASC", [tenant]);
  return rows.map(row => ({...payload(row),id:row.id,record_hash:row.record_hash}));
}

function summary(rows) {
  const head = rows.at(-1);
  return {headHash:head?.record_hash ?? null, headSeq:head?.seq ?? 0, totalRecords:rows.length};
}

function anchor(info) {
  const command = "node scripts/verify-evidence-chain.mjs cisokit-evidence-chain.json";
  return {...info,exportedAt:new Date().toISOString(),
    verifyCommand:info.headHash ? command+" --anchor "+info.headHash : command};
}

export async function getAnchorSummary(client, tenant) {
  const {rows:[head]} = await client.query(
    "SELECT seq,record_hash,count(*) OVER () AS total FROM evidence_capture_records WHERE tenant=$1 ORDER BY seq DESC LIMIT 1",
    [tenant]);
  return anchor({headHash:head?.record_hash ?? null,headSeq:Number(head?.seq ?? 0),totalRecords:Number(head?.total ?? 0)});
}

const selected = (row,id) => !id || row.evidence_id === id.toLowerCase();

async function verify(rows, {expectedHeadHash,verifyFiles,loadFileBytes,evidenceId}) {
  const info = summary(rows), breaks = [];
  let previous = GENESIS_HASH, next = 1, checkedFiles = 0;
  function fail(row,reason,expected,actual) {
    breaks.push({seq:row?.seq ?? 0,id:row?.id ?? null,evidenceId:row?.evidence_id ?? null,reason,expected,actual});
  }
  for (const row of rows) {
    if (row.seq !== next) fail(row,"seq_gap",next,row.seq);
    if (row.prev_hash !== previous) fail(row,"prev_hash_mismatch",previous,row.prev_hash);
    const computed = computeRecordHash(row);
    if (row.record_hash !== computed) fail(row,"record_hash_mismatch",computed,row.record_hash);
    previous = row.record_hash;
    next = row.seq + 1;
    if (verifyFiles && loadFileBytes && row.record_type === "capture" && row.metadata.form !== "metadata" && selected(row,evidenceId)) {
      const bytes = await loadFileBytes(row);
      const actual = bytes == null ? null : sha256Hex(bytes);
      checkedFiles++;
      if (actual !== row.content_sha256) fail(row,"file_hash_mismatch",row.content_sha256,actual);
    }
  }
  let anchorCheck = null;
  if (expectedHeadHash != null) {
    const supplied = expectedHeadHash.trim().toLowerCase();
    const match = rows.find(row => row.record_hash === supplied);
    const isCurrentHead = supplied === info.headHash;
    anchorCheck = {supplied,matched:!!match,matchedAtSeq:match?.seq ?? null,isCurrentHead,
      message:match ? "Supplied anchor hash matches " + (isCurrentHead ? "the current chain head" : "an earlier record") +
        " (seq " + match.seq + ")." : "Supplied anchor hash was not found in this chain."};
    if (!match) fail(rows.at(-1),"anchor_mismatch",supplied,info.headHash);
  }
  return {...info,ok:!breaks.length,status:breaks.length ? "tampered" : rows.length ? "intact" : "empty",
    checkedFiles,anchorCheck,breaks};
}

export async function verifyEvidenceChain(client, tenant, options = {}) {
  return verify(await chain(client,tenant),options);
}

export async function listEvidenceIntegrity(client, tenant, evidenceId) {
  const rows = await chain(client,tenant);
  const {status} = await verify(rows,{});
  return {...summary(rows),status,records:rows.filter(row => selected(row,evidenceId)).map(publicRecord)};
}

export async function exportAuditorBundle(client, tenant, evidenceId) {
  const rows = await chain(client,tenant);
  const records = rows.filter(row => selected(row,evidenceId));
  const partial = records.length !== rows.length;
  return {schemaVersion:"1.0",tenant,...anchor(summary(rows)),records,
    ...(evidenceId && {evidenceId,partial}),
    ...(partial && {verificationNote:"Use the unfiltered export to verify the full tenant chain."})};
}

function csvCell(value) {
  let s = String(value ?? "").replace(/\r\n?/g,"\n");
  if (/^[\s\p{Cf}\p{Cc}]*[=+\-@\t\r\n]/u.test(s.normalize("NFKC"))) s = "'" + s;
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g,'""') + '"' : s;
}

export function formatAuditorCsv(records) {
  const lines = records.map(row => fields.map(k => csvCell(k === "metadata" ? canonicalJson(row[k]) : row[k])).join(","));
  return "\uFEFF" + [fields.join(","),...lines].join("\r\n") + "\r\n";
}
