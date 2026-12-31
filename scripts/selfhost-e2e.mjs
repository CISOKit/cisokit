import { frameworkExamples, latestTests, testHealth } from "../selfhost/coverage.mjs";
import { readZip } from "../selfhost/audit-pack.mjs";
import { drawSample, populationDigest } from "../selfhost/sampling.mjs";
import { testAddress } from "../selfhost/test-address.mjs";
import { sourceDigest } from "./source-digest.mjs";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { existsSync, renameSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { sections, routes, derived, sampleRoutes } from "../selfhost/model.mjs";
import { encode } from "../selfhost/operator.mjs";
// Synthetic data only. Two unique compose projects are created and always torn down.
if (existsSync("STOP") || existsSync(".env")) throw Error("Review requires an isolated environment");
const parallel = process.argv.includes("--parallel-review");
import {basename,dirname} from "node:path";
const packaged = basename(process.cwd())==="docker-package" && basename(dirname(process.cwd()))===".local-review";
const review = packaged ? ".." : parallel ? ".local-review/integration" : ".local-review";
import {createServer} from "node:net";
// Reserve both loopback ports together so independent local reviews can coexist.
async function reserve() {
  const server=createServer();
  await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  return server;
}
const listeners=await Promise.all([reserve(),reserve()]);
const [port,restorePort]=listeners.map(s=>s.address().port);
await Promise.all(listeners.map(s=>new Promise(resolve=>s.close(resolve))));
const origin = "http://127.0.0.1:" + port;
const dr = "http://127.0.0.1:" + (restorePort);
const password = randomBytes(32).toString("hex");
const project = "cisokit-test-" + randomUUID();
// Do not pass operator integration settings or Compose overrides to synthetic projects.
const localEnvironment = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(?:COMPOSE_|SCIM_|SSO_|OIDC_|SAML_|OKTA_|ENTRA_|GOOGLE_|GITHUB_|TRUST_|IDP_|ADMIN_HASH$)/i.test(name)));
const env = {
  ...localEnvironment, COMPOSE_DISABLE_ENV_FILE:"1",
  PUBLIC_ORIGIN: origin, PUBLIC_GUIDES:"true", SAMPLE_WORKSPACE:"on",
  REVIEW_PORT: String(port),
  ADMIN_HASH: await encode(password),
  GITHUB_ORG: "", GITHUB_REPOS: "", GITHUB_TOKEN: "",
  SSO_PROVIDER: "", OKTA_CHECKS_TOKEN: "",
  SSO_GROUP_ROLES: JSON.stringify({ Readers: "viewer", Editors: "editor" }),
  SSO_DEFAULT_ROLE: "guest",
  SSO_JIT: "false",
  MANAGED_HOSTING_URL: "",
  TRUST_CRM_PROVIDER:"", TRUST_CRM_URL:"", TRUST_CRM_TOKEN:"", TRUST_QUALIFIED_STAGE:"",
  SCIM_TOKEN_HASH: "",
};
function compose(...args) {
  return execFileSync("docker", ["compose", "-p", project, ...args], { env, stdio: "inherit" });
}
const guides = JSON.parse(readFileSync("docs/manifest.json", "utf8"));
const media = review + "/media";
const recordings = review + "/recordings/" + project;
mkdirSync(media, { recursive: true });
const report = { schema: 1, routeSource: "selfhost/model.mjs routes and docs/manifest.json", routesExpected: routes.length + guides.length,
  composeProjects: [project, project + "-dr"], healthyBeforeCrawl: {}, routes: [],
  charts: { pages: 0, detected: 0, rendered: 0, surfaces: [] }, reports: [], flows: [], hostingLinks: [], roles: {} };
function inspectStack() {
  const ps = execFileSync("docker", ["compose","-p",project,"ps","--format","json"], {env, encoding:"utf8"});
  const services = ps.trim().split(/\r?\n/).flatMap(line => JSON.parse(line));
  for (const name of ["api","worker","web","postgres","store"]) {
    const row = services.find(s => s.Service === name);
    assert.equal(row?.Health, "healthy", name);
    const security = execFileSync("docker", ["inspect","--format",
      "{{.HostConfig.ReadonlyRootfs}} {{json .HostConfig.CapDrop}} {{json .HostConfig.SecurityOpt}} {{.HostConfig.PidsLimit}}",
      row.ID], {encoding:"utf8"}).trim();
    assert.equal(security, 'true ["ALL"] ["no-new-privileges:true"] ' + (name==="store" ? 512 : 256), name);
    const networks = JSON.parse(execFileSync("docker", ["inspect","--format",
      "{{json .NetworkSettings.Networks}}",row.ID], {encoding:"utf8"}));
    const expected = {web:["default"],postgres:["database"],store:["evidence"],
      api:["database","default","evidence"],worker:["database","evidence","outbound"]};
    assert.deepEqual(Object.keys(networks).sort(), expected[name].map(net=>project+"_"+net));
    if (name==="postgres" || name==="store") {
      const [network] = Object.keys(networks);
      assert.equal(execFileSync("docker", ["network","inspect","--format","{{.Internal}}",network],
        {encoding:"utf8"}).trim(), "true");
    }
    report.healthyBeforeCrawl[name] = true;
    if (name === "api") {
      report.imageSourceDigest = execFileSync("docker", ["inspect","--format",'{{index .Config.Labels "org.cisokit.source-digest"}}',row.ID], {encoding:"utf8"}).trim();
      assert.equal(report.imageSourceDigest,sourceDigest(),"Image is older than source. Run npm run review:docker.");
    }
    if (name === "api") report.imageDigest = execFileSync("docker", ["inspect","--format","{{.Image}}",row.ID], { encoding:"utf8" }).trim();
  }
}
let browser;
try {
  compose("up", "--no-build", "--pull", "never", "-d", "--wait", "--wait-timeout", "150");
  inspectStack();
  execFileSync("docker", ["compose","-p",project,"exec","-T","api","node","--input-type=module"], {
    env, input:readFileSync("scripts/envelope-probe.mjs"), timeout:90000, stdio:["pipe","ignore","inherit"],
  });
  report.envelope={kms:"loopback mock",postgres:true,s3:true,localRestore:true,blindIndexRebuilt:true,
    failedWrapRolledBack:true,wrongContextRejected:true,missingVersionRejected:true,objectSwapRejected:true};
  report.flows.push("mock KMS source to local restore with blind index and S3 attachment");
  // Exercise the packaged reader with synthetic responses and no provider connection.
  const directory = execFileSync("docker", ["compose", "-p", project, "exec", "-T", "api", "node", "--input-type=module", "-e", `
    import {randomUUID} from "node:crypto"
    import {idpReader,idpChecks} from "./selfhost/idp-checks.mjs"
    import {runChecks} from "./selfhost/collectors.mjs"
    import {collect} from "./selfhost/monitor.mjs"
    const domain = "example.test"
    let missingFactor=true
    const users = Array.from({length:12}, (_,i) => ({
      id:"pilot"+i, status:"ACTIVE", profile:{email:"pilot"+i+"@"+domain},
      lastLogin:i===0?"2025-01-01":"2026-12-20"
    }))
    const idp = idpReader({SSO_PROVIDER:"okta",SSO_DOMAIN:domain,
      OKTA_ISSUER:"https://id.example.test", OKTA_CHECKS_TOKEN:randomUUID()}, async url => {
      const path = new URL(url).pathname
      if (path === "/api/v1/users") return Response.json(users)
      if (path.endsWith("/roles")) return Response.json(path.endsWith("/pilot0/roles")?[{status:"ACTIVE"}]:[])
      if (path.endsWith("/factors")) return Response.json(missingFactor && path.endsWith("/pilot1/factors")?[]:[{status:"ACTIVE",factorType:"push"}])
      throw Error("Unexpected directory request")
    })
    const rows = await runChecks({idp,now:Date.parse("2026-12-23"),
      list:async()=>users.map(u=>({userName:u.profile.email,active:true}))},idpChecks)
    const records=new Map()
    const db={
      // Population files are sealed only through a store that can lock and read back a record.
      lockRecord:async (kind,id)=>records.get(kind)?.get(id),
      list:async kind=>[...(records.get(kind)?.values() ?? [])],
      put:async (kind,row,id=randomUUID())=>{
        if (!records.has(kind)) records.set(kind,new Map())
        records.get(kind).set(id,{...row,id})
      }
    }
    await db.put("controls",{check:idpChecks[0].id,title:"Second factor","Cadence days":"1"},"mfa")
    await db.put("evidence-vault",{Control:"mfa",object:"sample",title:"Enrollment",uploadedAt:"2026-12-20"})
    const timeline=[]
    for (const [day,missing] of [[20,false],[22,true],[22,true],[23,false]]) {
      missingFactor=missing
      const snapshot=await collect(db,{idp,now:Date.UTC(2026,11,day)},[idpChecks[0]])
      timeline.push({result:snapshot.checks[idpChecks[0].id].result,drift:snapshot.drift,
        stale:snapshot.staleFiles,actions:(await db.list("actions")).length})
    }
    process.stdout.write(JSON.stringify({rows,timeline,observations:(await db.list("observations")).length}))
  `], {env,encoding:"utf8"});
  const {rows:outcomes,timeline,observations} = JSON.parse(directory);
  assert.equal(observations,1);
  assert.deepEqual(timeline,[
    {result:"Passed",drift:0,stale:0,actions:0},
    {result:"Failed",drift:1,stale:1,actions:2},
    {result:"Failed",drift:0,stale:1,actions:2},
    {result:"Passed",drift:0,stale:1,actions:2},
  ]);
  assert.deepEqual(outcomes.map(row=>row.result), ["Failed","Passed","Failed","Passed"]);
  assert(outcomes.every(row=>!row.detail.includes("@")));
  report.collectors = {idp:{ran:outcomes.length, transport:"synthetic", outcomes,timeline,observations}};
  const replayResults = execFileSync("docker", ["compose","-p",project,"exec","-T","api","node","--input-type=module","-e", `
    import {awsChecks} from "./selfhost/aws-checks.mjs";
    import {githubChecks} from "./selfhost/github-checks.mjs";
    import {collect} from "./selfhost/monitor.mjs";
    import {initialize, repository} from "./selfhost/db.mjs";
    import assert from "node:assert/strict";
    const report={};
    for(const check of [awsChecks.find(c=>c.id==="aws-root-mfa"),githubChecks.find(c=>c.id==="github-mfa")]){
      const rows={controls:[{id:"c",check:check.id,title:"Access"}]};
      const db={list:async k=>rows[k]||[],
        // Population files are sealed only through a store that can lock and read back a record.
        lockRecord:async (k,id)=>(rows[k]||[]).find(r=>r.id===id) ?? null,put:async(k,row,id)=>{
        rows[k]=[...((rows[k]||[]).filter(r=>!id||id!==r.id)),{...row,id}];
      }};
      const runs=[];
      for(const enabled of [true,false]){
        const result=await collect(db,{aws:async()=>({SummaryMap:{AccountMFAEnabled:Number(enabled)}}),
          github:async()=>[enabled]},[check]);
        runs.push({result:result.checks[check.id].result, drift:result.drift});
      }
      assert.deepEqual(runs.map(r=>r.result),["Passed","Failed"]);
      assert.equal(rows.actions.length,1);
      assert.equal(rows.observations.length,1);
      report[check.collector]={runs,drift:{raised:rows.actions.length},transport:"synthetic replay"};
    }
    const db=repository(await initialize()), rollback=new Error("rollback benchmark");
    import express from "express";
    import {scim,digest,reconcileGoogleSessions} from "./selfhost/auth.mjs";
    import {googleDirectoryReader} from "./selfhost/idp-checks.mjs";
    import {randomUUID} from "node:crypto";
    report.scim=[];
    for (const provider of ["okta","entra_id","google_workspace"]) {
      const token=randomUUID(), session=randomUUID(), userName=provider+"@"+"example.test";
      const app=express();
      app.use(express.json());
      app.all("/Users{/:id}",(req,res,next)=>{req.params.kind="Users";next()},
        scim({SSO_PROVIDER:provider,SCIM_TOKEN_HASH:digest(token).toString("hex"),SCIM_SOURCE_CIDRS:"127.0.0.1/32"},db));
      const server=app.listen(0,"127.0.0.1");
      await new Promise(resolve=>server.once("listening",resolve));
      try {
        const url="http://127.0.0.1:"+server.address().port+"/Users";
        const headers={authorization:"Bearer "+token,"content-type":"application/json"};
        assert.equal((await fetch(url)).status,401);
        const created=await fetch(url,{method:"POST",headers,body:JSON.stringify({userName,active:true})});
        assert.equal(created.status,201);
        const {id}=await created.json();
        await db.remember("session",session,{email:userName},120);
        assert.ok(await db.recall("session",session));
        assert.equal((await fetch(url+"/"+id,{method:"DELETE",headers})).status,204);
        assert.equal(await db.recall("session",session),undefined);
        assert.equal((await db.list("Users",userName))[0].active,false);
        report.scim.push({provider,created:true,deactivated:true,sessionRevoked:true});
      } finally { server.close(); }
    }
    try {
      await db.transaction(async store=>{
        const active=randomUUID(),suspended=randomUUID(),missing=randomUUID();
        const addr=name=>name+"@"+"example.test";
        for (const [id,name] of [[active,"active"],[suspended,"suspended"],[missing,"missing"]]){
          await store.remember("session",id,{email:addr(name)},120);
          await store.put("people",{title:name,Email:addr(name),Status:"Active"},id);
        }
        const reader=googleDirectoryReader({SSO_PROVIDER:"google_workspace",SSO_DOMAIN:"example.test",GOOGLE_DIRECTORY_TOKEN:randomUUID()},
          async()=>Response.json({users:[{primaryEmail:addr("active"),suspended:false},{primaryEmail:addr("suspended"),suspended:true}]}));
        assert.equal(await reconcileGoogleSessions(store,reader),2);
        assert.ok(await store.recall("session",active));
        for(const id of [suspended,missing]){
          assert.equal(await store.recall("session",id),undefined);
          assert.equal((await store.lockRecord("people",id)).Status,"Left");
        }
        report.googleReader={activeRetained:true,suspendedRevoked:true,missingRevoked:true};
        throw rollback;
      });
    } catch(error){ if(error!==rollback) throw error; }
    const other=repository(await initialize());
    const attempts=await Promise.all(Array.from({length:62},(_,i)=>(i%2?other:db).reserveScim("192.0.2.5")));
    assert.deepEqual(attempts.sort((a,b)=>a-b),Array.from({length:62},(_,i)=>i+1));
    assert.equal(await other.reserveScim("192.0.2.6"),1);
    const timings=[];
    try {
      await db.transaction(async store=>{
        for(let i=0;i<10000;i++) await store.put("controls",{title:"Benchmark item"+i});
        for(let i=0;i<40;i++){
          const start=performance.now();
          const rows=await store.search(["benchmark","item"+(9000+i)]);
          assert.equal(rows.length,1);
          timings.push(performance.now()-start);
        }
        throw rollback;
      });
    } catch(error){ if(error!==rollback) throw error; }
    report.search={records:10000,samples:timings.length,p95ms:timings.sort((a,b)=>a-b)[37]};
    console.log(JSON.stringify(report));
    process.exit(0);
  `],{env,encoding:"utf8",maxBuffer:4000000});
  const {aws,github,search,scim,googleReader} = JSON.parse(replayResults.trim().split("\n").at(-1));
  Object.assign(report.collectors,{aws,github});
  report.scim=scim;
  report.googleReader=googleReader;
  for (const {provider} of scim) report.flows.push(provider+" SCIM deactivation revokes session");
  assert(scim.length===3 && scim.every(cell=>cell.sessionRevoked));
  report.flows.push("SCIM deactivate purges session");
  report.search=search;
  report.flows.push("recorded collector drift");
  // Tenant isolation with data in both tenants inside one database.
  const isolation = execFileSync("docker", ["compose", "-p", project,
    "exec",
    "-T",
    "api",
    "node",
    "--input-type=module",
    "-e",
    `
 import {tx,tenant,secret} from './selfhost/db.mjs'
 import pg from 'pg'
 const bare = new pg.Client({ host:"postgres",database:"cisokit",user:"app",password:secret("db") })
 await bare.connect()
 const checks = []
 const indexes=(await bare.query("SELECT indexname FROM pg_indexes WHERE schemaname='public' AND indexname IN ('record_search','active_sessions') ORDER BY indexname")).rows
 assert.deepEqual(indexes.map(r=>r.indexname),["active_sessions","record_search"])
 async function expectEmpty(client, name, sql, params=[]) {
   const observed = (await client.query(sql,params)).rowCount
   assert.equal(observed,0)
   checks.push({name,sql,expect:0,observed})
 }
 const tables = (await bare.query("SELECT relname AS name, relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p') ORDER BY relname")).rows
 assert.deepEqual(tables.map(t=>t.name),["evidence_capture_records","policy_check_audit_log","policy_exceptions","records","tenant_keys","transient"])
 assert(tables.every(t=>t.rls && t.forced))
 const appRole = (await bare.query("SELECT rolsuper AS superuser, rolbypassrls AS bypassrls FROM pg_roles WHERE rolname=current_user")).rows[0]
 appRole.ownsTables = (await bare.query("SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=current_user")).rowCount > 0
 assert.deepEqual(appRole,{superuser:false,bypassrls:false,ownsTables:false})
 const canEscalate = (await bare.query(\`
   SELECT has_schema_privilege(current_user,'public','CREATE') OR EXISTS (
     SELECT FROM pg_roles WHERE pg_has_role(current_user,oid,'MEMBER')
       AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolname='cisokit_owner')
   ) OR EXISTS (
     SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p')
       AND has_table_privilege(current_user,oid,'TRUNCATE,TRIGGER')
   ) AS unsafe\`)).rows[0].unsafe
 assert.equal(canEscalate,false)
 for(const table of ["evidence_capture_records","policy_check_audit_log","policy_exceptions","records","tenant_keys","transient"])
   await expectEmpty(bare,"unset tenant","SELECT 1 FROM "+table)
 await assert.rejects(bare.query("INSERT INTO tenant_keys VALUES(gen_random_uuid(),1,uuid_send(gen_random_uuid()),now())"),{code:"42501"})
 // PostgreSQL resets a transaction-local custom setting to an empty string on reuse.
 await bare.query("BEGIN")
 await bare.query("SELECT set_config('app.tenant',$1,true)", [tenant])
 assert.equal((await bare.query("SELECT 1 FROM tenant_keys")).rowCount,1)
 await bare.query("COMMIT")
 await bare.query("BEGIN")
 await bare.query("SET LOCAL row_security = off")
 for (const {name} of tables) {
   await bare.query("SAVEPOINT no_bypass")
   const sql = "SELECT 1 FROM " + name
   await assert.rejects(bare.query(sql), error => {
     checks.push({name:"row_security off",sql,expect:"42501",observed:error.code})
     return error.code === "42501"
   })
   await bare.query("ROLLBACK TO SAVEPOINT no_bypass")
 }
 await bare.query("ROLLBACK")
 for(const table of ["evidence_capture_records","policy_check_audit_log","policy_exceptions","records","tenant_keys","transient"])
   await expectEmpty(bare,"reused connection","SELECT 1 FROM "+table)
 await bare.end()
 import assert from 'node:assert/strict'
 await tx(async c=>{
 await c.query("SAVEPOINT isolation_fixtures")
 assert.equal((await c.query('select * from tenant_keys')).rowCount,1)
 const session = "INSERT INTO transient(tenant,purpose,lookup,ciphertext,expires) VALUES($1,'isolation','probe','fixture',now()+interval '1 minute')"
 await c.query(session,[tenant])
 await c.query("INSERT INTO records(tenant,kind,id,version,ciphertext) VALUES ($1,'isolation',gen_random_uuid(),1,'first')",[tenant])
 await c.query("UPDATE records SET search_terms=ARRAY['fixture'] WHERE kind='isolation'")
 await c.query("INSERT INTO records(tenant,kind,id,version,ciphertext,search_terms) SELECT $1,kind,gen_random_uuid(),1,'fixture',ARRAY['risk-probe'] FROM unnest(ARRAY['risks','actions']) AS kind",[tenant])
 const riskQuery = "SELECT 1 FROM records WHERE kind IN ('risks','actions') AND search_terms @> ARRAY['risk-probe']"
 assert.equal((await c.query(riskQuery)).rowCount,2)
 const queries=["SELECT 1 FROM records WHERE search_terms @> ARRAY['fixture']","SELECT 1 FROM transient WHERE purpose='isolation' AND expires>now()"]
 for(const sql of queries) assert.equal((await c.query(sql)).rowCount,1)
 const other = (await c.query("select set_config('app.tenant',gen_random_uuid()::text,true) as id")).rows[0].id
 for(const sql of queries) await expectEmpty(c,"migration 002",sql)
 assert.equal((await c.query(riskQuery)).rowCount,0)
 assert.equal((await c.query("UPDATE records SET search_terms=NULL WHERE kind IN ('risks','actions') AND tenant=$1",[tenant])).rowCount,0)
 for(const table of ["evidence_capture_records","policy_check_audit_log","policy_exceptions","records","tenant_keys","transient"]) await expectEmpty(c,"other tenant","SELECT 1 FROM "+table)
 await c.query("INSERT INTO tenant_keys(tenant,version,wrapped) SELECT current_setting('app.tenant')::uuid,1,uuid_send(gen_random_uuid())")
 await c.query(session,[other])
 assert.equal((await c.query("SELECT 1 FROM transient WHERE purpose='isolation'")).rowCount,1)
 await c.query("INSERT INTO records(tenant,kind,id,version,lookup,ciphertext) SELECT current_setting('app.tenant')::uuid,'isolation',gen_random_uuid(),1,null,'second'")
 assert.equal((await c.query("select ciphertext from records")).rows[0].ciphertext,'second')
 for(const sql of [
   "UPDATE records SET search_terms=ARRAY['cross'] WHERE tenant=$1 AND search_terms @> ARRAY['fixture']",
   "UPDATE transient SET started=now() WHERE tenant=$1 AND purpose='isolation'",
   "UPDATE records SET ciphertext='cross' WHERE tenant=$1",
   "UPDATE tenant_keys SET wrapped=wrapped WHERE tenant=$1",
   "UPDATE transient SET ciphertext='cross' WHERE tenant=$1",
   "DELETE FROM records WHERE tenant=$1",
   "DELETE FROM transient WHERE tenant=$1",
   "DELETE FROM tenant_keys WHERE tenant=$1"
 ]) await expectEmpty(c,"cross-tenant write",sql,[tenant])
 for(const sql of [
   "INSERT INTO records(tenant,kind,id,version,ciphertext) VALUES ($1,'isolation',gen_random_uuid(),1,'cross')",
   "INSERT INTO tenant_keys(tenant,version,wrapped) VALUES ($1,2,uuid_send(gen_random_uuid()))",
   session,
   "UPDATE records SET tenant=$1 WHERE kind='isolation'",
   "UPDATE transient SET tenant=$1 WHERE purpose='isolation'",
   "UPDATE tenant_keys SET tenant=$1 WHERE version=1"
 ]) {
   await c.query('SAVEPOINT denied_write')
   await assert.rejects(c.query(sql,[tenant]), error => {
     const name = sql.startsWith("UPDATE") ? "tenant reassignment" : "cross-tenant insert"
     checks.push({name,sql,expect:"42501",observed:error.code})
     return error.code === "42501"
   })
   await c.query('ROLLBACK TO SAVEPOINT denied_write')
 }
 await c.query("SELECT set_config('app.tenant',$1,true)",[tenant])
 assert.equal((await c.query(riskQuery)).rowCount,2)
 assert.deepEqual((await c.query("select ciphertext from records where kind='isolation'")).rows,[{ciphertext:'first'}])
 assert.equal((await c.query("SELECT 1 FROM transient WHERE purpose='isolation'")).rowCount,1)
 await c.query("ROLLBACK TO SAVEPOINT isolation_fixtures")
 })
 process.stdout.write(JSON.stringify({tables,appRole,canEscalate,checks,indexes}),()=>process.exit(0))`],
    {env,encoding:"utf8",stdio:["ignore","pipe","inherit"]});
  const {checks:sqlChecks,...rls} = JSON.parse(isolation);
  report.rls = rls;
  report.tenantIsolation = {tenants:2,passed:true, tables:report.rls.tables.map(t=>t.name),
    riskAndActionSearchIsolated:true,
    operations:["SELECT","INSERT","UPDATE","DELETE"],
    checks:sqlChecks};
  report.flows.push("tenant isolation");
  browser = await chromium.launch(process.platform === "win32" ? { channel: "msedge" } : {});
  mkdirSync(".local-review", { recursive: true });
  const context = await browser.newContext({
    recordVideo: { dir: recordings },
    viewport: { width: 1360, height: 900 },
  });
  const page = await context.newPage(),
    errors = [];
  await page.route("**/*", (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
  );
  page.on("pageerror", () => errors.push("script"));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push("console");
  });
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(new URL(r.url()).pathname);
  });
  page.on("requestfailed", (r) => errors.push(new URL(r.url()).pathname));
  const api = context.request;
  async function waitForBudget(needed) {
    // Respect the server's shared 300 request window on loopback, including the browser crawl.
    const budget = await api.get(origin + "/api/config");
    assert.equal(budget.status(),200);
    const remaining = Number(budget.headers()["x-ratelimit-remaining"]);
    const resetAt = Number(budget.headers()["x-ratelimit-reset"]) * 1000;
    assert.ok(Number.isFinite(remaining) && Number.isFinite(resetAt));
    if (remaining < needed) {
      const delay = Math.max(0,resetAt - Date.now() + 1000);
      assert.ok(delay <= 65000);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  const sitemap = await (await api.get(origin+"/sitemap.xml")).text();
  assert.match(sitemap,/\/public<\/loc>/);
  const samplePaths = Object.keys(sampleRoutes).map(s=>"/sample/"+s);
  const publicUrls = ["/public","/hosting","/help",...guides.map(g=>"/help/"+g.slug),"/sample",...samplePaths];
  assert.deepEqual(await (await api.get(origin+"/routes.json")).json(), publicUrls);
  for (const path of ["/","/index.html"]) {
    const html = await (await api.get(origin+path)).text();
    const nav = html.match(/<nav data-crawl hidden>(.*?)<\/nav>/)[1];
    assert.deepEqual([...nav.matchAll(/href="([^"]+)"/g)].map(m=>m[1]),publicUrls);
  }
  assert.doesNotMatch(await (await api.get(origin+"/sample/controls")).text(), /data-crawl/);
  for (const path of publicUrls)
    assert(sitemap.includes("<loc>"+origin+path+"</loc>"),path);
  assert.equal(sitemap.match(/<loc>/g)?.length,4+guides.length+samplePaths.length);
  report.crawlIndex={paths:publicUrls,matchesSitemap:true};
  report.hostingLinksTotal = 0;
  report.upsell = {byRoute:{}};
  async function countPrompts(route) {
    const count = await page.locator("[data-hosting-prompt]").count();
    report.upsell.byRoute["/"+route] = await page.locator('a[href*="hosting"], a[href^="https://cloud.example.test"], a:has-text("CISOKit Cloud")').count();
    assert(count <= (["system","hosting","help/backup","help/upgrade","help/hardening","help/runbook","setup"].includes(route)?1:0));
    report.hostingLinksTotal += count;
  }
  const post = (path, data, request = api) =>
    request.post(origin + path, { headers: { Origin: origin }, data });
  assert.equal((await api.get(origin + "/api/data/risks")).status(), 401);
  assert.equal((await api.get(origin + "/api/checks/catalog")).status(), 401);
  assert.equal((await api.get(origin+"/sso/start?test=1")).status(),403);
  report.newUiFrameworks = 0;
  async function checkCopy(locator) {
    for (const text of await locator.allInnerTexts()) {
      report.newUiFrameworks += (text.match(/\b(SOC ?2|HIPAA|NIST|ISO 27001|PCI DSS)\b/gi)||[]).length;
      assert.doesNotMatch(text,new RegExp("\\bhi"+"trust\\b","i"));
      assert.doesNotMatch(text,/[\u2013\u2014]/);
      report.frameworkDenied = 0;
    }
  }
  await page.goto(origin + "/invite");
  await page.locator("main").waitFor();
  await checkCopy(page.locator("body"));
  await page.goto(origin);
  await page.getByLabel("Operator passphrase").waitFor();
  await checkCopy(page.locator("body"));
  assert.equal((await post("/api/search",{query:"backup"})).status(),401);
  await page.getByRole("link",{name:"Sample workspace",exact:true}).click();
  await page.getByTestId("page-ready").waitFor();
  assert.deepEqual(await page.locator(".sample-grid a").evaluateAll(links=>links.map(a=>a.pathname)),samplePaths);
  const sample = {enabled:true,routes:[],charts:0,chartPages:0,writeRejected:[]};
  for (const method of ["POST","PUT","DELETE","PATCH"]) {
    assert.equal((await api.fetch(origin+"/api/sample/vendors",{method})).status(),405);
    sample.writeRejected.push(method);
  }
  for (const kind of ["auditor","data/auditor","export","search","data/people"])
    assert.equal((await api.get(origin+"/api/sample/"+kind)).status(),404);
  const vendors = await (await api.get(origin+"/api/sample/vendors")).json();
  assert.equal(vendors.length,8);
  assert(!/contact|email|answer/i.test(JSON.stringify(vendors)));
  for (const path of samplePaths) {
    console.log("checking",path);
    const nav=await page.goto(origin+path);
    assert.equal(nav.status(),200);
    await page.getByTestId("page-ready").waitFor({timeout:7000});
    assert.equal(await page.locator("[data-page-header]").count(),1);
    assert.equal(await page.locator("[data-sample]").count(),1);
    assert.equal(await page.locator("form, [data-hosting-prompt], a[href^='/api/']").count(),0);
    await countPrompts(path.slice(1));
    const charts = await page.locator("svg[data-chart]").all();
    sample.detected = (sample.detected ?? 0) + charts.length;
    for (const chart of charts) {
      assert((await chart.boundingBox()).width>0);
      assert(await chart.locator("rect").count()>0);
      assert(await chart.locator("xpath=../table//td").count()>0);
    }
    if (charts.length) sample.chartPages++;
    sample.charts+=charts.length;
    sample.routes.push(path);
    if (path==="/sample/evidence") {
      await page.getByRole("button",{name:"Show details",exact:true}).first().click();
      await page.getByText(/Version 2/).first().waitFor();
    }
    await page.screenshot({path:media+"/"+path.slice(1).replace("/","-")+".png",fullPage:true});
  }
  assert(sample.chartPages>=5);
  assert.equal(sample.detected,sample.charts);
  sample.rendered=sample.charts;
  assert.deepEqual(errors,[]);
  report.sample=sample;
  await waitForBudget(265);
  report.signedOut={routes:["/","/sample",...samplePaths],charts:sample.charts,consoleErrors:0};
  await page.goto(origin);
  await page.getByRole("link",{name:"Guides",exact:true}).click();
  await page.locator(".guide h2").waitFor();
  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox").fill("crosswalk");
  await page.locator(".search-hits a[href='/sample/crosswalk']").waitFor();
  await page.getByRole("searchbox").fill("backup");
  await page.locator(".search-hits a[href^='/help/backup']").first().click();
  await page.locator(".guide h2").waitFor();
  await page.goto(origin);
  report.flows.push("signed-out guide search and record denial");
  await page.getByLabel("Operator passphrase").fill(password);
  await page.locator("form button").click();
  await page.waitForURL(origin + "/setup");
  await page.getByTestId("page-ready").waitFor();
  const advance = () => page.getByRole("button",{name:"Continue",exact:true}).click();
  await page.getByLabel("Company name").fill("Example workspace");
  await advance();
  assert.deepEqual(await page.locator("select[name=provider] option").allTextContents(), [
    "Local operator",
    "Okta",
    "Google Workspace",
    "Microsoft Entra ID",
  ]);
  for (const provider of ["okta","entra_id","google_workspace"]) {
    await page.locator("[name=provider]").selectOption(provider);
    for (const protocol of ["oidc","saml"]) {
      await page.locator("select[name=protocol]").selectOption(protocol, {timeout:5000});
      const preview = await page.locator("[data-identity-settings]").innerText();
      assert.ok(preview.includes(protocol === "saml" ? "SAML_CERT" : "OIDC_CLIENT_ID"));
      assert.equal(preview.includes("SCIM_SOURCE_CIDRS"), provider !== "google_workspace");
      assert.equal(preview.includes("SCIM_TOKEN_HASH"), provider !== "google_workspace");
      assert.ok((await page.locator("select[name=protocol]").locator("../..").innerText()).includes("-Provider " + provider + " -Protocol " + protocol));
    }
  }
  report.flows.push("idp choice preview");
  await page.locator("[name=provider]").selectOption("local");
  await advance();
  await advance();
  await page.getByText("Check evidence storage").click();
  await page.getByText("Evidence bucket reachable.").waitFor();
  await advance();
  await page.getByRole("button", { name: "Run starter checks", exact: true }).click();
  await page.getByText("Evidence objects are sealed with the current data key").waitFor({ timeout: 15000 });
  assert.equal(await page.locator("[data-hosting-prompt]").count(), 0);
  await page.screenshot({ path: media + "/setup-before-submit.png", fullPage: true });
  const stepNames=await page.locator("form h2").filter({hasText:/^[1-8]\./}).allTextContents();
  assert.deepEqual(stepNames,readFileSync("docs/guides/getting-started.md","utf8").split(/\r?\n/).filter(l=>l.startsWith("## ")).map(l=>l.slice(3)));
  assert.equal(stepNames.length,8);
  await advance();
  await page.locator("input[name=starter]").check();
  await advance();
  await advance();
  await page.getByRole("button",{name:"Check and finish"}).click();
  await page.getByRole("link",{name:"Go to Overview"}).click();
  await page.waitForURL(origin + "/");
  const starter = await (await api.get(origin + "/api/data/controls")).json();
  assert.ok(starter.length >= 18, "starter controls");
  assert.ok((await (await api.get(origin + "/api/data/policies")).json()).length >= 10, "starter policies");
  const covered = await (await api.get(origin + "/api/coverage")).json();
  assert.equal(covered.rows.length, 20);
  report.onboarding = {provider:"local", previews:6, controls:starter.length,
    policies:(await (await api.get(origin + "/api/data/policies")).json()).length, requirements:covered.rows.length};
  assert(report.onboarding.controls && report.onboarding.policies && report.collectors.idp.ran);
  report.onboarding.steps = stepNames.map(name=>({name,done:true}));
  report.onboarding.firstScore = covered.totals;
  report.onboarding.finishedAt = new Date().toISOString();
  report.onboarding.firstIdpResults = report.collectors.idp.ran;
  report.flows.push("onboarding with starter content");
  compose(
    "exec",
    "-T",
    "api",
    "node",
    "--input-type=module",
    "-e",
    `
    import {initialize,repository} from './selfhost/db.mjs'
    import {randomUUID,randomBytes} from 'node:crypto'
    import assert from 'node:assert/strict'
    const db=repository(await initialize())
    const email="staff"+"@"+"example.test",id=randomUUID(),group=randomUUID()
    await db.put("Users",{userName:email,active:true},id)
    const sid=randomBytes(32).toString("hex")
    await db.remember("session",sid,{email},1800)
    async function status(path,method="GET"){
      const response=await fetch("http://127.0.0.1:3000/api/"+path,{method,headers:{cookie:"sid="+sid,origin:process.env.PUBLIC_ORIGIN,"content-type":"application/json"},body:method==="POST"?"{}":undefined})
      await response.arrayBuffer()
      return response.status
    }
    const {sections,derived} = await import("./selfhost/model.mjs")
    async function checkStaff(role) {
      for(const kind of Object.keys(sections)) {
        assert.equal(await status("data/"+kind),200)
        const editable = role === "editor" && !["audits","auditor","trust","trust-requests","integrations"].includes(kind)
        assert.equal(await status("data/"+kind,"POST"),editable ? 400 : 403)
      }
      for (const kind of [...derived,"audit-samples","invites"]) {
        assert.equal(await status("data/"+kind),["events","invites"].includes(kind) ? 403 : 200)
        assert.equal(await status("data/"+kind,"POST"),404)
      }
      for (const endpoint of ["setup","export","storage/check","cloud/check","identity/check","access/campaign","invite","audits/fixture/sample"])
        assert.equal(await status(endpoint,"POST"),403)
    }
    assert.equal(await status("search","POST"),403)
    assert.equal(await status("data/controls"),403)
    assert.equal(await status("data/auditor"),403)
    await db.put("Groups",{displayName:"Readers",members:[{value:id}],active:true},group)
    assert.equal(await status("data/controls"),200)
    await checkStaff("viewer")
    assert.equal(await status("data/controls","POST"),403)
    const result = await fetch("http://127.0.0.1:3000/api/search", {
      method:"POST", headers:{cookie:"sid="+sid,origin:process.env.PUBLIC_ORIGIN,"content-type":"application/json"},
      body:JSON.stringify({query:"backup"})
    })
    assert.equal(result.status,200)
    assert.ok((await result.json()).some(hit => hit.title === "Backup and recovery policy"))
    await db.put("Groups",{displayName:"Editors",members:[{value:id}],active:true},group)
    await checkStaff("editor")
    assert.equal(await status("exceptions"),403)
    assert.equal(await status("data/exceptions","POST"),403)
    assert.equal(await status("data/controls","POST"),400)
    assert.equal(await status("data/trust","POST"),403)
    assert.equal(await status("export","POST"),403)
    assert.equal(await status("data/invites"),403)
    const {checks}=await import("./selfhost/collectors.mjs")
    const departure=checks.find(c=>c.id==="directory-deactivated")
    const directory={list:k=>db.list(k)}
    await db.put("people",{title:"Directory fixture",Email:email,Status:"Left"},id)
    assert.equal((await departure.run(directory)).result,"Failed")
    await db.put("Users",{userName:email,active:false},id)
    assert.equal((await departure.run(directory)).result,"Passed")
    assert.equal(await status("data/controls"),401)
    await db.transaction(store=>store.purgeSessions(email))
    assert.equal(await db.recall("session",sid),undefined)
    process.exit(0)
  `,
  );
  report.flows.push("left person with active account");
  const kinds = [...Object.keys(sections), ...derived, "audit-samples", "invites"];
  report.roleSources = {editor:"fixture",viewer:"fixture",admin:"operator",auditor:"invite",guest:"invite"};
  report.apiRoleChecks = {viewer:kinds.length, editor:kinds.length};
  async function verifyDataAccess(role, request) {
    assert.equal((await (await request.get(origin + "/api/config")).json()).role, role);
    for (const kind of kinds) {
      const path = "/api/data/" + kind;
      const allowed = role === "admin" || kind === "trust" || (role === "auditor" && kind === "auditor");
      assert.equal((await request.get(origin + path)).status(), allowed ? 200 : 403, role + " read " + kind);
      // Empty writes reach validation only for an authorized writer. No fixture gets changed.
      const expected = !Object.hasOwn(sections,kind) ? 404 : role === "admin" ? 400 : 403;
      assert.equal((await post(path, {}, request)).status(), expected, role + " write " + kind);
    }
    report.apiRoleChecks[role] = kinds.length;
  }
  // Run the matrix after navigation so it cannot exhaust the browser request budget.
  report.flows.push("directory roles and revocation");

  async function verifyChart(chart) {
    await chart.waitFor({state:"visible"});
    const box=await chart.boundingBox();
    assert(box && box.width>0 && box.height>0);
    const values=await chart.locator("xpath=../table//td").allTextContents();
    assert(values.length>0);
    assert.deepEqual(await chart.locator("text").evaluateAll(nodes=>nodes.map(n=>n.textContent.split(" ").pop())),values);
    const bars=await chart.locator("g rect:last-child").evaluateAll(nodes=>nodes.map(n=>n.width.baseVal.value));
    const total=values.reduce((sum,n)=>sum+Number(n),0);
    assert.equal(bars.length,values.length);
    assert(bars.every((width,i)=>Math.abs(width-250*Number(values[i])/(total||1))<0.01));
    return chart.getAttribute("data-chart");
  }
  // Exercise the live status charts above their five-record display threshold.
  for (let i=1;i<=5;i++) {
    for (const kind of ["access","evidence-vault"]) {
      const response = await post("/api/data/"+kind,{title:"Chart fixture "+i,
        ...(kind==="access" ? {Decision:"Pending",System:"Chart system "+i} : {Description:"Inventory only"})});
      assert.equal(response.status(),200,kind+" chart fixture");
    }
  }
  const createLabels = {controls:"New control","evidence-vault":"New evidence","evidence-mapping":"New mapping",
    "control-crosswalk":"Link a control",policies:"New policy",vendors:"New vendor",risks:"New risk",
    actions:"New action",audits:"New audit",auditor:"New request",access:"New review",assets:"New asset",
    people:"New person",trust:"New statement","trust-requests":"Log a request",integrations:"New integration"};
  const failures = [];
  for (const route of routes) {
    try {
    // Each route can involve several reloads, form submissions, charts and
    // authorization checks. Reserve a full route before opening its page.
    await waitForBudget(route==="help" ? guides.length+45 : 75);
    console.log("checking route",route);
    const navigation = await page.goto(origin + "/" + route);
    assert.equal(navigation.status(), 200);
    await page.getByTestId("page-ready").waitFor();
    assert.equal(await page.locator("h1").count(), 1, route);
    await page.locator("main h2:visible").first().waitFor({ timeout: 8000 });
    await checkCopy(page.locator(["public","invite","hosting"].includes(route) ? "body" : "[data-hosting-prompt]"));
    assert.ok((await page.locator("[data-hosting-prompt]").count()) <= 1, route + " prompts");
    for (const href of await page
      .locator("#root a")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href")))) {
      assert.ok(
        href === "/" || (href.startsWith("?") && routes.includes(route) && new URL(href,page.url()).pathname==="/"+route) || samplePaths.includes(href.split(/[?#]/)[0]) ||
          (href.startsWith("/") && routes.includes(href.slice(1).split(/[?#]/)[0])) ||
          (href.startsWith("#") && await page.evaluate(id=>!!document.getElementById(id),href.slice(1))) ||
          guides.some(g => href.split("#")[0] === "/help/" + g.slug) ||
          href.startsWith("/api/file/") ||
          href === "/api/executive-summary" ||
          href.startsWith("/api/pack/") ||
          href.startsWith("/api/auditor/"),
        route+" link "+href.split(/[?#]/)[0],
      );
    }
    if (route === "hosting") {
      for (const id of ["backups","keys","sso","upgrade","health","support","export"])
        assert.equal(await page.locator("#" + id).count(), 1);
    }
    if (route === "system") {
      const prompt = page.locator("[data-hosting-prompt]");
      assert.equal(await prompt.getAttribute("data-state"),"unconfigured");
      assert.equal(await prompt.locator("a").getAttribute("href"), "/hosting#" + await prompt.getAttribute("data-friction"));
      await page.getByText("Run checks now").click();
      await page.getByText("Data keys are rotated within a year").waitFor({ timeout: 15000 });
    }
    if (route === "setup" || route === "hosting")
      assert.equal(await page.locator("[data-hosting-prompt]").count(), 1);
    if (["overview","control-crosswalk","public","controls","access","policies","evidence-vault"].includes(route)) {
      report.charts.pages++;
      await page.locator("[data-chart]").first().waitFor();
      assert.equal(await page.locator("[data-chart]").count(), ["overview","control-crosswalk"].includes(route) ? 2 : 1);
      report.charts.detected += await page.locator("[data-chart]").count();
      for (const chart of await page.locator("[data-chart]").all()) {
        report.charts.surfaces.push({route,title:await verifyChart(chart)});
        report.charts.rendered++;
      }
    } else {
      assert.equal(await page.locator("[data-chart]").count(),0,"Unverified chart on "+route);
    }
    if (route === "control-crosswalk") {
      await page.getByRole("group",{name:"Requirement progress"}).waitFor();
      const view = page.getByLabel("Crosswalk view");
      assert.equal(await view.locator("option").count(),7);
      report.charts.crosswalkViews=[];
      for (let index=1;index<=6;index++) {
        await view.selectOption({ index });
        await page.getByText(/is an illustrative link/).waitFor();
        const panel = page.locator("[data-crosswalk]");
        const selected=await view.locator("option:checked").innerText();
        const refs=frameworkExamples.filter(row=>row.library===selected).map(row=>row.ref);
        assert(refs.length>=3);
        assert.deepEqual(await panel.locator("#coverage-table tbody tr td:first-of-type").allTextContents(),refs);
        const title=await verifyChart(panel.locator("[data-chart]"));
        assert.equal(title,(await view.locator("option:checked").innerText())+" supporting evidence");
        report.charts.crosswalkViews.push(title);
      }
      await view.selectOption({ index: 0 });
      report.flows.push("crosswalk views");
    }
    if (Object.hasOwn(sections, route)) {
      const row = page.locator("tbody").filter({has:page.locator("article h3").filter({hasText:"Synthetic "+route})});
      const expand = async () => {
        const toggle=row.getByRole("button",{name:/^(Show|Hide) details$/});
        if(await toggle.getAttribute("aria-expanded")==="false") await toggle.click();
      };
      const create=page.getByRole("button",{name:createLabels[route],exact:true});
      await (await page.locator("[data-create]").count() ? page.locator("[data-create]") : create.first()).click();
      const dialog=page.getByRole("dialog");
      await dialog.locator('input[name="title"]').fill("Synthetic " + route);
      if(route==="trust-requests") await dialog.locator('[name="Email"]').fill(testAddress("pending"));
      if(route==="trust") await dialog.locator('[name="Statement"]').fill("We review access.");
      if(route==="policies") await dialog.locator('[name="Policy text"]').fill("Original policy");
      if (["control-crosswalk", "evidence-mapping", "audits"].includes(route)) {
        await page.locator("select[name=Control]").selectOption({ label: "Synthetic controls" });
      }
      if (["audits", "auditor"].includes(route))
        await page.locator("input[name='Auditor email']").fill(testAddress("audit"));
      if (route === "auditor") await dialog.locator('[name="Evidence request"]').fill("Review the synthetic evidence");
      if (route === "auditor")
        await page.locator("select[name=Audit]").selectOption({ label: "Synthetic audits" });
      if (route === "evidence-mapping")
        await page
          .locator("select[name=Evidence]")
          .selectOption({ label: "Synthetic evidence-vault" });
      if (route === "evidence-vault")
        await dialog.locator("input[type=file]").setInputFiles({
          name: "sample.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("synthetic evidence"),
        });
      if (route === "assets") {
        await page.locator("input[name=Owner]").fill("Operations");
        await page.locator("input[name=Location]").fill("Test lab");
      }
      if (route === "vendors") {
        await page.locator('[name="Decision"]').selectOption("Approved");
      }
      if (route === "trust") {
        await page.getByLabel("Audience").selectOption("Public");
        const controls=await (await api.get(origin+"/api/data/controls")).json();
        const tests=latestTests(await (await api.get(origin+"/api/data/control-tests")).json());
        const passing=controls.find(c=>tests.has(c.id) && testHealth(c,tests.get(c.id)).passed);
        assert(passing,"Expected a current passing business control");
        await dialog.locator("select[name=Control]").selectOption(passing.id);
      }
      if (route === "people") await page.getByLabel("Email", { exact: true }).fill(testAddress("person"));
      await dialog.getByText("Save record").click();
      await dialog.waitFor({state:"hidden",timeout:8000});
      await page.getByText("Synthetic " + route,{exact:true}).filter({visible:true}).first().waitFor({timeout:8000});
      if (["controls","evidence-vault","policies","audits"].includes(route)) await expand();
      if (route==="trust") {
        await page.reload();
        const publication = page.getByRole("group",{name:"Review public content"});
        await publication.getByRole("checkbox",{name:/Synthetic trust/}).check();
        await publication.getByRole("checkbox",{name:/Show service status/}).check();
        await Promise.all([
          page.waitForEvent("load"),
          publication.getByRole("button",{name:/Approve and (publish|update page)/}).click(),
        ]);
        await page.getByTestId("page-ready").waitFor();
        await page.waitForFunction(()=>document.fonts.status==="loaded");
        await page.getByText("Open public page").waitFor();
      }
      if (route === "controls") {
        const panel = row;
        await panel.getByText("Control details").waitFor();
        await panel.getByText("Recent tests").waitFor();
        report.flows.push("control drawer history");
      }
      if (route === "control-crosswalk") {
        const link = (await (await api.get(origin+"/api/data/control-crosswalk")).json()).find(r=>r.title==="Synthetic control-crosswalk");
        const result = await post("/api/data/exceptions",{Control:link.Control,Reason:"Temporary review",State:"Approved",compensating_controls:"Daily review",Expires:new Date(Date.now()+86400000).toISOString().slice(0,10)});
        assert.equal(result.status(),200);
        const current = await (await api.get(origin+"/api/coverage")).json();
        assert(current.rows.some(r=>r.status==="Partial" && r.controls.some(c=>c.id===link.Control && c.reason==="Approved exception")));
        report.flows.push("exception partial coverage");
      }
      if (route === "evidence-mapping") {
        const [mapping] = await (await api.get(origin+"/api/data/evidence-mapping")).json();
        const file = (await (await api.get(origin+"/api/data/evidence-vault")).json()).find(f=>f.title==="Synthetic evidence-vault");
        const controls = await (await api.get(origin+"/api/data/controls")).json();
        assert.equal(mapping.Evidence,file.id);
        assert.equal(mapping.Control,controls.find(c=>c.title==="Synthetic controls").id);
        assert.equal(await (await api.get(origin+"/api/file/"+file.id)).text(),"synthetic evidence");
        report.flows.push("evidence mapping to control");
      }
      if (route === "audits") {
        await page.getByText("Audit readiness").first().waitFor();
        report.flows.push("audit readiness panel");
      }
      if (route === "evidence-vault") {
        const file = await row.locator('a[href^="/api/file/"]').first().getAttribute("href");
        assert.equal(await (await api.get(origin + file)).text(), "synthetic evidence");
        const saved = (await (await api.get(origin+"/api/data/evidence-vault")).json()).find(f=>f.title==="Synthetic evidence-vault");
        assert.equal((await post("/api/data/evidence-vault",{...saved,file:Buffer.from("synthetic evidence").toString("base64")})).status(),200);
        const versions = (await (await api.get(origin+"/api/data/evidence-versions")).json()).filter(v=>v.Evidence===saved.id);
        assert.deepEqual(versions.map(v=>v.Version),[1,2]);
        assert.notEqual(versions[0].Object,versions[1].Object);
        report.flows.push("evidence re-upload version");
      }
      if (route === "vendors") {
        const [vendor] = await (await api.get(origin + "/api/data/vendors")).json();
        assert.equal((await post("/api/data/vendors", {...vendor, "Questionnaire status": "Reviewed"})).status(), 400);
        const publicNames = async()=> (await (await api.get(origin+"/api/public/status")).json()).subprocessors;
        assert.deepEqual(await publicNames(),[]);
        assert.equal((await post("/api/data/vendors",{...vendor,"Public subprocessor":"Yes"})).status(),200);
        assert.deepEqual(await publicNames(),[]);
        const publication = await (await api.get(origin+"/api/trust/publication")).json();
        const vendorItem = publication.items.find(i=>i.id===vendor.id && i.type==="Subprocessor");
        assert(vendorItem);
        assert.equal((await post("/api/trust/publication",{revision:publication.revision,published:true,status:true,keys:[vendorItem.key]})).status(),200);
        assert.deepEqual(await publicNames(),[vendor.title]);
        assert.equal((await post("/api/data/vendors",{...vendor,"Public subprocessor":"No"})).status(),200);
        assert.deepEqual(await publicNames(),[]);
        await page.reload();
        report.flows.push("subprocessor title opt-in and withdrawal");
        await expand();
        await page.getByText("Start questionnaire", {exact:true}).click();
        await page.getByText("Round 1", {exact:true}).waitFor();
        const download = page.waitForEvent("download");
        await page.getByText("Download questionnaire").click();
        const lines = readFileSync(await (await download).path(), "utf8").trimEnd().split(/\r?\n/);
        assert.equal(lines.length,11);
        const csv = lines.map((line,i) => i ? line.replace(/,(?:"")?$/, ",Response " + i) : line).join("\n");
        await page.getByLabel("Import answers").setInputFiles({name:"answers.csv",mimeType:"text/csv",buffer:Buffer.from(csv)});
        await page.getByText(/10 of 10 answers imported/).waitFor();
        const evidenceId = (await page.getByRole("combobox",{name:"Evidence for question 1",exact:true}).selectOption({label:"Synthetic evidence-vault"}))[0];
        await page.getByLabel("Item status").first().selectOption("Follow up");
        assert(await page.getByText("Save answers and review").isDisabled());
        await page.getByLabel("Reviewer comment").first().fill("Verified against the supplied file");
        for (const input of await page.getByLabel("Item status").all()) await input.selectOption("Accepted");
        await page.getByText("Save answers and review").click();
        await row.getByText(/Reviewed/).first().waitFor();
        await page.getByText("Start another round").click();
        await page.getByText("Round 2", {exact:true}).waitFor();
        const [next] = await (await api.get(origin + "/api/data/vendors")).json();
        assert.equal(next.rounds[0].items[9].answer, "Response 10");
        const item = next.rounds[0].items[0];
        assert.equal(item.evidence,evidenceId);
        assert.equal(item.comment,"Verified against the supplied file");
        assert.equal(item.reviewer,"Operator");
        assert.equal(item.status,"Accepted");
        assert.ok(Number.isFinite(Date.parse(item.at)));
        assert.equal(next.rounds[1].items[0].evidence,"");
        report.flows.push("vendor evidence and reviewer attribution");
        assert.equal(next.rounds[1].items[9].answer, "");
        report.flows.push("vendor questionnaire and incomplete review rejection");
      }
      if (route === "policies") {
        const card = row;
        for (const state of ["In review", "Approved"]) {
          await card.getByRole("button",{name:"Edit", exact:true}).click();
          await page.locator('[name="Policy text"]').fill("Revised policy");
          await page.locator('[name="Review state"]').selectOption(state);
          await page.getByText("Save record").click();
          await expand();
          await card.getByText("Review state " + state, {exact:true}).waitFor({timeout:8000});
        }
        const id = await card.locator("article").getAttribute("id");
        const approved = (await (await api.get(origin + "/api/data/policies")).json()).find(row=>row.id===id);
        assert.equal((await post("/api/acknowledge",{id,version:approved.version-1})).status(),409);
        await Promise.all([
          card.getByText("Acknowledge this version").click(),
          ...Array.from({length:3},async()=>assert.equal((await post("/api/acknowledge",{id,version:approved.version})).status(),200))
        ]);
        await card.getByText(/1 acknowledgement for this version/).waitFor({timeout:5000});
        await page.reload();
        await expand();
        await card.getByText(/1 acknowledgement for this version/).waitFor({timeout:5000});
        const events = await (await api.get(origin + "/api/data/events")).json();
        assert.equal(events.filter(e=>e.record===id && e.action==="acknowledge").length,1);
        await card.screenshot({path:media+"/approved-policy.png"});
        report.flows.push("current policy acknowledgement");
        await card.getByText("Acknowledgement status",{exact:true}).click();
        await card.getByText(/^Departed \(/).waitFor();
        await card.getByText("Version history and approvals",{exact:true}).click();
        await page.getByText(/approved by Operator/).waitFor({timeout:5000});
        assert.equal(await page.locator("ins").first().textContent(), "Revised policy");
        report.flows.push("policy revisions and approval trail");
      }
      if (route === "risks") {
        const inherent=page.locator("[data-risk-matrix=inherent] table");
        assert.equal(await inherent.locator("tbody tr").count(),5);
        await inherent.locator("td button").click();
        await page.getByRole("dialog").getByText("Synthetic risks").waitFor({ timeout: 5000 });
        await page.keyboard.press("Escape");
        report.charts.pages++;
        report.charts.rendered++;
        report.charts.detected += await inherent.count();
        report.charts.surfaces.push({route,title:"Inherent risk"});
        report.flows.push("risk heatmap");
        const card = row;
        await card.getByRole("button",{name:"Edit",exact:true}).click();
        await page.locator('[name="Treatment"]').fill("Require a second reviewer");
        await page.locator('[name="Response"]').selectOption("Mitigate");
        for (const field of ["Likelihood","Impact","Residual likelihood","Residual impact"])
          await page.locator('[name="'+field+'"]').selectOption(field.startsWith("Residual") ? "Low" : "High");
        await page.getByText("Save record").click();
        await expand();
        await card.getByRole("link",{name:"Require a second reviewer"}).waitFor({timeout:8000});
        await card.getByText(/Illustrative score 16, residual 4/).waitFor({timeout:5000});
        await card.screenshot({path:media+"/risk-treatment.png"});
        const [risk] = await (await api.get(origin+"/api/data/risks")).json();
        assert.equal((await post("/api/data/risks",{...risk,Treatment:""})).status(),400);
        const actions = await (await api.get(origin+"/api/data/actions")).json();
        assert(actions.some(a=>a.risk===risk.id && a.title===risk.Treatment));
        assert.equal((await post("/api/data/risks",{...risk,"Residual impact":""})).status(),400);
        const action=actions.find(a=>a.risk===risk.id && a.title===risk.Treatment);
        assert.equal(await card.getByRole("link",{name:risk.Treatment}).getAttribute("href"),"/actions#"+action.id);
        await page.getByRole("button",{name:"Residual risk",exact:true}).click();
        const matrix=page.locator("[data-risk-matrix=residual]");
        assert.equal(await matrix.locator("table tbody tr").count(),5);
        await matrix.locator("td button").click();
        await page.getByRole("dialog").getByText("Synthetic risks").waitFor({timeout:5000});
        await page.keyboard.press("Escape");
        report.charts.detected += await matrix.locator("table").count();
        report.charts.surfaces.push({route,title:"Residual risk"});
        report.charts.rendered++;
        assert.equal((await post("/api/data/actions",{...action,Status:"Closed"})).status(),200);
        assert.equal((await post("/api/data/risks",{...risk,"Review date":"2027-03-01"})).status(),200);
        const linked = (await (await api.get(origin+"/api/data/actions")).json()).filter(a=>a.risk===risk.id);
        assert.deepEqual(linked.map(a=>a.Status),["Closed"]);
        const acceptance = {...risk,Response:"Accept",Owner:"Security",Treatment:"Temporary exception","Review date":"2099-01-01",acceptedBy:"untrusted"};
        assert.equal((await post("/api/data/risks",acceptance)).status(),200);
        const [pending] = await (await api.get(origin+"/api/data/risks")).json();
        assert.equal(pending.acceptance,"Pending");
        assert(!pending.acceptedBy);
        await page.reload();
        await expand();
        await card.getByRole("button",{name:"Approve risk acceptance"}).click();
        await card.getByText("Acceptance status: Approved").waitFor({timeout:5000});
        assert.equal((await post("/api/data/risks",{...acceptance,"Review date":"2001-01-01"})).status(),200);
        assert.equal((await post("/api/risks/"+risk.id+"/accept",{revision:pending.revision})).status(),409);
        await page.reload();
        await expand();
        await card.getByText("Acceptance status: Expired").waitFor({timeout:5000});
        assert.equal((await post("/api/data/risks",risk)).status(),200);
        report.flows.push("risk acceptance approval and expiry");
        report.flows.push("risk treatment and residual score");
      }
      if (route === "assets") {
        const assets = await (await api.get(origin+"/api/data/assets")).json();
        assert.ok(assets.some(r => r.title === "Synthetic assets" && r.Owner === "Operations" && r.Location === "Test lab"));
        report.flows.push("asset owner and location");
      }
      if (route === "access") {
        for (const [Email,Status] of [[testAddress("active"),"Active"],[testAddress("left"),"Left"]]) {
          const saved = await post("/api/data/people",{title:"Campaign "+Status,Email,Status});
          assert.equal(saved.status(),200);
        }
        await page.getByText("Start a review campaign",{exact:true}).click();
        await page.getByLabel("System to review").fill("Synthetic system");
        await page.getByText("Start review").click();
        await page.getByText("1 review entries created").waitFor({ timeout: 5000 });
        const repeated = await post("/api/access/campaign",{System:"Synthetic system"});
        assert.equal((await repeated.json()).created,0);
        const entries = await (await api.get(origin+"/api/data/access")).json();
        const campaign = entries.filter(r => r.System === "Synthetic system");
        assert.equal(campaign.length,1);
        assert.equal(campaign[0].Decision,"Pending");
        assert.equal(campaign[0].Account,testAddress("active"));
        for (let i=0;i<2;i++)
          assert.equal((await post("/api/data/access",{...campaign[0],Decision:"Rejected"})).status(),200);
        const actions = await (await api.get(origin+"/api/data/actions")).json();
        assert.equal(actions.filter(a=>a.title.includes(testAddress("active"))).length,1);
        report.flows.push("access review campaign");
      }
      if (route === "audits") {
        const [saved] = await (await api.get(origin+"/api/data/audits")).json();
        const preview = await (await api.get(origin+"/api/audits/"+saved.id+"/population")).json();
        assert.equal(preview.ready,true,JSON.stringify({audit:saved.id,reasons:preview.reasons,excluded:preview.excluded}));
        assert.deepEqual(preview,saved.preview);
        await page.getByText("Draw a reproducible sample").click();
        await page.getByText("Sample added to the Auditor Portal.").waitFor({ timeout: 5000 });
        await page.getByText(/Recorded sample of 1 from 1 evidence item/).waitFor();
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          page.getByText("Download audit pack").click(),
        ]);
        assert.equal(download.suggestedFilename(), "audit-pack.zip");
        const zip = readFileSync(await download.path());
        const entries = readZip(zip);
        const sums = Object.keys(entries).filter(name=>name!=="SHA256SUMS.txt").sort()
          .map(name=>createHash("sha256").update(entries[name]).digest("hex")+"  "+name+"\n").join("");
        assert.equal(entries["SHA256SUMS.txt"].toString(),sums);
        const exported = JSON.parse(entries["manifest.json"].toString());
        assert.equal(exported.audit.id,saved.id);
        assert.deepEqual(exported.samples[0].selected,preview.population.map(item=>item.id));
        const archive = await api.get(origin+"/api/pack/"+saved.id);
        assert.match(archive.headers()["content-disposition"],/audit\.json/);
        const pack = await archive.json();
        const {manifest, ...contents} = pack;
        const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
        assert.equal(manifest.contentSha256, sha256(JSON.stringify(contents)));
        assert.deepEqual(manifest.files.map(f => f.id).sort(), Object.keys(pack.files).sort());
        for (const entry of manifest.files) {
          const file = pack.files[entry.id];
          const bytes = Buffer.from(file.base64, "base64");
          assert.equal(entry.bytes, bytes.length);
          assert.equal(entry.sha256, sha256(bytes));
          assert.equal(file.sha256, entry.sha256);
          assert(pack.requests.some(r => r.objectId === entry.id && r.Audit === pack.audit.id));
        }
        const [draw] = pack.samples;
        assert.deepEqual(draw.populationIds.sort(),preview.population.map(f=>f.id).sort());
        assert.equal(populationDigest(draw.populationIds),draw.populationSha256);
        assert.deepEqual(drawSample(draw.seed,draw.populationIds,draw.size),draw.selected);
        report.auditChecks = {populationReady:true,packVerified:true,redrawMatches:true};
        report.flows.push("downloaded audit pack and verified SHA-256 manifest");
        assert.equal(
          Buffer.from(Object.values(pack.files)[0].base64, "base64").toString(),
          "synthetic evidence",
        );
        assert.equal(pack.manifest.files.length, Object.keys(pack.files).length);
        report.flows.push("audit sampling and pack export");
        assert.match(pack.samples[0].seed, /^[a-f0-9]{32}$/);
        const [csv] = await Promise.all([
          page.waitForEvent("download"),
          page.getByText("Download audit CSV").click(),
        ]);
        const stream = await csv.createReadStream();
        let body = "";
        for await (const chunk of stream) body += chunk.toString();
        assert.ok(body.includes("Title,Auditor email,Scope,Control,Frequency,Due date"));
        report.reports.push("audit pack", "audit CSV");
      }
      if (route === "auditor") {
        assert.ok((await page.pdf()).length > 1000);
        report.reports.push("printable Auditor Portal");
      }
    }
    if (route === "public") {
      await page.getByText("Synthetic trust", { exact: true }).waitFor({ timeout: 5000 });
      await page.getByText("Service status").waitFor();
      await page.getByText(/Monitoring: Passing/).waitFor({timeout:5000});
      const published = (await (await api.get(origin+"/api/public")).json()).find(r=>r.title==="Synthetic trust");
      assert.deepEqual(Object.keys(published).sort(),["Statement","monitoring","title"]);
      assert.deepEqual(Object.keys(published.monitoring).sort(),["checked","state"]);
      await page.getByText("Published control status", {exact:true}).first().waitFor({timeout:5000});
      await page.locator("[data-public-areas] tbody tr").first().waitFor();
      await page.locator("svg[data-chart] rect").first().waitFor({state:"attached"});
      report.flows.push("public area status");
      assert(!(await page.locator("body").innerText()).includes("Synthetic controls"));
      report.flows.push("public monitoring projection");
    }
    assert.equal(await page.locator("h1[data-page-header]").count(), 1);
    if (["controls","access","policies","evidence-vault"].includes(route)) {
      await page.reload();
      await page.getByTestId("page-ready").waitFor();
      const chart=page.locator("svg[data-chart]");
      const counts=await chart.locator("xpath=../table//td").allTextContents();
      const records=await (await api.get(origin+"/api/data/"+route)).json();
      assert(records.length>0);
      const field={controls:"Test result",access:"Decision",policies:"Review state","evidence-vault":"freshness"}[route];
      const expected=new Map();
      const latest=route==="controls" ? latestTests(await (await api.get(origin+"/api/data/control-tests")).json()) : null;
      for(const record of records) {
        const test=latest && testHealth(record,latest.get(record.id));
        const label=test ? (!test.result || ["Not run","Skipped"].includes(test.result) || !Number.isFinite(test.time) || test.time>Date.now()
          ? "Not tested" : test.result==="Passed" && !test.passed ? test.reason : test.result)
          : record[field] || ({access:"Pending",policies:"Draft","evidence-vault":"Missing"})[route];
        expected.set(label,(expected.get(label)||0)+1);
      }
      const labels=await chart.locator("xpath=../table//th").allTextContents();
      assert.deepEqual(labels.map((label,i)=>label.replace(/, \d+ percent of \d+$/,"")+" "+counts[i]).sort(),
        [...expected].map(([label,n])=>label+" "+n).sort());
      assert.equal(counts.reduce((sum,n)=>sum+Number(n),0),records.length);
      assert.deepEqual(await chart.locator("text").evaluateAll(nodes=>nodes.map(n=>n.textContent.split(" ").pop())),counts);
    }
    const screenshot = media + "/" + route + ".png";
    await page.screenshot({ path: screenshot, fullPage: true });
    await countPrompts(route);
    const links = await page.locator("#root a").count();
    if (route === "help") {
      await page.keyboard.press("Control+k");
      const search = page.getByRole("searchbox");
      const searchResponse=page.waitForResponse(r=>r.url()===origin+"/api/search" && r.request().method()==="POST");
      await search.fill("audit pack");
      assert.equal((await searchResponse).status(),200,"audit pack search");
      await page.locator(".search-hits a[href^='/audits#']").first().waitFor();
      await page.locator(".search-hits a[href^='/help/first-audit-sample']").first().waitFor();
      await search.fill("Synthetic controls");
      await page.locator(".search-hits a[href^='/controls#']").first().waitFor();
      await search.fill("vendors");
      await page.locator(".search-hits a[href^='/vendors#']").first().waitFor();
      await search.fill("Map evidence once");
      await page.locator(".search-hits a[href^='/help#']").first().click();
      await page.locator(".guide h3:target").waitFor();
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await search.fill("backup");
      await page.locator(".search-hits a[href^='/policies#']").first().waitFor();
      await page.locator(".search-hits a[href^='/help/backup']").first().waitFor();
      await page.keyboard.press("Escape");
      assert.ok(await page.getByRole("button", { name: "Search", exact: true }).evaluate(el => document.activeElement === el));
      await waitForBudget(guides.length+15);
      for (const { slug } of guides) {
        console.log("checking guide", slug);
        const guide = await page.goto(origin + "/help/" + slug);
        assert.equal(guide.status(), 200);
        await page.locator(".guide h2").waitFor();
        assert.equal(await page.locator("h1[data-page-header]").count(), 1);
        assert.equal(await page.locator("[data-hosting-prompt]").count(), ["backup","upgrade","hardening","runbook"].includes(slug) ? 1 : 0, slug);
        await countPrompts("help/"+slug);
        const capture = media + "/guide-" + slug + ".png";
        await page.screenshot({ path: capture, fullPage: true });
        report.routes.push({ path: "/help/" + slug, role: "admin", status: guide.status(),
          consoleErrors: 0, pageErrors: 0, failedRequests: 0, links: await page.locator("#root a").count(), screenshot: capture });
        for (const link of await page.locator(".guide a").all())
          assert.ok(await link.evaluate(a => a.origin === location.origin &&
            (a.pathname !== location.pathname || !a.hash || document.getElementById(a.hash.slice(1)))));
      }
      report.flows.push("record and guide search", guides.length + " guide pages");
    }
    assert.deepEqual(errors, []);
    report.routes.push({path:"/"+route, role:"admin", status:navigation.status(), consoleErrors:0, pageErrors:0, failedRequests:0, links, screenshot});
    console.log("checked", route);
    } catch (error) {
      failures.push(error);
      const frame=error.stack?.match(/selfhost-e2e\.mjs:(\d+)/)?.[1];
      console.error("Review issue", route, frame, error.name, error.code==="ERR_ASSERTION" ? error.message.split("\n")[0].slice(0,100) : "");
    }
  }
  if (failures.length) throw new AggregateError(failures,"Browser route checks failed");

  await waitForBudget(6 * kinds.length + 55);
  await verifyDataAccess("admin",api);
  // Outside auditor: invite link, scoped reads, evidence download, comment, revocation.
  const {id:audit, Control} = (await (await api.get(origin + "/api/data/audits")).json()).find(a => a.title === "Synthetic audits");
  assert.equal((await post("/api/invite", {audit, role:"admin"})).status(),400);
  const second = await post("/api/data/audits", {title:"Other engagement",Control,
    "Period start":"2000-01-01","Period end":"2000-01-31","Auditor email":testAddress("audit")});
  assert.equal(second.status(),200);
  const otherAudit = (await second.json()).id;
  const failedDraw = await post("/api/audits/"+otherAudit+"/sample",{});
  assert.equal(failedDraw.status(),409);
  assert.equal((await failedDraw.json()).code,"after-period");
  const emptyPack = await (await api.get(origin+"/api/pack/"+otherAudit)).json();
  assert.deepEqual([emptyPack.samples,emptyPack.requests,emptyPack.manifest.files],[[],[],[]]);
  const sibling = await post("/api/data/auditor", {title:"Other request", Audit:otherAudit, Status:"Open", "Evidence request":"Other evidence",
    "Auditor email":testAddress("audit")});
  assert.equal(sibling.status(),200);
  const siblingId = (await sibling.json()).id;
  const manager = await browser.newContext({storageState:await context.storageState()});
  const manage = await manager.newPage();
  await manage.goto(origin + "/audits?engagement="+audit);
  const created = manage.waitForResponse(r => r.url() === origin + "/api/invite");
  const auditRow = manage.locator("tbody").filter({has:manage.locator("article h3").filter({hasText:"Synthetic audits"})});
  await auditRow.getByRole("button",{name:"Show details"}).click();
  await auditRow.getByRole("button",{name:"Invite the auditor"}).click();
  const invite = await (await created).json();
  await manage.getByLabel("Invite link").waitFor();
  await manage.getByRole("button",{name:"Revoke access"}).waitFor();
  const outsider = await browser.newContext();
  const auditorPage = await outsider.newPage();
  await auditorPage.route("**/*", (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
  );
  await auditorPage.goto(invite.link.replace(/^https?:\/\/[^/]+/, origin));
  await auditorPage.waitForURL(origin + "/auditor");
  await auditorPage.getByText("sample 1 of").first().waitFor({ timeout: 8000 });
  for (const id of [audit,otherAudit]) {
    assert.equal((await post("/api/audits/"+id+"/sample",{},outsider.request)).status(),403);
    assert.equal((await outsider.request.get(origin+"/api/pack/"+id)).status(),403);
  }
  report.flows.push("auditor denied admin draws and packs after period conflict");
  await verifyDataAccess("auditor", outsider.request);
  report.roles.auditor = 1;
  await auditorPage.screenshot({path:media+"/auditor-invite.png"});
  const visible = await (await outsider.request.get(origin + "/api/data/auditor")).json();
  const assigned = (await (await api.get(origin+"/api/data/auditor")).json())
    .filter(r=>r.Audit===audit && r["Auditor email"]===testAddress("audit"));
  assert.ok(visible.length > 0 && visible.every(r=>r.Audit===audit && !("Auditor email" in r)));
  assert.deepEqual(visible.map(r=>r.id).sort(),assigned.map(r=>r.id).sort());
  assert.ok(visible.every((r) => !("objectId" in r)));
  assert.equal((await outsider.request.get(origin+"/api/audits/"+audit+"/population")).status(),403);
  report.auditChecks.auditorScopeAfterFailure = true;
  assert.equal((await outsider.request.get(origin + "/api/data/risks")).status(), 403);
  assert.equal((await outsider.request.get(origin + "/api/export")).status(), 404);
  assert.deepEqual(await (await post("/api/search", {query:"Other request"}, outsider.request)).json(), []);
  const hits = await (await post("/api/search", {query:"auditor"}, outsider.request)).json();
  assert.ok(hits.length && hits.every(hit => visible.some(row => hit.href === "/auditor#" + row.id)));
  assert.deepEqual(await (await post("/api/search", {query:"Synthetic controls"}, outsider.request)).json(), []);
  const sampled = visible.find((r) => r.file);
  assert.equal(
    await (await outsider.request.get(origin + "/api/auditor/" + sampled.id + "/file")).text(),
    "synthetic evidence",
  );
  assert.equal((await post("/api/auditor/" + sampled.id + "/comment", { message: "Reviewed" }, outsider.request)).status(), 200);
  assert.equal((await post("/api/auditor/" + siblingId + "/comment",{message:"Reviewed"},outsider.request)).status(),404);
  const revoked = manage.waitForResponse(r => r.url().endsWith("/" + invite.id + "/revoke"));
  await manage.getByRole("button",{name:"Revoke access"}).click();
  await manage.getByRole("dialog").getByRole("button",{name:"Revoke access",exact:true}).click();
  assert.equal((await revoked).status(),200);
  await manage.getByRole("region",{name:"Issued invitations"}).getByText("Revoked",{exact:true}).filter({visible:true}).waitFor();
  await manager.close();
  report.flows.push("audit-specific invitation and browser revocation");
  assert.equal((await outsider.request.get(origin + "/api/data/auditor")).status(), 401);
  report.flows.push("auditor invite, scope and revocation");

  // Trust Center: public request, approval, NDA reader invite.
  await waitForBudget(130);
  const visitor = await browser.newContext();
  const guestPage = await visitor.newPage();
  await guestPage.goto(origin + "/public");
  await guestPage.getByRole("button",{name:"Request Access",exact:true}).click();
  await guestPage.getByLabel("Work email").fill(testAddress("reader"));
  await guestPage.getByLabel("Company", { exact:true }).fill("Example customer");
  await guestPage.locator('textarea[name="reason"]').fill("Review statements");
  await guestPage.getByRole("dialog").getByRole("button",{name:"Request access",exact:true}).click();
  await guestPage.getByText(/Request received/).waitFor();
  // No recording on the approval page, which displays a one-time invite link.
  for (const [title, email] of [["General NDA", ""], ["Unassigned NDA", ""], ["Named reader", testAddress("reader")], ["Other reader", testAddress("other")]]) {
    const saved = await post("/api/data/trust", { title, Readers: title === "General NDA" ? "Every approved reader" : "Named reader", Audience: "NDA approved", "Approved email": email, Statement: "Restricted" });
    assert.equal(saved.status(), title==="Unassigned NDA" ? 400 : 200,title);
  }
  const approver = await browser.newContext({storageState: await context.storageState()});
  const approvalPage = await approver.newPage();
  await approvalPage.goto(origin + "/trust-requests");
  const outcome = approvalPage.waitForResponse(r => r.url().endsWith("/approve"));
  const decision = approvalPage.locator("tr").filter({hasText:testAddress("reader")}).locator("[data-trust-request]");
  for(const name of ["General NDA","Named reader"]) await decision.getByRole("checkbox",{name:new RegExp(name)}).check();
  await decision.getByRole("button",{name:"Approve for 30 days"}).click();
  assert.equal((await outcome).status(),200);
  const approved = await (await outcome).json();
  await approver.close();
  assert.equal((await post(new URL((await outcome).url()).pathname, {})).status(),409);
  const later=await post("/api/data/trust",{title:"Later statement",Readers:"Every approved reader",Audience:"NDA approved",Statement:"Restricted"});
  assert.equal(later.status(),200);
  const laterId=(await later.json()).id;
  await guestPage.goto(approved.link);
  await guestPage.waitForURL(origin + "/trust");
  assert.deepEqual((await (await visitor.request.get(origin+"/api/data/trust")).json()).map(r=>r.title),["Synthetic trust"]);
  assert.equal((await visitor.request.get(origin+"/api/trust/"+laterId+"/download")).status(),403);
  await guestPage.getByRole("button",{name:"I agree to the confidentiality terms"}).click();
  await guestPage.getByText("Named reader", {exact:true}).waitFor();
  await verifyDataAccess("guest", visitor.request);
  assert.equal(await guestPage.locator('a[href="/auditor"]').count(), 0);
  report.flows.push("five-role API matrix");
  report.roles.guest = 1;
  await guestPage.keyboard.press("Control+k");
  await guestPage.getByRole("searchbox", {name:"Search guides"}).fill("backup");
  await guestPage.locator(".search-hits a[href^='/help/backup']").first().waitFor();
  assert.equal(await guestPage.locator(".search-hits a:not([href^='/help'])").count(),0);
  await guestPage.keyboard.press("Escape");
  const statements = await (await visitor.request.get(origin + "/api/data/trust")).json();
  assert.deepEqual(statements.map(r => r.title).sort(), ["General NDA", "Named reader", "Synthetic trust"]);
  assert.ok(statements.every(r => !("Approved email" in r)));
  const statement=statements.find(r=>r.title==="Named reader");
  assert.equal(await (await visitor.request.get(origin+statement.download)).text(),"Named reader\n\nRestricted");
  assert.equal((await visitor.request.get(origin+"/api/trust/"+laterId+"/download")).status(),404);
  const trustEvents=await (await api.get(origin+"/api/data/events")).json();
  for (const action of ["acknowledge","view","download"])
    assert(trustEvents.some(e=>e.kind==="trust" && e.action===action && e.actor===testAddress("reader")));
  assert.equal((await post("/api/search", { query: "controls" }, visitor.request)).status(), 403);
  assert.deepEqual((await (await visitor.request.get(origin + "/api/public")).json()).map(r => r.title), ["Synthetic trust"]);
  assert.equal((await visitor.request.get(origin + "/api/data/controls")).status(), 403);
  assert.equal((await post("/api/invite/" + approved.id + "/revoke", {})).status(),200);
  assert.equal((await visitor.request.get(origin + "/api/data/trust")).status(),401);
  assert.equal((await visitor.request.get(origin+statement.download)).status(),401);
  // Two reviewers acting on a request must record exactly one decision.
  const pending = (await (await api.get(origin + "/api/data/trust-requests")).json())
    .find(row => row.title === "Synthetic trust-requests");
  assert.equal((await post("/api/data/trust-requests", {...pending,Status:"Approved"})).status(),400);
  const decisions = await Promise.all([1,2].map(() => post("/api/trust-requests/" + pending.id + "/decline", {})));
  assert.deepEqual(decisions.map(r => r.status()).sort(), [200,409]);
  report.flows.push("concurrent Trust Center decision");
  await visitor.close();
  report.flows.push("NDA request approval");

  // Reproduce a first audit with only mapped metadata. A receipt supports a
  // scoped request, while the evidence draw must remain blocked.
  await waitForBudget(65);
  const createRecord = async (kind,data)=>{
    const response=await post("/api/data/"+kind,data);
    assert.equal(response.status(),200,kind);
    return (await response.json()).id;
  };
  const missingControl=await createRecord("controls",{title:"Review queue","Test result":"Not run"});
  const missingFile=await createRecord("evidence-vault",{title:"Missing review",Description:"Internal notes"});
  await createRecord("evidence-mapping",{title:"Review mapping",Control:missingControl,Evidence:missingFile});
  const requestAudit=await createRecord("audits",{title:"Request audit",Control:missingControl,"Auditor email":testAddress("audit")});
  const requestPath="/api/audits/"+requestAudit;
  const preview=await (await api.get(origin+requestPath+"/population")).json();
  assert.equal(preview.ready,false);
  assert.deepEqual(preview.requestPopulation.map(r=>r.id),[missingFile]);
  assert.equal((await post(requestPath+"/sample",{mode:"files"})).status(),409);
  const requestDraw=await post(requestPath+"/sample",{});
  assert.equal(requestDraw.status(),200);
  assert.equal((await requestDraw.json()).mode,"requests");
  const receiptPack=await (await api.get(origin+"/api/pack/"+requestAudit)).json();
  assert.deepEqual(receiptPack.samples[0].selected,[missingFile]);
  assert.equal(receiptPack.requests[0].mode,"requests");
  const receipt=Buffer.from(receiptPack.files[receiptPack.requests[0].objectId].base64,"base64");
  assert.equal(JSON.parse(receipt).type,"evidence-request");
  assert(!receipt.includes("Internal notes"));
  assert.equal(createHash("sha256").update(receipt).digest("hex"),receiptPack.manifest.files[0].sha256);
  report.flows.push("metadata-only mapping request and sealed receipt pack");

  const written = await createRecord("evidence-vault",{title:"Weekly statement",Control:missingControl,
    Description:"Two accounts reviewed",form:"attestation"});
  const mixed = await post(requestPath+"/sample",{mode:"files"});
  assert.equal(mixed.status(),200);
  const result = await mixed.json();
  assert.deepEqual(result.excluded,[{id:missingFile,reason:"no-file"}]);
  const mixedPack = await (await api.get(origin+"/api/pack/"+requestAudit)).json();
  const drawnStatement = mixedPack.requests.find(r=>r.form==="attestation");
  assert.equal(drawnStatement.evidenceId,written);
  assert.equal(JSON.parse(Buffer.from(mixedPack.files[drawnStatement.objectId].base64,"base64")).Description,"Two accounts reviewed");
  assert.deepEqual(mixedPack.samples.find(s=>s.id===result.id).excluded,result.excluded);
  assert.equal(result.populationSha256,populationDigest([written]));
  report.auditChecks.attestationSampled = true;
  report.auditChecks.partialPopulation = true;

  const practiceSetup = {title:"Example workspace",provider:"local",starter:true,practice:true};
  for (let attempt=0; attempt<2; attempt++)
    assert.equal((await post("/api/setup",practiceSetup)).status(),200);
  const drafts = (await (await api.get(origin+"/api/data/audits")).json()).filter(row=>row.practice);
  assert.equal(drafts.length,1);
  const [draft] = drafts;
  assert.deepEqual(draft.preview.reasons,["no-auditor"]);
  assert.equal(draft.preview.population.length,1);
  assert.equal(draft.preview.population[0].form,"attestation");
  const statementHits = await (await post("/api/search",{query:"attestation"})).json();
  assert(statementHits.some(hit=>hit.href==="/evidence-vault#"+draft.preview.population[0].id));
  await createRecord("audits",{id:draft.id,title:draft.title,Control:draft.Control,Frequency:draft.Frequency,
    "Auditor email":testAddress("practice")});
  assert.equal((await post("/api/audits/"+draft.id+"/sample",{mode:"files"})).status(),200);
  report.flows.push("practice setup and written evidence search");

  const passphrase = randomUUID();
  await page.goto(origin + "/system");
  await page.locator("[data-migrate]").click();
  await page.locator("#export input").fill(passphrase);
  const downloaded = page.waitForEvent("download");
  await page.locator('#export button[data-action="export"]').click();
  const archive = await downloaded;
  assert.equal(archive.suggestedFilename(), "cisokit.cskx");
  const bundle = readFileSync(await archive.path(), "utf8");
  await page.getByText(createHash("sha256").update(bundle).digest("hex"),{exact:false}).waitFor();
  await archive.delete();
  assert.equal(await page.locator("#export input").inputValue(), "");
  report.flows.push("system encrypted download");
  assert.ok(bundle.startsWith("CSK1.") && !bundle.includes("Synthetic"));
  report.reports.push("encrypted migration file");
  const recovery = project + "-dr";
  const options = {
    env: { ...env, PUBLIC_GUIDES:"false", SAMPLE_WORKSPACE:"off", MANAGED_HOSTING_URL:"https://cloud.example.test/start", REVIEW_PORT: String(restorePort), PUBLIC_ORIGIN: dr },
    stdio: "inherit",
  };
  const command = ["compose", "-p", recovery];
  try {
    execFileSync(
      "docker",
      // The worker writes schedule records immediately. Restore before its first run.
      [...command, "up", "-d", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "150", "api", "web"],
      options,
    );
    const restoreContainer = execFileSync("docker",[...command,"ps","-q","api"],{env:options.env,encoding:"utf8"}).trim();
    report.restoreImage = execFileSync("docker",["inspect","--format","{{.Image}}",restoreContainer],{encoding:"utf8"}).trim();
    assert.equal(report.restoreImage,report.imageDigest,"The restore project must run the reviewed image");
    const beforeConfig = await (await api.get(origin+"/api/config")).json();
    const parts = bundle.split(".");
    const bytes = Buffer.from(parts[2],"base64");
    bytes[Math.floor(bytes.length/2)] ^= 1;
    parts[2] = bytes.toString("base64");
    assert.throws(()=>execFileSync("docker", [...command, "exec", "-T", "api", "node", "selfhost/restore.mjs"], {
      ...options, stdio:["pipe","pipe","pipe"], input:JSON.stringify({passphrase,bundle:parts.join(".")})
    }), err=>err.status===1 && err.stdout.toString().includes("failed"));
    const restoreOutput = execFileSync("docker", [...command, "exec", "-T", "api", "node", "selfhost/restore.mjs"], {
      ...options,
      encoding: "utf8", stdio: ["pipe", "pipe", "inherit"],
      input: JSON.stringify({ passphrase, bundle }),
    });
    const manifestVerified = restoreOutput.split(/\r?\n/).includes("Attachment manifest verified");
    assert.equal(manifestVerified, true);
    assert.deepEqual(await (await api.get(dr + "/api/public")).json(),[]);
    execFileSync("docker",[...command,"up","-d","--no-build","--pull","never","--wait","worker"],options);

    const closed = await browser.newPage();
    await closed.goto(dr+"/help");
    await closed.getByLabel("Operator passphrase").waitFor();
    assert.equal(await closed.locator(".guide").count(),0);
    await closed.close();
    report.flows.push("closed guide navigation");
    const replay = await browser.newContext({ recordVideo:{dir:recordings} });
    const recovered = replay.request;
    assert.equal((await recovered.post(dr+"/api/login",{headers:{Origin:dr},data:{password}})).status(),200);
    // A destination administrator must approve publication independently.
    const publication=await (await recovered.get(dr+"/api/trust/publication")).json();
    assert.equal(publication.published,false);
    const statementToRestore=publication.items.find(item=>item.title==="Synthetic trust");
    assert(statementToRestore);
    assert.equal((await recovered.post(dr+"/api/trust/publication",{headers:{Origin:dr},
      data:{revision:publication.revision,published:true,status:true,keys:[statementToRestore.key]}})).status(),200);
    const restored=await (await api.get(dr+"/api/public")).json();
    assert.deepEqual(restored.map(item=>item.title),["Synthetic trust"]);
    const recoveredPack=await (await recovered.get(dr+"/api/pack/"+requestAudit)).json();
    assert.deepEqual(recoveredPack.files,mixedPack.files);
    const matches = await recovered.post(dr + "/api/search", { headers:{Origin:dr}, data:{query:"Synthetic controls"} });
    assert.ok((await matches.json()).some(hit => hit.title === "Synthetic controls"));
    const counts = {}, before = {};
    for (const kind of Object.keys(sections)) {
      const path = "/api/data/"+kind;
      const rows = await (await recovered.get(dr+path)).json();
      counts[kind] = rows.length;
      before[kind] = (await (await api.get(origin+path)).json()).length;
      assert.equal(rows.length,before[kind],kind);
    }
    const evidence = (await (await recovered.get(dr+"/api/data/evidence-vault")).json()).find(row => row.object && row.form==="file" && row.title==="Synthetic evidence-vault");
    assert(evidence,"Restored upload missing");
    const hash = data => createHash("sha256").update(data).digest("hex");
    const checksum = hash(await (await recovered.get(dr+"/api/file/"+evidence.id)).body());
    assert.equal(checksum,hash("synthetic evidence"));
    writeFileSync(review + "/restore-drill.json",JSON.stringify({counts,checksum,decryptOk:true,tamperRejected:true,manifestVerified,recordsBefore:before,recordsAfter:counts,generatedAt:new Date()},null,2));
    const files = (await (await recovered.get(dr+"/api/data/evidence-vault")).json()).filter(row=>row.object);
    for (const file of files) {
      const original = await api.get(origin+"/api/file/"+file.id);
      const restoredFile = await recovered.get(dr+"/api/file/"+file.id);
      assert(original.ok() && restoredFile.ok());
      assert.equal(hash(await original.body()),hash(await restoredFile.body()));
    }
    const afterConfig = await (await recovered.get(dr+"/api/config")).json();
    assert(beforeConfig.keyVersion>0 && afterConfig.keyVersion>0);
    report.backup={restoreVerified:{archiveSha256:hash(bundle),countsEqual:true,objectsVerified:files.length,manifestVerified,
      dekVersionBefore:beforeConfig.keyVersion,dekVersionAfter:afterConfig.keyVersion}};
    report.flows.push("restore drill");
    const handoff = await replay.newPage();
    const requests = [];
    await handoff.route("**/*",async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === dr) return route.continue();
      if (url.origin !== "https://cloud.example.test") return route.abort();
      requests.push(request);
      return route.fulfill({contentType:"text/html",body:"<h1>Local test destination</h1>"});
    });
    assert.deepEqual(await (await recovered.get(dr+"/routes.json")).json(),["/public","/hosting"]);
    assert.doesNotMatch(await (await recovered.get(dr+"/index.html")).text(), /href="\/(sample|help)/);
    assert.equal((await recovered.get(dr+"/api/sample/vendors")).status(),404);
    await handoff.goto(dr+"/help/identity");
    await handoff.getByTestId("page-ready").waitFor();
    assert.equal(await handoff.locator("[data-hosting-prompt]").count(),0);
    let exportsThisWindow = 0;
    for (const path of ["system","hosting#support","setup","help/backup","help/hardening","help/upgrade","help/runbook","hosting"]) {
      await handoff.goto(dr+"/"+path);
      const prompt = handoff.locator("[data-hosting-prompt]");
      await prompt.waitFor();
      await checkCopy(prompt);
      assert.equal(await prompt.getAttribute("data-state"),"configured");
      let clicks = 0;
      const friction = await prompt.getAttribute("data-friction");
      if (!["sso","support"].includes(friction)) {
        // Exercise the real three-per-minute export limit without weakening it.
        if (exportsThisWindow === 3) {
          await new Promise(resolve => setTimeout(resolve,61000));
          exportsThisWindow = 0;
        }
        exportsThisWindow++;
        await handoff.locator("[name=passphrase]").fill(randomUUID());
        const [download] = await Promise.all([
          handoff.waitForEvent("download",{timeout:15000}),
          handoff.locator('button[data-action="export"]').click(),
        ]);
        clicks++;
        const file = readFileSync(await download.path());
        assert.equal(download.suggestedFilename(),"cisokit.cskx");
        assert(file.toString("utf8").startsWith("CSK1."));
        await download.delete();
        await handoff.getByText(hash(file),{exact:false}).waitFor();
        await handoff.screenshot({path:media+"/hosting-checksum.png",fullPage:true});
      }
      await prompt.locator("a").click();
      clicks++;
      await handoff.waitForURL("https://cloud.example.test/start?**");
      const url = new URL(handoff.url());
      assert.deepEqual([...url.searchParams.keys()],["from","v"]);
      assert.equal(url.searchParams.get("from"),friction);
      assert.equal(requests.at(-1).method(),"GET");
      const headers = await requests.at(-1).allHeaders();
      assert.ok(!headers.cookie && !headers.referer && !requests.at(-1).postData());
      report.hostingLinks.push({friction, href:url.href, clicks, clicksToExport:clicks===2?1:null, clicksToStart:clicks,state:"configured"});
    }
    assert.deepEqual([...new Set(report.hostingLinks.map(link => link.friction))].sort(),
      ["backups","export","health","keys","sso","support","upgrade"]);
    await replay.close();
    renameSync(await handoff.video().path(),media+"/hosting.webm");
    report.hosting={migration:{checksumMatches:true,countsEqual:true,objectsEqual:true,queryKeys:["from","v"]}};
    report.flows.push("hosting links","migrate handoff");
  } finally {
    execFileSync("docker", [...command, "down", "-v"], options);
  }

  if (process.argv.includes("--exercise-key-lifecycle")) {
  // DEK rotation: stop writers, rotate offline, restart, sign in again and read old evidence.
  compose("stop", "worker", "api");
  const tenant = execFileSync(
    "docker",
    ["compose", "-p", project, "run", "--rm", "-T", "--no-deps", "api", "node", "--input-type=module", "-e",
      "import {tenant} from './selfhost/db.mjs'; process.stdout.write(tenant); process.exit(0)"],
    { env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
  const rotated = execFileSync(
    "docker",
    ["compose", "-p", project, "run", "--rm", "-T", "--no-deps", "api", "node", "selfhost/key-maintenance.mjs"],
    { env, encoding: "utf8", input: JSON.stringify({ action: "rotate", confirm: tenant, version: 1 }), stdio: ["pipe", "pipe", "inherit"] },
  );
  assert.equal(JSON.parse(rotated.trim().split("\n").pop()).version, 2);
  compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "150");
  assert.equal((await api.get(origin + "/api/data/controls")).status(), 401);
  assert.equal((await post("/api/login", { password })).status(), 200);
  assert.equal((await (await api.get(origin + "/api/config")).json()).keyVersion, 2);
  const vault = await (await api.get(origin + "/api/data/evidence-vault")).json();
  const stored = vault.find((r) => r.object);
  assert.equal(await (await api.get(origin + "/api/file/" + stored.id)).text(), "synthetic evidence");
  report.flows.push("data key rotation with re-encryption");
  }

  await outsider.close();
  await context.close();
  renameSync(await page.video().path(), media+"/workspace.webm");
  report.upsell.total = Object.values(report.upsell.byRoute).reduce((sum,n)=>sum+n,0);
  assert(report.upsell.total<=30);
  assert(report.hostingLinksTotal<60);
  assert.equal(report.routes.length,report.routesExpected);
  if (packaged) for (const route of report.routes) route.screenshot = ".local-review/media/" + basename(route.screenshot);
  report.roles.admin = report.routes.length;
  assert.deepEqual(errors, []);
  assert.equal(report.charts.surfaces.length,11);
  assert.equal(report.charts.detected,report.charts.rendered);
  assert.equal(report.charts.rendered,report.charts.surfaces.length);
  report.capabilityFlows = {
    create_risk:"risk treatment and residual score",
    approve_and_acknowledge_policy:"current policy acknowledgement",
    evidence_mapping:"evidence mapping to control",
    auditor_request_and_export:"downloaded audit pack and verified SHA-256 manifest",
    trust_center_request:"NDA request approval",
    access_review_campaign:"access review campaign",
    vendor_questionnaire:"vendor questionnaire and incomplete review rejection",
    audit_sampling:"audit sampling and pack export",
    encrypted_export_import_roundtrip:"restore drill",
  };
  assert(report.flows.includes("policy revisions and approval trail"));
  for(const proof of Object.values(report.capabilityFlows)) assert([...report.flows,...report.reports].includes(proof));
  writeFileSync(review+"/e2e-flows.json",JSON.stringify({sourceDigest:report.imageSourceDigest,
    imageId:report.imageDigest,flows:report.flows,capabilityFlows:report.capabilityFlows,
    auditChecks:report.auditChecks,upsell:report.upsell,hosting:report.hosting,backup:report.backup,tenantIsolation:report.tenantIsolation},null,2));
  writeFileSync(
    review + "/dogfood.json",
    JSON.stringify(
      { ...report, generatedAt:new Date(), source:report.routeSource, visited:report.routes.length, broken:0, consoleErrors:0, pageErrors:0, chartsRendered:report.charts.rendered },
      null,
      2,
    ),
  );
  console.log(report.routes.length, "routes passed");
} finally {
  await browser?.close();
  compose("down", "-v");
}
