import { expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { testAddress } from "./test-address.mjs";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { GENESIS_HASH, canonicalJson, sha256Hex, computeRecordHash, computePolicyRulesHash,
  appendCaptureRecord, appendSignoffRecord, listEvidenceIntegrity, getAnchorSummary,
  verifyEvidenceChain, exportAuditorBundle, formatAuditorCsv } from "./evidence-integrity.mjs";

const tenant = randomUUID(), evidenceId = randomUUID(), other = randomUUID();
const bytes = Buffer.from([0,255,1,128]);
const input = {tenant,evidenceId,actorId:"operator",actorName:"Operator",bytes,
  metadata:{objectId:randomUUID(),form:"file",nested:{b:1,a:2}}};
const store = {list:async kind => kind === "policies" ?
  [{id:"a","Review state":"Approved","Policy text":"Review access"},{id:"b","Review state":"Draft"}] : []};

function database() {
  const rows = [];
  const query = vi.fn(async (sql,values) => {
    if (sql.startsWith("SELECT pg_advisory_xact_lock")) return {rows:[]};
    if (sql.startsWith("INSERT")) {
      const keys = sql.match(/\(([^)]+)\)/)[1].split(",");
      const row = Object.fromEntries(keys.map((key,i) => [key,values[i]]));
      rows.push({...row,seq:String(row.seq),captured_at:new Date(row.captured_at),
        metadata:JSON.parse(JSON.stringify(row.metadata)),content_bytes:row.content_bytes == null ? null : String(row.content_bytes)});
      return {rowCount:1};
    }
    expect(sql).toContain("WHERE tenant=$1");
    const visible = rows.filter(row => row.tenant === values[0]);
    if (sql.includes("record_type='capture'")) return {rows:visible.filter(row => row.record_type === "capture" &&
      row.evidence_id === values[1] && (!values[2] || row.id === values[2])).slice(-1)};
    if (sql.includes("DESC")) return {rows:visible.slice(-1).map(row => ({...row,total:String(visible.length)}))};
    expect(sql).toContain("ORDER BY seq ASC");
    return {rows:visible};
  });
  return {rows,query};
}

async function fixture() {
  const db = database();
  const capture = await appendCaptureRecord(db,store,input);
  await appendCaptureRecord(db,store,{...input,evidenceId:other});
  const signoff = await appendSignoffRecord(db,store,{...input,decision:"approved",note:"Checked"});
  return {db,capture,signoff};
}

it("canonicalizes nested values and binds the active policies and rubric independent of input order", () => {
  expect(canonicalJson({z:undefined,b:[null,true,{"é":3,a:"\n"}],a:1}))
    .toBe('{"a":1,"b":[null,true,{"a":"\\n","é":3}]}');
  const rules = [{b:2,a:1},{c:3}];
  const hash = computePolicyRulesHash(rules,"1");
  expect(computePolicyRulesHash([{c:3},{a:1,b:2}],"1")).toBe(hash);
  expect(computePolicyRulesHash(rules,"2")).not.toBe(hash);
  expect(computePolicyRulesHash([],"1")).not.toBe(hash);
});

it("locks before reading the head, links captures across items and signs the latest matching capture", async () => {
  const {db,capture,signoff} = await fixture();
  expect(db.query.mock.calls[0][0]).toContain("pg_advisory_xact_lock");
  expect(capture).toMatchObject({seq:1,prevHash:GENESIS_HASH,contentSha256:sha256Hex(bytes),contentBytes:4,
    policyRulesHash:computePolicyRulesHash([{id:"a",text:"Review access"}],"1")});
  expect(signoff).toMatchObject({seq:3,captureId:capture.id,signoffDecision:"approved",contentSha256:null,
    prevHash:db.rows[1].record_hash});
  expect(await appendSignoffRecord(db,store,{...input,captureId:db.rows[1].id,decision:"rejected"})).toBeNull();
  expect(await listEvidenceIntegrity(db,tenant,evidenceId)).toMatchObject({status:"intact",headSeq:3,
    totalRecords:3,records:[capture,signoff]});
  expect(await getAnchorSummary(db,tenant)).toMatchObject({headSeq:3,headHash:signoff.recordHash,totalRecords:3});
  expect(await verifyEvidenceChain(db,randomUUID())).toMatchObject({status:"empty",ok:true,headHash:null,headSeq:0});
});

it("walks the full chain for filtered checks and detects altered fields, deleted rows and broken links", async () => {
  const {db} = await fixture();
  db.rows[1].actor_name = "Changed";
  const result = await verifyEvidenceChain(db,tenant,{evidenceId});
  expect(result).toMatchObject({ok:false,status:"tampered",breaks:[{seq:2,reason:"record_hash_mismatch"}]});
  expect((await listEvidenceIntegrity(db,tenant,evidenceId)).status).toBe("tampered");
  db.rows.splice(1,1);
  expect((await verifyEvidenceChain(db,tenant)).breaks.map(b => b.reason)).toEqual(["seq_gap","prev_hash_mismatch"]);
});

it("checks only requested files, including missing or changed bytes", async () => {
  const {db} = await fixture();
  for (const actual of [bytes,null,Buffer.from("changed")]) {
    const loadFileBytes = vi.fn(async () => actual);
    const result = await verifyEvidenceChain(db,tenant,{evidenceId,verifyFiles:true,loadFileBytes});
    expect(loadFileBytes).toHaveBeenCalledTimes(1);
    expect(result.checkedFiles).toBe(1);
    expect(result.ok).toBe(actual === bytes);
    if (!result.ok) expect(result.breaks[0].reason).toBe("file_hash_mismatch");
  }
});

it("accepts current and historical anchors and detects truncation even down to an empty chain", async () => {
  const {db,capture,signoff} = await fixture();
  for (const record of [capture,signoff]) {
    expect(await verifyEvidenceChain(db,tenant,{expectedHeadHash:record.recordHash.toUpperCase()}))
      .toMatchObject({ok:true,anchorCheck:{matched:true,matchedAtSeq:record.seq,isCurrentHead:record === signoff}});
  }
  for (const length of [2,0]) {
    db.rows.length = length;
    expect(await verifyEvidenceChain(db,tenant,{expectedHeadHash:signoff.recordHash}))
      .toMatchObject({ok:false,status:"tampered",anchorCheck:{matched:false},breaks:[{reason:"anchor_mismatch"}]});
  }
});

it("exports normalized snake_case records and neutralizes spreadsheet formulas with quoted multiline cells", async () => {
  const {db,signoff} = await fixture();
  const bundle = JSON.parse(JSON.stringify(await exportAuditorBundle(db,tenant)));
  expect(bundle).toMatchObject({schemaVersion:"1.0",tenant,headHash:signoff.recordHash,totalRecords:3});
  expect(bundle.verifyCommand).toContain("--anchor "+signoff.recordHash);
  for (const row of bundle.records) {
    expect(row.record_hash).toBe(computeRecordHash(row));
    expect(row).toHaveProperty("evidence_id");
    expect(row).not.toHaveProperty("evidenceId");
  }
  const csv = formatAuditorCsv([{...bundle.records[0],actor_name:"\u200b＝SUM(1)",note:'@x,"y"\r\nline'}]);
  expect(csv).toContain("'\u200b＝SUM(1)");
  expect(csv).toContain("\"'@x,\"\"y\"\"\nline\"");
  expect(csv.endsWith("\r\n")).toBe(true);
});

it("installs forced tenant scope, revokes changes and exercises each blocked statement in PostgreSQL", () => {
  const sql = readFileSync(new URL("./migrations/005-evidence-capture-integrity.sql",import.meta.url),"utf8");
  expect(sql).toContain("FORCE ROW LEVEL SECURITY");
  expect(sql).toContain("WITH CHECK (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid)");
  expect(sql).toContain("REVOKE UPDATE, DELETE, TRUNCATE ON evidence_capture_records FROM app");
  expect(sql).toMatch(/BEFORE UPDATE OR DELETE OR TRUNCATE ON evidence_capture_records\s+FOR EACH STATEMENT EXECUTE FUNCTION reject_evidence_capture_change/);
  const live = readFileSync(new URL("./rls.integration.mjs",import.meta.url),"utf8");
  for (const verb of ["UPDATE","DELETE FROM","TRUNCATE"]) expect(live).toContain(verb+" evidence_capture_records");
});

it("serves uploads, reviews and integrity routes with session, origin and role checks", async () => {
  const client = database(), records = new Map(), objects = new Map();
  const db = {
    async list(kind) { return [...(records.get(kind)?.values() || [])]; },
    async lockRecord(kind,id) { return records.get(kind)?.get(id); },
    async put(kind,data,id=randomUUID()) {
      if (!records.has(kind)) records.set(kind,new Map());
      records.get(kind).set(id,{...data,id,updated:new Date()});
      return id;
    },
    async recall(kind,id) { if (kind === "session" && id) return {email:testAddress(id)}; },
    transaction:work => work(db)
  };
  vi.doMock("./db.mjs", () => ({tenant,initialize:async () => ({}),repository:() => db,
    secret:randomUUID,tx:work => work(client)}));
  vi.doMock("./runtime.mjs", () => ({collectorContext:() => ({})}));
  vi.doMock("./monitor.mjs", () => ({collect:vi.fn()}));
  vi.doMock("./storage.mjs", () => ({check:async () => {},download:async (_,id) => objects.get(id),
    upload:async (_,id,bytes) => objects.set(id,bytes)}));
  vi.doMock("./auth.mjs", async original => ({...await original(),roleFor:async (_,store,email) => email.split("@")[0]}));
  let app;
  const server = createServer((req,res) => app(req,res)).listen(0,"127.0.0.1");
  try {
    await once(server,"listening");
    const origin = "http://127.0.0.1:" + server.address().port;
    vi.stubEnv("PUBLIC_ORIGIN",origin);
    vi.stubEnv("SAMPLE_WORKSPACE","off");
    vi.stubEnv("SSO_PROVIDER","local");
    app = await (await import("./api.mjs")).createApi();
    const call = (role,path,body,source=origin) => fetch(origin+"/api/"+path,{
      method:body ? "POST" : "GET",headers:{origin:source,cookie:role ? "sid="+role : "","content-type":"application/json"},
      body:JSON.stringify(body)
    });
    const path = "evidence/integrity";
    expect((await call("",path)).status).toBe(401);
    for (const role of ["auditor","guest","owner"]) {
      expect((await call(role,path)).status).toBe(403);
      expect((await call(role,path+"/anchor")).status).toBe(403);
      expect((await call(role,path+"/verify",{})).status).toBe(403);
      expect((await call(role,path+"/export")).status).toBe(403);
    }
    const file = Buffer.from("access review");
    const {id} = await (await call("editor","data/evidence-vault",{
      title:"Report",filename:"report.txt",file:file.toString("base64")})).json();
    const item = await db.lockRecord("evidence-vault",id);
    const list = await (await call("viewer",path+"?evidenceId="+id)).json();
    expect(list).toMatchObject({status:"intact",records:[{contentSha256:sha256Hex(file),contentBytes:file.length}]});
    const review = {decision:"Adequate",note:"Checked",revision:item.revision,updated:item.updated,reviewId:""};
    expect((await call("admin","evidence/"+id+"/review",review)).status).toBe(200);
    const sign = "evidence/"+id+"/signoff", body = {decision:"rejected",note:"Expired"};
    for (const role of ["viewer","auditor","guest","owner"]) expect((await call(role,sign,body)).status).toBe(403);
    expect((await call("editor",sign,body,"https://other.example.test")).status).toBe(403);
    expect((await call("editor",sign,{...body,captureId:randomUUID()})).status).toBe(409);
    expect((await call("admin",sign,body)).status).toBe(201);
    const anchor = await (await call("viewer",path+"/anchor")).json();
    expect(anchor.headSeq).toBe(3);
    const verify = {verifyFiles:true,expectedHeadHash:anchor.headHash};
    expect((await call("viewer",path+"/verify",verify,"https://other.example.test")).status).toBe(403);
    expect(await (await call("viewer",path+"/verify",verify)).json()).toMatchObject({ok:true,checkedFiles:1});
    objects.set(item.object,Buffer.from("changed"));
    expect(await (await call("viewer",path+"/verify",verify)).json()).toMatchObject({
      ok:false,breaks:[{reason:"file_hash_mismatch"}]});
    const bundle = await (await call("admin",path+"/export")).json();
    expect(bundle.records.map(r => r.signoff_decision)).toEqual([null,"approved","rejected"]);
    expect(await (await call("viewer",path+"/export?format=csv")).text()).toContain("content_sha256");
  } finally {
    vi.unstubAllEnvs();
    await new Promise(resolve => server.close(resolve));
  }
},15000);
