import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { classify } from "./copy-addresses.mjs";
import { packageFiles, packageBytes } from "./source-digest.mjs";
import {
  readFileSync,
  mkdirSync,
  cpSync,
  existsSync,
  rmSync,
  lstatSync,
  readdirSync,
} from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
assert(!existsSync("STOP"));
mkdirSync(".local-review", { recursive: true });
const out = process.argv.includes("--review") ? ".local-review/docker-package" : process.argv.includes("--builder") ? ".local-review/builder-package" : ".local-review/release";
assert(!lstatSync(".local-review").isSymbolicLink());
if (existsSync(out)) {
  assert(!lstatSync(out).isSymbolicLink() && existsSync(join(out, "LICENSE")) && existsSync(join(out, "selfhost/model.mjs")));
  rmSync(out, { recursive: true });
}
function copy(file, target = file) {
  const dest = join(out, target);
  mkdirSync(dirname(dest), { recursive: true });
  if (file.endsWith(".sh")) writeFileSync(dest, packageBytes(file), {flag:"wx",mode:0o755});
  else cpSync(file, dest, { errorOnExist: true, force: false });
}
const excludedPrefixes = ["docs/claude-design", "docs/design", "docs/xai-reviews", "docs/ollama-drafts",
  ".local-review", "iterations/", "tooling/fixture-", "GAPS.md", "DESIGN_NOTES.md", "LAUNCH_VIDEO_SCRIPT.md", "BUILD_SUMMARY.md", ".oss-"];
const files = [...new Set(packageFiles)].sort().map(path => {
  assert(!path.includes("..") && !excludedPrefixes.some(prefix => path.startsWith(prefix)));
  copy(path);
  return {path, sha256:createHash("sha256").update(readFileSync(join(out,path))).digest("hex")};
});
assert(readFileSync(join(out, "Dockerfile")).equals(readFileSync("Dockerfile")), "Packaged Dockerfile differs from source");
for (const file of readdirSync(out, { recursive: true, withFileTypes: true })) {
  if (!file.isFile()) continue;
  const path = join(file.parentPath, file.name);
  if (
    /^(?:\.env(?:\..*)?|.*\.(?:pem|key|pfx|tfstate|tfvars))$/i.test(file.name) &&
    file.name !== ".env.example"
  )
    throw Error("Unexpected configuration file");
  if (/\.woff2?$/i.test(file.name)) continue;
  const body = readFileSync(path, "utf8");
  if (
    /[a-z0-9]{20}\.supabase\.co|service[.]role[.]key/i.test(
      body,
    ) || classify(file.name,body).other
  )
    throw Error("Review boundary: " + file.name);
}
writeFileSync(".local-review/release-manifest.json", JSON.stringify({files, excludedPrefixes}, null, 2));
console.log(out);
