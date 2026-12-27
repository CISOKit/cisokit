import {spawnSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {existsSync,lstatSync,mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {sourceDigest} from "./source-digest.mjs";

const dir=".local-review/";
if (existsSync("STOP")) process.exit(1);
mkdirSync(dir,{recursive:true});
const review={sourceDigest:sourceDigest(),steps:[]};
// Concurrent builds of identical source can still have distinct image IDs.
const tag = "review-" + review.sourceDigest.slice(7,19) + "-" + randomUUID();
import {releaseInventory} from "./copy-addresses.mjs";
function step(name,command,args,capture,optional=false) {
  if (existsSync("STOP")) throw Error("STOP");
  const start=Date.now();
  const cwd=["browser","build"].includes(name) ? resolve(dir+"docker-package") : process.cwd();
  const run=spawnSync(command,args,{cwd,encoding:"utf8",windowsHide:true,timeout:600000,
    stdio:["ignore",capture?"pipe":"inherit","inherit"],maxBuffer:16000000,
    env:{...process.env,REVIEW_IMAGE_TAG:tag,CHECKPOINT_DISABLE:"1",AWS_EC2_METADATA_DISABLED:"true"}});
  if (optional && run.error?.code==="ENOENT") return "unavailable";
  if (optional && command==="docker" && args[0]==="image" && args[1]==="inspect" && run.status===1)
    return "unavailable";
  const exit=run.status ?? 1;
  review.steps.push({name,exit,seconds:(Date.now()-start)/1000});
  if (exit) {process.exitCode=exit;throw Error("Review failed at "+name);}
  if (capture) {
    let output = run.stdout;
    if (name === "sbom-full" || name === "sbom-runtime") {
      const {inventory,contactsStripped} = releaseInventory(JSON.parse(output));
      review.contactsStripped = (review.contactsStripped ?? 0) + contactsStripped;
      output = JSON.stringify(inventory, null, 2);
    }
    writeFileSync(dir+capture,output);
  }
  return run.stdout?.trim();
}
const node=(name,...args)=>step(name,process.execPath,args);
try {
  review.clean=JSON.parse(step("clean",process.execPath,["scripts/review-clean.mjs"],"clean.json"));
  node("web-syntax","--check","selfhost/web.mjs");
  node("package","scripts/selfhost-release.mjs","--review");
  if (sourceDigest(dir+"docker-package")!==review.sourceDigest) throw Error("Source changed during packaging");
  node("source","scripts/selfhost-check.mjs","--copy-report");
  const npm = process.env.npm_execpath;
  if (!npm || !/npm-cli\.js$/.test(npm)) throw Error("Use npm run review:docker");
  // npm treats a junction as a workspace and traverses unrelated development dependencies.
  // The runtime inventory is still matched against the installed image.
  const inventoryArgs = lstatSync("node_modules").isSymbolicLink() ? ["--package-lock-only"] : [];
  step("sbom-full",process.execPath,[npm,"sbom","--offline",...inventoryArgs,"--sbom-format","cyclonedx"],"full.cdx.json");
  node("unit","node_modules/vitest/vitest.mjs","run","--config","selfhost/tests.config.mjs","--maxWorkers=4","--reporter=json","--outputFile="+dir+"unit.json");
  step("format","terraform",["-chdir=deploy/aws","fmt","-check"]);
  for (const command of ["validate","test"])
    step(command,"terraform",["-chdir=deploy/aws",command,"-no-color"],"terraform-"+command+".log");
  step("semgrep","docker",["run","--rm","--pull=never","--network","none","-v",resolve(dir+"docker-package")+":/src:ro",
    "--entrypoint","semgrep","semgrep/semgrep@sha256:4372a1de903521f9f10f877b6caf15d150d17e1ca592582682c8d02b77cbd4f6",
    "scan","--disable-version-check","--metrics","off","--error","--json","--config","/src/tooling/selfhost-semgrep.yml","/src/selfhost","/src/src"],"semgrep.json");
  step("build","docker",["compose","build","--build-arg","SOURCE_DIGEST="+review.sourceDigest,"api"]);
  review.imageId=step("image","docker",["image","inspect","--format","{{.Id}}","cisokit-review:"+tag],"built-image.txt");
  // The scratch runtime contains no shell. Use its pinned build stage for operator scripts.
  const shellImage=readFileSync(dir+"docker-package/Dockerfile","utf8")
    .match(/^FROM (node:[\w.-]+@sha256:[a-f0-9]{64}) AS node-runtime\r?$/m)[1];
  step("shParse","docker",["run","--rm","--pull=never","--network","none","--read-only","--user","1000:1000",
    "-v",resolve(dir+"docker-package")+":/src:ro","--entrypoint","sh",shellImage,
    "-ec","for f in /src/scripts/*.sh /src/selfhost/*.sh; do sh -n \"$f\"; done"]);
  // Exercise the sourced shell configuration in an isolated filesystem with synthetic input.
  step("shConfigure","docker",["run","--rm","--pull=never","--network","none","--read-only",
    "--cap-drop","ALL","--security-opt","no-new-privileges","--tmpfs","/app/.local-review:rw,noexec,nosuid,nodev,uid=1000,gid=1000,mode=0700",
    "--user","1000:1000","-w","/app","-v",resolve(dir+"docker-package/selfhost")+":/app/selfhost:ro",
    "-v",resolve(dir+"docker-package/scripts")+":/scripts:ro","--entrypoint","sh",shellImage,
    "-ec",`
      ADMIN_HASH=$(node --input-type=module -e 'import {encode} from "./selfhost/operator.mjs"; console.log(await encode(crypto.randomUUID()))')
      export ADMIN_HASH
      set -- local
      . /scripts/configure.sh
      test -s .local-review/identity-selection.json
      node selfhost/config-check.mjs
      if cisokit_configure local oidc 2>/dev/null; then exit 1; fi
      if cisokit_configure unknown 2>/dev/null; then exit 1; fi
      export PUBLIC_ORIGIN=https://review.example.test SSO_DOMAIN=example.test SSO_JIT=false
      export OIDC_CLIENT_ID=review
      OIDC_CLIENT_SECRET=$(node -p 'crypto.randomUUID()')
      export OIDC_CLIENT_SECRET
      if cisokit_configure google_workspace oidc 2>/dev/null; then exit 1; fi
      test -z "$SSO_PROVIDER"
      SCIM_TOKEN_HASH=$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')
      export SCIM_TOKEN_HASH SCIM_SOURCE_CIDRS=192.0.2.0/28
      cisokit_configure google_workspace oidc
      node selfhost/config-check.mjs
      unset SCIM_SOURCE_CIDRS
      if node selfhost/config-check.mjs 2>/dev/null; then exit 1; fi
    `]);
  review.scans={shParse:"pass",shConfigure:"pass"};
  // Prefer native tools, then pinned, already cached images. Never pull during review.
  const root = dir+"docker-package/";
  const workflow=root+".github/workflows/selfhost-appsec.yml";
  for (const [name,args,image] of [
    ["shellcheck",["-S","warning",...["preflight","configure","bootstrap"].map(file=>root+"scripts/"+file+".sh"),root+"selfhost/postgres.sh"],
      "koalaman/shellcheck@sha256:c9a9cafadb136460fb5a362f6d111427486be1762adb3493d80a56a53c1cc00f"],
    ["hadolint",["--failure-threshold","warning",root+"Dockerfile"],
      "hadolint/hadolint@sha256:fcfb13bca1f605f3eb57d6afe57feb3451d1d4cbdfee1d3bdeeb3e7275b0f569"],
    ["actionlint",[workflow],"rhysd/actionlint@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667"],
    ["zizmor",["--offline","--min-severity","high",root+".github/workflows/selfhost-appsec.yml"]]
  ]) {
    review.scans[name]="failed";
    if (step(name,name,args,undefined,true)==="unavailable") {
      if (!image || step(name+"-cache","docker",["image","inspect","--format","{{.Id}}",image],undefined,true)==="unavailable") {
        review.scans[name]="unavailable";
        continue;
      }
      step(name,"docker",["run","--rm","--pull=never","--network","none","--read-only","--cap-drop","ALL",
        "-v",resolve(root)+":/src:ro",image,...(name==="hadolint"?["hadolint"]:[]),
        ...args.map(arg=>arg.replace(root,"/src/"))]);
    }
    review.scans[name]="pass";
  }
  step("sbom-runtime","docker",["run","--rm","--pull=never","--network","none","--read-only",
    "-v",resolve(dir+"full.cdx.json")+":/full.cdx.json:ro",
    "-v",resolve(dir+"docker-package/scripts/runtime-sbom.mjs")+":/runtime-sbom.mjs:ro",
    "--entrypoint","node",review.imageId,"/runtime-sbom.mjs"],"runtime.cdx.json");
  const scanner="aquasec/trivy@sha256:91bcccab7cb503127b0d792db7c652c4e556c9ff30eeb0908b6ae1980d7727ad";
  if (existsSync(dir+"trivy-cache/db/trivy.db")) {
    step("image-save","docker",["save","-o",dir+"image.tar",review.imageId]);
    step("image-scan","docker",["run","--rm","--pull=never","--network","none",
      "-v",resolve(dir+"image.tar")+":/image.tar:ro","-v",resolve(dir+"trivy-cache")+":/cache",
      scanner,"image","--cache-dir","/cache","--input","/image.tar","--skip-db-update","--skip-java-db-update",
      "--offline-scan","--scanners","vuln","--severity","HIGH,CRITICAL","--exit-code","1","--format","json"],"image-scan.json");
    review.imageScan={status:"passed",high:0,critical:0};
  } else {
    review.imageScan={status:"unavailable",reason:"No offline vulnerability database in .local-review/trivy-cache/db"};
    console.warn(review.imageScan.reason);
  }
  node("browser","scripts/selfhost-e2e.mjs");
  writeFileSync(dir+"review-run.json",JSON.stringify(review,null,2));
  node("evidence","scripts/selfhost-evidence.mjs");
} finally {
  writeFileSync(dir+"review-run.json",JSON.stringify(review,null,2));
}
