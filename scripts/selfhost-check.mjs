import { classify } from "./copy-addresses.mjs";
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
const read = (p) => readFileSync(p, "utf8");
import { sharedCore } from "../selfhost/shared.mjs";
import { posix } from "node:path";
import { checks } from "../selfhost/collectors.mjs";
const guide = "docs/guides/automated-checks.md";
const heading = "## Automated check catalog";
const table = [heading, "", "Each row describes a check available in this release. A source that is off cannot supply a passing result.", "",
  "| ID | Group | Check | Requirement |", "| --- | --- | --- | --- |",
  ...checks.map(c => "| " + [c.id,c.collector,c.label,c.requirement ?? "See linked control"].join(" | ") + " |")
].join("\n") + "\n";
const current = read(guide).replaceAll("\r\n","\n");
const expected = current.split(heading)[0].trimEnd() + "\n\n" + table;
if (process.argv.includes("--checks-table")) writeFileSync(guide,expected);
else assert.ok(current === expected, "Refresh the check catalog with --checks-table");
const parity = read("docs/CLOUD_PARITY_UPGRADE_PLAN.md");
for (const file of sharedCore) {
  assert.ok(parity.includes(file), "Missing from parity plan: " + file);
  const source = read(file);
  assert.doesNotMatch(source, /\bprocess\s*\.\s*env|\b(?:import|require)\s*\(/, file);
  for (const [, specifier] of source.matchAll(/\b(?:from|import)\s*["']([^"']+)["']/g))
    assert.ok(specifier === "node:crypto" || (specifier.startsWith("./") &&
      sharedCore.includes(posix.join(posix.dirname(file), specifier))), file + " imports " + specifier);
}

const migrations = readdirSync("selfhost/migrations").filter(f=>f.endsWith(".sql")).sort();
assert(migrations.length >= 2);
assert.deepEqual(migrations,[...read("selfhost/postgres.sh").matchAll(/migrations\/([\w-]+\.sql)/g)].map(m=>m[1]));
const sql = migrations.map(f=>read("selfhost/migrations/"+f)).join("\n");
assert.doesNotMatch(sql,/CREATE TABLE IF NOT EXISTS/i);
const tables = [...sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)/gi)].map(match => match[1]);
assert.ok(tables.length >= 3, "Expected tenant keys, records and transient storage");
assert.equal(tables.length, (sql.match(/CREATE\s+TABLE\b/gi) ?? []).length, "Unrecognized table definition");
const secured = new Set();
for (const file of migrations) {
  const migration = read("selfhost/migrations/"+file);
  for (const [,name] of migration.matchAll(/CREATE\s+TABLE\s+(\w+)/gi)) {
    for (const clause of ["ENABLE ROW LEVEL SECURITY", "FORCE ROW LEVEL SECURITY"])
      assert(migration.includes("ALTER TABLE "+name+" "+clause),file+" lacks "+clause);
    assert(migration.includes("CREATE POLICY tenant_scope ON "+name+" "),file+" lacks tenant policy");
    secured.add(name);
  }
  for (const [,name] of migration.matchAll(/ALTER\s+TABLE\s+(\w+)/gi))
    assert(secured.has(name),file+" alters an unprotected table");
}
for (const name of tables) {
  for (const op of ["ENABLE", "FORCE"])
    assert.ok(sql.includes("ALTER TABLE " + name + " " + op + " ROW LEVEL SECURITY"));
  const predicate = "(tenant=NULLIF(current_setting('app.tenant',true),'')::uuid)";
  assert.ok(sql.replace(/\s+/g, " ").includes(
    "CREATE POLICY tenant_scope ON " + name + " USING " + predicate + " WITH CHECK " + predicate),
    "Missing read or write policy for " + name);
}
assert.doesNotMatch(sql, /security definer|using\s*\(true\)/i);
for (const item of JSON.parse(read("tooling/sast-allowlist.json")))
  assert(item.reason && item.file && item.rule && Date.parse(item.expires)>Date.now(),"Review expired or incomplete SAST exception");
for (const file of readdirSync("src/selfhost",{recursive:true}).filter(f=>/\.tsx?$/.test(f)))
  assert(!read("src/selfhost/"+file).includes("dangerously"+"SetInnerHTML"), "Raw HTML is not allowed in "+file);
const workflow = read(".github/workflows/selfhost-appsec.yml");
assert.match(workflow, /^permissions:\r?\n  contents: read\r?\njobs:/m);
assert.doesNotMatch(workflow, /:\s*write\b|write-all|pull_request_target/);
const actions = [...workflow.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)].map(match => match[1]);
assert.ok(actions.length >= 2);
for (const action of actions) assert.match(action, /@[a-f0-9]{40}$/);
assert.match(workflow, /persist-credentials: false/);
assert.match(workflow, /terraform test/);
assert.match(workflow, /^  pull_request:/m);
assert.match(workflow, /^  push:/m);
const docker = read("Dockerfile");
assert.match(docker, /USER 1000:1000\s+CMD/);
for (const [, image] of docker.matchAll(/^FROM (\S+)/gm))
  assert.ok(["dependencies","scratch"].includes(image) || /@sha256:[0-9a-f]{64}$/.test(image));
assert.match(docker, /^FROM scratch\s+COPY --from=node-runtime \/runtime\/ \//m);
assert.doesNotMatch(docker, /\bapk\s+add\b/);
const composeFile = read("docker-compose.yml");
assert.doesNotMatch(composeFile, /privileged:|docker\.sock|cap_add:/);
assert.match(composeFile, /x-node: &node[\s\S]*?cap_drop: \[ALL\][\s\S]*?services:/);
for (const service of composeFile.split("services:")[1].split(/^volumes:/m)[0].split(/^  [\w-]+:\s*$/m).slice(1))
  assert.match(service, /<<: \*node|cap_drop: \[ALL\]/);
assert.doesNotMatch(read("deploy/aws/main.tf"), /publicly_accessible\s*=\s*true/);
for (const dir of ["selfhost", "src/selfhost"]) {
  for (const file of readdirSync(dir).filter((f) => /\.(tsx|mjs)$/.test(f))) {
    const source = read(dir + "/" + file);
    if (
      new RegExp(["dangerously"+"SetInnerHTML",String.raw`\be`+"val"+String.raw`\(`,"child_"+"process"].join("|")).test(source) ||
      /-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[A-Z0-9]{16}|https:\/\/[a-z0-9]{20}\.supabase\.co/.test(
        source,
      )
    )
      throw Error("Review " + file);
    if (file.endsWith(".tsx") || file === "model.mjs") {
      if (
        /[\u2013\u2014]|\b(?:seamless|effortless|revolutionary|supercharge)\b/i.test(source) ||
        ["van" + "ta", "dra" + "ta", "hi" + "trust"].some((name) => new RegExp("\\b" + name + "\\b", "i").test(source))
      )
        throw Error("Review UI copy in " + file);
    }
  }
}
const infra = readdirSync("deploy/aws").filter(f => f.endsWith(".tf"))
  .map(f => read("deploy/aws/" + f)).join("\n");
const blocks = infra.match(/^resource "/gm).length;
const service = read("deploy/aws/service.tf");
for (const task of ["review","migrate"]) {
  const definition = service.split('resource "aws_ecs_task_definition" "'+task+'" {')[1]?.split(/^}/m)[0];
  assert.match(definition, /readonlyRootFilesystem\s*= true/);
  assert.match(definition, /user\s*= "1000"/);
  assert.match(definition, /capabilities\s*=\s*\{ drop = \["ALL"\] \}/);
}
assert.match(service, /"kms:EncryptionContext:aws:s3:arn"\s*=\s*"\$\{aws_s3_bucket\.evidence\.arn\}\/\$\{var\.tenant_id\}\/\*"/);
assert.match(service, /"kms:EncryptionContext:version"\s*=\s*"\?\*"/);
assert.match(infra, /bucket_key_enabled\s*= false/);
assert.ok(read("docs/TERRAFORM.md").includes(blocks + " resource blocks"), "Refresh first plan counts");
const networkCounts = [...read("deploy/aws/network.tf").matchAll(/resource "(\w+)" "(\w+)" \{\s*count\s*= var.create_vpc \? (\d+) : 0/g)];
const networkSize = networkCounts.reduce((sum,m)=>sum+Number(m[3]),0);
const [existing,created] = read("deploy/aws/review.tftest.hcl").split('run "new_network_after_migration"');
for (const [,type,name,count] of networkCounts) {
  const expression = "length("+type+"."+name+") == ";
  assert.ok(existing.includes(expression+"0") && created.includes(expression+count));
}
assert.ok(networkSize > 0 && read("docs/TERRAFORM.md").includes("adds "+networkSize+" resources"));
assert.ok(read("DEPLOY_WITH_CLAUDE.md").includes(blocks+" resource blocks") &&
  read("DEPLOY_WITH_CLAUDE.md").includes(networkSize+" for a new network"));
assert.doesNotMatch(read(".dockerignore"),/^!(?:docs\/(?:ollama-drafts|xai-reviews|claude-design)|\.local-review|GAPS|BUILD_SUMMARY|DESIGN_NOTES)/m);
assert.match(read("deploy/aws/main.tf"), /resource "aws_backup_vault" "recovery"\s*\{[^}]*kms_key_arn\s*=\s*aws_kms_key\.backup\.arn/);
const report = {
  spaCopy: { dashes:0, emails:0, hype:0, competitors:0, restricted:0, frameworks:0, files:[] },
  catalog: { dashes:0, restricted:0, emails:0, frameworks:0, files:[] },
  operatorDocs: { dashes:0, restricted:0, frameworks:0, files:[] },
  tests: { nonReservedEmails:0, files:[] },
  excluded: ["node_modules","dist-selfhost",".local-review","deploy/aws/.terraform"],
};
function scan(files, bucket, patterns) {
  for (const file of new Set(files)) read(file).split(/\r?\n/).forEach((line, i) => {
    for (const [name, re] of Object.entries(patterns)) {
      const count = [...line.matchAll(re)].length;
      if (count) {
        bucket[name] += count;
        bucket.files.push({file,line:i+1,name,count});
      }
    }
  });
}
const dashes = /[\u2013\u2014]/g;
// Other brands and proprietary frameworks never ship. Standard framework names are allowed.
// Terms are split so the deny list itself never adds a brand hit to a whole-tree scan.
const term = (...parts) => parts.join("");
const restricted = new RegExp("\\b(" + [term("hi", "trust"), term("harbor", "line"),
  term("boise", "cyber"), term("security", "blox")].join("|") + ")\\b", "gi");
const competitorTerms = [term("van", "ta"), term("dra", "ta"), term("zen", "grc"), term("thoro", "pass")];
scan([...readdirSync("src/selfhost",{recursive:true}).filter(f=>/\.(tsx?|css)$/.test(f)).map(f=>"src/selfhost/"+f),
  "selfhost/model.mjs","selfhost/audit-period.mjs","selfhost/sample-seed.mjs","selfhost/catalog.mjs","selfhost/coverage.mjs","selfhost/collectors.mjs","selfhost/aws-checks.mjs","selfhost/idp-checks.mjs","selfhost/github-checks.mjs"],report.spaCopy,{
  dashes, emails:/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, hype:/\b(seamless|effortless|revolutionary|supercharge)\b/gi,
  competitors:new RegExp("\\b(" + competitorTerms.join("|") + ")\\b", "gi"), restricted,
  frameworks:/\b(SOC ?2|HIPAA|NIST|ISO 27001|PCI DSS)\b/gi,
});
const frameworks = /\b(SOC ?2|HIPAA|NIST|ISO 27001|PCI DSS)\b/gi;
scan(["selfhost/catalog.mjs","selfhost/libraries.mjs","selfhost/framework-packs.mjs",...readdirSync("selfhost/frameworks").map(f=>"selfhost/frameworks/"+f)],report.catalog,{
  dashes,restricted,frameworks,emails:/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,
});
scan(["README.md","SECURITY.md","DEPLOY_WITH_CLAUDE.md",...read(".dockerignore").split(/\r?\n/)
  .filter(f=>/^!docs\/.*\.md$/.test(f)).map(f=>f.slice(1)),"docs/README.md","CLAUDE.md",...readdirSync(".").filter(f=>f==="LAUNCH_VIDEO_SCRIPT.md"),"docs/SELF_HOST_REVIEW.md",...readdirSync("docs/adr").filter(f=>f.endsWith(".md")).map(f=>"docs/adr/"+f),"docs/CLOUD_PARITY_UPGRADE_PLAN.md"],report.operatorDocs,{dashes,restricted,frameworks});
for (const file of ["scripts/selfhost-e2e.mjs",...readdirSync("selfhost").filter(f=>f.endsWith(".test.mjs")).map(f=>"selfhost/"+f)])
  read(file).split(/\r?\n/).forEach((line,i)=>{
    const {other} = classify(file,line);
    report.tests.nonReservedEmails += other;
    if (other) report.tests.files.push({file,line:i+1,name:"nonReservedEmails",count:other});
  });
report.frameworks = {excluded:report.spaCopy.restricted + report.catalog.restricted + report.operatorDocs.restricted,
  publicUI:report.spaCopy.frameworks,catalog:report.catalog.frameworks,docs:report.operatorDocs.frameworks};
if (process.argv.includes("--copy-report")) {
  report.shipped = {dashes:report.spaCopy.dashes+report.catalog.dashes+report.operatorDocs.dashes,
    frameworkDenied:report.frameworks.excluded};
  report.internal = {dashes:0,files:[]};
  const internal = ["ollama-drafts","claude-design","xai-reviews"].flatMap(name=>{
    const dir = "docs/"+name;
    return existsSync(dir) ? readdirSync(dir).filter(f=>f.endsWith(".md")).map(f=>dir+"/"+f) : [];
  });
  scan([...internal,...readdirSync(".").filter(f=>/^([.]oss-.*|DESIGN_NOTES|GAPS)[.]md$/.test(f))], report.internal, {dashes});
  mkdirSync(".local-review",{recursive:true});
  writeFileSync(".local-review/source-security.json", JSON.stringify({
    schema: migrations, tenantPolicies: tables, forcedRls: tables.length, resourceBlocks:blocks, networkSize,
    workflow: ".github/workflows/selfhost-appsec.yml", permissions: {contents:"read"}, pinned: true, pinnedActions: actions,
  }, null, 2));
  writeFileSync(".local-review/copy-report.json",JSON.stringify(report,null,2));
}
for (const bucket of [report.spaCopy,report.catalog,report.operatorDocs,report.tests])
  assert.deepEqual(bucket.files.filter(hit=>hit.name !== "frameworks"),[]);
console.log("Self-host source checks passed");
