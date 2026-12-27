import { classify } from "./copy-addresses.mjs";
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { sampleRoutes, routes, capabilities, frictions, sections, derived } from "../selfhost/model.mjs";

assert(!existsSync("STOP"));
const dir = ".local-review/";
const root = dir+"docker-package/";
const sources = {};
function read(file) {
  const bytes = readFileSync(file);
  sources[file] = "sha256:"+createHash("sha256").update(bytes).digest("hex");
  return bytes.toString(bytes[0]===255?"utf16le":"utf8").replace(/^\uFEFF/,"");
}
const json = name=>JSON.parse(read(dir+name+".json"));
const dog = json("dogfood");
const flows = json("e2e-flows");
assert.equal(flows.sourceDigest,dog.imageSourceDigest);
assert.deepEqual(flows.flows,dog.flows);
assert.deepEqual(flows.capabilityFlows,dog.capabilityFlows);
assert.equal(dog.charts.detected,dog.charts.rendered);
assert.equal(new Set(dog.charts.crosswalkViews).size,6);
assert.equal(dog.sample.detected,dog.sample.rendered);
for (const friction of ["health","keys","backups","upgrade","export"])
  assert(dog.hostingLinks.some(link=>link.friction===friction && link.clicksToExport===1 && link.clicksToStart===2));
const security = json("source-security");
const copy = json("copy-report");
const scan = json("semgrep");
const unit = json("unit");
const full = json("full.cdx"), runtime = json("runtime.cdx");
const packages = new Set(full.components.map(c=>c.purl));
assert.equal(full.bomFormat,"CycloneDX");
assert.equal(runtime.bomFormat,"CycloneDX");
assert(runtime.components.length > 0 && runtime.components.every(c=>c.purl && packages.has(c.purl)));
const runtimeNames = new Set(runtime.components.map(c=>[c.group,c.name].filter(Boolean).join("/")));
for (const name of Object.keys(JSON.parse(read("package.json")).dependencies)) assert(runtimeNames.has(name),name);
const sbom = {workspaces:["root (SPA and API)"],full:full.components.length,runtime:runtime.components.length};
// The orchestrator appends the evidence step after this snapshot.
const review = JSON.parse(readFileSync(dir+"review-run.json","utf8"));
sbom.contactsStripped = review.contactsStripped;
assert.equal(review.sourceDigest,dog.imageSourceDigest);
assert.equal(review.imageId,dog.imageDigest);
assert(review.steps.every(step=>step.exit===0));
for (const name of ["clean","package","source","sbom-full","sbom-runtime","unit","validate","test","semgrep","build","image","shParse","shConfigure","browser"])
  assert(review.steps.some(step=>step.name===name),name);
assert(unit.success && unit.numFailedTests === 0);
const passed = unit.testResults.flatMap(s=>s.assertionResults.filter(t=>t.status==="passed"));
const matrix = ["okta","google_workspace","entra_id"].flatMap(provider=>
  ["oidc","saml"].map(protocol=>{
    assert(passed.some(t=>t.title===provider+" "+protocol+" signs in end to end"));
    return {provider,protocol,passed:true};
  }));
for (const provider of ["okta","google_workspace","entra_id"]) {
  assert(passed.some(t=>t.ancestorTitles.includes(provider) &&
    t.title==="gates SCIM, provisions, updates and deactivates supported users"));
  matrix.push({provider,protocol:"provisioning",mode:provider==="google_workspace"?"JIT or SCIM bridge":"SCIM",passed:true});
  for (const mode of ["bad-iss","bad-aud","reused-nonce","wrong-hd-or-tid","unverified-email"]) {
    assert(passed.some(t=>t.title===provider+" oidc rejects "+mode));
    matrix.push({provider,protocol:"oidc",reject:mode,passed:true});
  }
  for (const mode of ["unsigned-assertion","unsigned-response","wrong-audience","wrapped","comment","reference","duplicate","transform"]) {
    assert(passed.some(t=>t.ancestorTitles.includes(provider+" SAML verification") && t.title.endsWith("["+mode+"]")));
    matrix.push({provider,protocol:"saml",reject:mode,passed:true});
  }
}
const kms = unit.testResults.find(s=>s.name.endsWith("kms.test.mjs")).assertionResults;
assert(kms.length>=5 && kms.every(t=>t.status==="passed"));
assert.equal(dog.frameworkDenied,0);
assert.deepEqual(dog.auditChecks,{populationReady:true,packVerified:true,redrawMatches:true,auditorScopeAfterFailure:true,attestationSampled:true,partialPopulation:true});
assert.deepEqual(flows.auditChecks,dog.auditChecks);
assert.deepEqual(flows.upsell,dog.upsell);
assert(dog.hostingLinks.every(l=>l.clicks>=1 && l.clicks<=2));
assert(dog.flows.includes("migrate handoff") && dog.tenantIsolation.tenants===2 && dog.tenantIsolation.passed);

const rules = [...read("tooling/selfhost-semgrep.yml").matchAll(/- id: (\S+)/g)].map(m=>m[1]);
assert(rules.length && scan.paths.scanned.length && !scan.errors.length && !scan.results.length,"Check Semgrep scan coverage");
const terraform = read(dir+"terraform-test.log");
const plans = [...terraform.matchAll(/run "([^"]+)"\.\.\. pass/g)].map(m=>m[1]);
assert.equal(plans.length,8);
assert.match(terraform,/8 passed, 0 failed/);
assert.match(read(dir+"terraform-validate.log"),/configuration is valid/);
assert.deepEqual(dog.routes.map(r=>r.path).sort(),[...routes.map(r=>"/"+r), ...JSON.parse(readFileSync("docs/manifest.json","utf8")).map(g=>"/help/"+g.slug)].sort());
assert(dog.routes.every(r=>r.status===200 && r.consoleErrors+r.pageErrors+r.failedRequests===0));
for (const role of ["admin","editor","viewer","guest","auditor"])
  assert.equal(dog.apiRoleChecks[role],Object.keys(sections).length + derived.length + 2,role);
const drill = json("restore-drill");
assert.equal(drill.decryptOk, true);
assert.equal(drill.manifestVerified, true);
assert.deepEqual(dog.rls.appRole,{superuser:false,bypassrls:false,ownsTables:false});
assert.deepEqual(dog.rls.tables, [...security.tenantPolicies].sort().map(name=>({name,rls:true,forced:true})));
const labels = ["crypto","search"].map(file =>
  read("selfhost/"+file+".mjs").match(/hkdfSync\("sha256", key, "", "([^"]+)", 32\)/)?.[1]);
assert.deepEqual(labels,["directory-index","record-search-v1"]);
assert.match(read("selfhost/db.mjs"),/const key = randomBytes\(32\);[\s\S]*?wrappingKey\(1\).wrap\(key\)/);
assert.deepEqual(drill.recordsBefore, drill.recordsAfter);
assert(dog.charts.rendered===11 && dog.charts.pages===8 && dog.charts.surfaces.length===11 && Object.keys(dog.capabilityFlows).length===9 && dog.reports.includes("audit pack"));
for (const proof of Object.values(dog.capabilityFlows)) assert(dog.flows.includes(proof),proof);
for (const flow of ["tenant isolation","restore drill","hosting links",...capabilities.flatMap(c=>c.e2e)])
  assert(dog.flows.includes(flow),flow);
const prompts = [...new Set(dog.hostingLinks.map(l=>l.friction))].sort();
assert.deepEqual(prompts,[...frictions].sort());
import {sourceDigest,packageFiles,packageBytes} from "./source-digest.mjs";
function files(path,prefix="") {
  return readdirSync(path,{withFileTypes:true}).flatMap(f=>{
    const name = prefix+f.name;
    if (f.isSymbolicLink() || [".git",".local-review","node_modules",".terraform","dist-selfhost"].includes(f.name)) return [];
    return f.isDirectory()?files(path+"/"+f.name,name+"/"):[name];
  });
}
const shipped = new Set(files(root).sort());
for (const file of shipped) {
  assert(!/^(docs\/(ollama-drafts|xai-reviews|claude-design)|GAPS.md|DESIGN_NOTES.md)/.test(file));
  if (statSync(file).mtimeMs>statSync(dir+"dogfood.json").mtimeMs) throw Error("Evidence older than source: "+file);
  const bytes = packageBytes(file);
  assert(bytes.equals(readFileSync(root+file)),"Rebuild package: "+file);

}
assert.deepEqual(shipped,new Set(packageFiles));
const manifest = json("release-manifest");
assert.deepEqual(manifest.files.map(f => f.path), [...shipped].sort());
for (const {path, sha256} of manifest.files) {
  assert(!manifest.excludedPrefixes.some(prefix => path.startsWith(prefix)));
  assert.equal(createHash("sha256").update(readFileSync(root+path)).digest("hex"), sha256);
}
assert.equal(dog.imageSourceDigest,sourceDigest());
copy.brand=0;
copy.emails={reserved:0,locator:0,other:0};
copy.wholeTree = [];
copy.summary=Object.fromEntries(["source","docs","tests","metadata","unshipped"].map(group=>
  [group,{reservedEmails:0,otherEmails:0,dashes:0,frameworks:0}]));
const forbidden = new RegExp(["harbor"+"line","boise"+"cyber","security"+"blox","hi"+"trust"].join("|"),"gi");

for (const file of files(".").sort()) {
  if (!/\.(?:md|tsx?|mjs|json|css|html|ya?ml|tf|ps1|sql|sh|txt|js)$/.test(file)) continue;
  const group = /(?:lock\.json|sbom.*json)$/.test(file) ? "metadata" :
    !shipped.has(file) ? "unshipped" : /\.test\.mjs$|selfhost-e2e/.test(file) ? "tests" :
    file.endsWith(".md") ? "docs" : "source";
  readFileSync(file,"utf8").split(/\r?\n/).forEach((line,i)=>{
    if (![".oss-MASTER_SPEC.md",".oss-MATURITY_RUBRIC.md",".oss-PATTERNS.md","GAPS.md"].includes(file))
      copy.brand += (line.match(forbidden)||[]).length;
    const {reserved,locator,other} = classify(file,line);
    copy.emails.reserved += reserved;
    copy.emails.locator += locator;
    copy.emails.other += other;
    const dashes = (line.match(/[\u2013\u2014]/g)||[]).length;
    const frameworks = (line.match(/\b(SOC ?2|HIPAA|NIST|ISO 27001|PCI DSS)\b/gi)||[]).length;
    const summary = copy.summary[group];
    summary.reservedEmails += reserved;
    summary.otherEmails += other;
    summary.dashes += dashes;
    summary.frameworks += frameworks;
    if (reserved || other || locator || dashes || frameworks) copy.wholeTree.push({file,line:i+1,group,reserved,locator,other,dashes,frameworks});
  });
}
assert.deepEqual(copy.wholeTree.filter(r=>!["unshipped","metadata"].includes(r.group) && (r.other || r.dashes)),[]);
assert.equal(copy.brand,0);
assert.equal(copy.emails.other,0);
const builtin = [];
const exceptions=JSON.parse(read("tooling/sast-allowlist.json"));
const rulesByName = {
  dynamicCode: /\beval\s*\(/,
  rawHtml: new RegExp("dangerously"+"SetInnerHTML"),
  subprocess: /(?<![.\w])(?:exec|execSync|execFileSync|spawn|spawnSync)\s*\(/,
  queryConcat: /\.query\(\s*["'][^"']+["']\s*\+/,
};
for (const file of shipped) {
  if (!/\.(?:m?js|tsx?)$/.test(file)) continue;
  const source=readFileSync(file,"utf8");
  source.split(/\r?\n/).forEach((line,i)=>{
    for (const [rule,pattern] of Object.entries(rulesByName)) {
      if (!pattern.test(line)) continue;
      const harness=file==="scripts/selfhost-e2e.mjs";
      const fixedTables=rule==="queryConcat" && harness && line.includes('bare.'+'query("SELECT 1 FROM "+table)');
      const localCommand=rule==="subprocess" && !/shell\s*:\s*true/.test(source) &&
        ((harness && /execFileSync\(\s*"docker"/.test(source.split(/\r?\n/).slice(i,i+2).join(" "))) ||
         (file==="scripts/selfhost-review.mjs" && line.includes("spawn"+"Sync(command,args,")) ||
         (file==="scripts/envelope-probe.mjs" && line.trim()==="const result = spawn"+"Sync(process.execPath, args, {"));
      // Operator checks are specific to the entire reviewed script, including argument construction.
      const operatorCommand = rule==="subprocess" && /^scripts\/cisokit-(setup|doctor|restore-drill)\.mjs$/.test(file) &&
        /spawnSync\("(docker|icacls)",/.test(line) && line.includes("shell:false,windowsHide:true");
      const entry = exceptions.find(e=>e.file===file && e.rule===rule && Date.parse(e.expires)>Date.now() &&
        (fixedTables || localCommand || (operatorCommand &&
          e.sha256===createHash("sha256").update(source.replaceAll("\r\n","\n")).digest("hex"))));
      const reason = entry?.reason;
      builtin.push({file,line:i+1,rule,decision:reason?"accepted":"review",reason,expires:entry?.expires});
    }
  });
}
assert.deepEqual(builtin.filter(hit=>!hit.reason),[]);
const rotation = passed.filter(t=>/^(keeps old rows readable during transition|re-encrypts every row under the next version|rejects a lost update or invalid envelope)/.test(t.title));
assert.equal(rotation.length,3);
const storyboard = existsSync("LAUNCH_VIDEO_SCRIPT.md") ? read("LAUNCH_VIDEO_SCRIPT.md") :
  "workspace.webm hosting.webm public.png hosting-checksum.png overview.png setup-before-submit.png control-crosswalk.png auditor.png hosting.png approved-policy.png risk-treatment.png";
const named = [...storyboard.matchAll(/\b([\w-]+\.(?:png|webm))\b/g)].map(m=>m[1]);
assert(named.length>=2);
for (const name of named) assert(statSync(dir+"media/"+name).size>0);
const media = readdirSync(dir+"media");
for (const clip of ["workspace.webm","hosting.webm"]) assert(statSync(dir+"media/"+clip).size>0);
for (const route of dog.routes) {
  assert(/^\.local-review\/media\/[a-z0-9-]+\.png$/.test(route.screenshot));
  assert(statSync(route.screenshot).size>0);
}
const imageId = dog.imageDigest;
assert.equal(dog.restoreImage,imageId);
assert.equal(read(dir+"built-image.txt").trim(),imageId);
const collectorTests = passed.filter(t=>/reports only aggregate code hosting outcomes|reads two pages once|refuses cross-origin paging/.test(t.title));
assert.equal(collectorTests.length,5);
for (const flow of ["signed-out guide search and record denial","closed guide navigation","vendor evidence and reviewer attribution"])
  assert(dog.flows.includes(flow),flow);
assert.deepEqual(dog.tenantIsolation.operations,["SELECT","INSERT","UPDATE","DELETE"]);
assert.deepEqual(dog.envelope,{kms:"loopback mock",postgres:true,s3:true,localRestore:true,blindIndexRebuilt:true,
  failedWrapRolledBack:true,wrongContextRejected:true,missingVersionRejected:true,objectSwapRejected:true});
assert.equal(dog.rls.canEscalate,false);
assert.equal(dog.collectors.idp.ran,4);
assert(dog.flows.includes("system encrypted download"));
assert.deepEqual(dog.scim,["okta","entra_id","google_workspace"].map(provider=>({provider,created:true,deactivated:true,sessionRevoked:true})));
for (const inventory of [full,runtime]) {
  const contacts = classify("sbom.cdx.json",JSON.stringify(inventory));
  assert.deepEqual(contacts,{reserved:0,locator:0,other:0});
}
assert.equal(dog.tenantIsolation.checks.length,28);
assert.deepEqual(dog.tenantIsolation.checks.filter(c=>c.name==="row_security off" && c.observed==="42501").map(c=>c.sql),
  dog.rls.tables.map(t=>"SELECT 1 FROM "+t.name));
for (const {name} of dog.rls.tables)
  assert(dog.tenantIsolation.checks.some(c=>c.sql.startsWith("UPDATE "+name+" SET tenant=") && c.observed==="42501"));
for (const column of ["search_terms","started"])
  assert(dog.tenantIsolation.checks.some(c=>c.sql.startsWith("UPDATE ") && c.sql.includes(column) && c.observed===0));
for (const proof of ["downloaded audit pack and verified SHA-256 manifest","auditor denied admin draws and packs after period conflict","evidence mapping to control"])
  assert(dog.flows.includes(proof),proof);
assert(dog.tenantIsolation.checks.every(check=>check.expect===check.observed));
assert(dog.sample.chartPages>=5 && dog.sample.writeRejected.length===4);
const {sampleSeed} = await import("../selfhost/sample-seed.mjs");
const {replayChecks} = await import("../selfhost/sample-replay.mjs");
const {checks} = await import("../selfhost/collectors.mjs");
let replayed;
await sampleSeed(Date.UTC(2026,11,23),async(now,rows)=>{
  const results=await replayChecks(now,rows);
  replayed={total:results.length,error:results.filter(r=>r.result==="Error").length};
  assert.equal(replayed.total,checks.length);
  assert.equal(replayed.error,0);
  return results;
});
const index = {schema:1,scans:review.scans,googleReader:dog.googleReader,checks:{replayed},crawlIndex:dog.crawlIndex,clean:review.clean,sample:dog.sample,migrations:security.schema,scim:dog.scim,search:dog.search,onboarding:dog.onboarding,imageScan:review.imageScan,sbom,collectors:dog.collectors,packageFiles:[...shipped].sort(),collectorMocks:collectorTests.map(t=>t.title),generatedAt:new Date(),sourceDigest:dog.imageSourceDigest,imageId,sources,
  keys:{scope:"in-memory unit tests",rotation:rotation.map(t=>t.title),
    rewrap:passed.filter(t=>t.title.startsWith("rewraps")).map(t=>t.title),
    shred:passed.filter(t=>t.title.startsWith("shreds")).map(t=>t.title)},backup:dog.backup,hosting:dog.hosting,review,charts:dog.charts,capabilityFlows:dog.capabilityFlows,rls:dog.rls,kdf:{dek:"random 256, wrapped",index:labels},restore:{...drill,floor:"not applicable to independently wrapped CSK1 archives"},roleMatrix:dog.apiRoleChecks,
  dogfood:{...dog,imageLabelMatchesDigest:dog.imageSourceDigest===review.sourceDigest,routesVisited:dog.visited,errors:dog.broken+dog.consoleErrors+dog.pageErrors,frictions:prompts},
  tenantIsolation:dog.tenantIsolation,sso:{matrix},kms:{tests:kms.length,passed:kms.length,envelope:dog.envelope},unitTests:passed.length,
  capabilities:capabilities.map(c=>({...c,sampleRoutes:Object.entries(sampleRoutes)
    .filter(([,kind])=>c.routes.includes(kind)).map(([slug])=>"/sample/"+slug)})),copy,ci:security,terraform:{validate:"pass",test:{runs:plans.length,passed:plans.length,names:plans},resourceBlocks:security.resourceBlocks,networkSize:security.networkSize},
  sast:{builtin,semgrep:{rules:rules.length,ruleIds:rules,filesScanned:scan.paths.scanned.length,high:scan.results.length}},
  media:{clips:["workspace.webm","hosting.webm"].map(file=>({file,sourceDigest:review.sourceDigest,
    sha256:createHash("sha256").update(readFileSync(dir+"media/"+file)).digest("hex")})),named:new Set(named).size,missing:named.filter(name=>!media.includes(name)).length,png:media.filter(f=>f.endsWith(".png")).length,webm:media.filter(f=>f.endsWith(".webm")).length,unnamedWebm:media.filter(f=>f.startsWith("page@")).length}};
writeFileSync(dir+"evidence-index.json",JSON.stringify(index,null,2));
console.log("Evidence verified",shipped.size,"package files",dog.visited,"routes");
