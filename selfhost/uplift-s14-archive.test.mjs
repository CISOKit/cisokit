import { it, expect, vi } from "vitest";
import { createHash, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { open, seal } from "./crypto.mjs";
import { contact } from "./keyring.mjs";
import { exportRecords, pack, unpack, verifyAttachments } from "./archive.mjs";
import { MAX_FILE_BYTES } from "./attachment.mjs";
import { prepareRestore } from "./uplift/importer/prepare.mjs";
import { applyRestore, main } from "./restore.mjs";
import { validateArchive } from "./uplift/importer/routes.mjs";

const phrase = randomUUID();
const row = fields => ({id:randomUUID(),updated:"2026-10-09T00:00:00.000Z", ...fields});
const bytes = Buffer.from("Synthetic review");
const digest = createHash("sha256").update(bytes).digest("hex");
const object = randomUUID();
const files = {[object]:bytes.toString("base64")};
const file = row({title:"Report", form:"file", object, digest, fileBytes:bytes.length});
const risk = row({title:"Recovery", "Treatment owner":"Operations", "Review frequency":"Monthly",
  "Linked evidence":file.id, "Remediation due date":"2027-02-05", reviews:[{by:"Operator",note:"Checked"}]});
const policy = row({title:"Retention", "Policy text":"Synthetic policy body", version:3,
  "Review state":"Approved", approvals:[{actor:"Reviewer",at:file.updated}], campaign:{teams:["Support"]}});

function envelope(payload) {
  const salt = randomBytes(16);
  const key = scryptSync(phrase,salt,32,{N:65536,maxmem:128*1024*1024});
  return "CSK1." + salt.toString("base64") + "." + seal(key,["cisokit-export",1],JSON.stringify(payload));
}

it("reads prior CSK1 payloads with and without manifests and preserves historical evidence", () => {
  const records = {history:[row({kind:"evidence-vault",previous:file})],
    "evidence-vault":[row({title:"Earlier",file:files[object],filename:"note.txt"})]};
  for (const manifest of [undefined,{[object]:digest}]) {
    const plan = prepareRestore(phrase,envelope({records,files,manifest}));
    expect(plan.report).toMatchObject({ready:true,schemaVersion:1,manifestVerified:!!manifest,files:1,records:2});
    expect(plan.rows[0].data.previous).toEqual(file);
  }
});

it("runs the local validation command without a database or storage credentials", async () => {
  const check = async (records, {args = ["--validate-only"], env = {}} = {}) => {
    const lines = [], errors = [];
    const stdin = [Buffer.from(JSON.stringify({passphrase:phrase,bundle:pack(phrase,records,{})}))];
    const status = await main({args, env, stdin, write:line => lines.push(line), warn:line => errors.push(line)});
    return {status, stdout:lines.join("\n"), stderr:errors.join("\n")};
  };
  const valid = await check({risks:[risk]});
  expect(valid.status).toBe(0);
  expect(valid.stdout).toContain("Archive validation complete");
  expect(valid.stdout).not.toContain("Restored local archive");
  const blocked = await check({"unknown-records":[risk]});
  expect(blocked.status).toBe(1);
  expect(blocked.stdout).toContain("unknown-records");
  expect(blocked.stdout).not.toContain(risk.title);
  expect(blocked.stderr).toBe("Restore validation failed");
  for (const env of [{DATABASE_URL:"postgres://synthetic.invalid/db"},{EVIDENCE_BUCKET:"synthetic"},{KMS_KEY_ID:"synthetic"},
    {PUBLIC_ORIGIN:"https://review.example.test"}]) {
    const refused = await check({risks:[risk]}, {env});
    expect(refused).toMatchObject({status:1, stdout:""});
  }
  expect(await check({risks:[risk]}, {env:{PUBLIC_ORIGIN:"http://127.0.0.1:18190"}})).toMatchObject({status:0});
  expect(await check({risks:[risk]}, {args:["--apply"]})).toMatchObject({status:1, stdout:""});
},30000);

it("fails closed on version mismatches, missing current manifests and malformed ciphertext", () => {
  const payload = {records:{risks:[risk]},files:{}};
  expect(() => unpack(phrase,envelope({...payload,schemaVersion:9}))).toThrow(/Unsupported/);
  expect(() => unpack(phrase,envelope({...payload,schemaVersion:2}))).toThrow(/Invalid/);
  expect(() => unpack(phrase,"CSK3.invalid")).toThrow(/Unsupported/);
  expect(() => unpack(phrase,envelope(payload)+".extra")).toThrow();
});

it("blocks unsupported and malformed records together before opening the destination", async () => {
  const records = {risks:[risk,risk,row({updated:"2026-02-30T00:00:00Z"})], policies:[row({"Policy text":{}})],
    "questionnaire-runs":[row({rows:[]})], Users:[row({title:"Private"})], "future-type":[row({})]};
  const plan = prepareRestore(phrase,pack(phrase,records,{}));
  expect(plan.report).toMatchObject({ready:false, records:1,
    invalid:[{kind:"risks",count:2},{kind:"policies",count:1},{kind:"questionnaire-runs",count:1}],
    unsupported:[{kind:"Users",count:1},{kind:"future-type",count:1}]});
  expect(JSON.stringify(plan.report)).not.toContain("Private");
  const initialize = vi.fn();
  await expect(applyRestore(plan,{initialize},{})).rejects.toThrow(/validation/);
  expect(initialize).not.toHaveBeenCalled();
});

it("rejects invalid sizes, orphaned files, conflicting historical pins and noncanonical base64", () => {
  const records = {"evidence-vault":[file]};
  for (const bad of [{}, {...files,extra:"YQ=="}, {[object]:files[object]+" "}])
    expect(() => verifyAttachments({records,files:bad})).toThrow();
  for (const change of [{fileBytes:1},{digest:"a".repeat(64)}])
    expect(() => verifyAttachments({records:{...records,history:[{previous:{...file,...change}}]},files})).toThrow();
});

it("exports and validates a full 25 MiB file plus another 8 MiB and deduplicates audit pins", async () => {
  const another = randomUUID();
  const records = {"evidence-vault":[row({object,form:"file",fileBytes:MAX_FILE_BYTES}),row({object:another})],
    auditor:[row({objectId:object})]};
  const get = vi.fn(async id => Buffer.alloc(id === object ? MAX_FILE_BYTES : 8*1024*1024,65));
  const bundle = await exportRecords({list:async kind => records[kind] || []},get,phrase);
  expect(get).toHaveBeenCalledTimes(2);
  expect(prepareRestore(phrase,bundle).report).toMatchObject({ready:true,files:2,fileBytes:33*1024*1024});
  await expect(exportRecords({list:async kind => records[kind] || []},async () => Buffer.alloc(MAX_FILE_BYTES+1),phrase)).rejects.toThrow(/limit/);
},30000);

it("rebinds encrypted records and search terms to the destination and verifies storage before commit", async () => {
  const records = {risks:[risk],policies:[policy],"evidence-vault":[file],"evidence-reviews":[row({id:file.id,decision:"Approved"})],
    "executive-observations":[row({readiness:57})]};
  const bundle = await exportRecords({list:async kind => records[kind] || []},async () => bytes,phrase);
  expect(bundle).not.toContain(policy["Policy text"]);
  const plan = prepareRestore(phrase,bundle);
  expect(plan.report).toMatchObject({ready:true,records:5,schemaVersion:2,manifestVerified:true});
  const key = randomBytes(32), tenant = randomUUID(), saved = {};
  const query = vi.fn(async (sql,args) => {
    if (sql.startsWith("INSERT")) {
      const [scope,kind,id,box,updated,,version,terms] = args;
      expect(scope).toBe(tenant);
      if (kind === "risks") expect(terms.length).toBeGreaterThan(1);
      saved[kind] = {id,updated,...JSON.parse(open(key,[tenant,kind,id,version],box))};
    }
    return {rowCount:0};
  });
  const db = {tenant,contact,initialize:async () => ({key,version:4}),tx:work => work({query})};
  const storage = {objectIds:async () => [],upload:vi.fn(),download:async () => bytes,remove:vi.fn(async () => {})};
  await applyRestore(plan,db,storage);
  expect(saved.risks).toEqual(risk);
  expect(saved.policies).toEqual(policy);
  expect(storage.upload).toHaveBeenCalledWith({key,version:4},object,bytes);
  await expect(applyRestore(plan,db,{...storage,objectIds:async () => [object]})).rejects.toThrow(/conflict/);
  expect(storage.upload).toHaveBeenCalledTimes(1);
  await expect(applyRestore(plan,db,{...storage,download:async () => Buffer.from("changed")})).rejects.toThrow(/verification/);
  expect(storage.remove).toHaveBeenCalledWith(object);
  query.mockResolvedValue({rowCount:1});
  await expect(applyRestore(plan,db,storage)).rejects.toThrow(/Destination has records/);
  expect(storage.upload).toHaveBeenCalledTimes(2);
});

it("returns counts only over the validation transport and hides decryption errors", () => {
  const bundle = pack(phrase,{policies:[policy]},{});
  const res = {set:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()};
  const check = value => validateArchive({body:Buffer.from(JSON.stringify(value)+"\n"+bundle)},res);
  check(phrase);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ready:true,records:1}));
  check(randomUUID());
  expect(res.status).toHaveBeenCalledWith(422);
  const output = JSON.stringify(res.json.mock.calls);
  for (const hidden of [phrase,policy.id,policy.title,bundle]) expect(output).not.toContain(hidden);
});
