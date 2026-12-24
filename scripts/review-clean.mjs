import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";
import assert from "node:assert/strict";

const root = resolve(".local-review");
assert(!existsSync("STOP") && existsSync("scripts/selfhost-review.mjs"));
assert(lstatSync(root).isDirectory() && !lstatSync(root).isSymbolicLink());
function inspect(path) {
  const stat = lstatSync(path);
  assert(!stat.isSymbolicLink(), "Review cleanup refuses symbolic links");
  if (stat.isDirectory()) for (const name of readdirSync(path)) inspect(resolve(path, name));
}
// This directory is exclusively for generated review artifacts. Keep the offline scanner cache.
export const keep = new Set(["review-run.json","evidence-index.json","dogfood.json","e2e-flows.json","unit.json","copy-report.json",
  "source-security.json","semgrep.json","terraform-validate.log","terraform-test.log","restore-drill.json",
  "identity-selection.json","config-check.json","built-image.txt","media","trivy-cache","release-manifest.json","runtime.cdx.json","full.cdx.json"]);
for (const name of readdirSync(root)) assert(!lstatSync(resolve(root,name)).isSymbolicLink());
const obsolete = readdirSync(root).filter(name=>!keep.has(name));
for (const name of obsolete) {
  const path = resolve(root,name);
  assert(dirname(path)===root);
  inspect(path);
}
for (const name of obsolete) {
  assert(!existsSync("STOP"));
  rmSync(resolve(root,name),{recursive:true,maxRetries:3});
}
console.log(JSON.stringify({removed:obsolete.length,kept:readdirSync(root)}));
