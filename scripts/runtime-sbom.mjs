// Run read-only inside the reviewed image. npm --omit=dev can drop shared dependencies.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const bom = JSON.parse(readFileSync("/full.cdx.json", "utf8"));
assert.equal(bom.bomFormat, "CycloneDX");
const installed = new Set();
function inventory(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    assert(entry.isDirectory(), "Unexpected package entry");
    const path = join(dir, entry.name);
    if (entry.name.startsWith("@")) {
      inventory(path);
      continue;
    }
    const { name, version } = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
    installed.add(name + "@" + version);
    inventory(join(path, "node_modules"));
  }
}
inventory("/app/node_modules");
assert(installed.size > 0);
const root = bom.metadata.component["bom-ref"];
bom.components = bom.components.filter(c => installed.has(c["bom-ref"]));
assert.deepEqual(new Set(bom.components.map(c => c["bom-ref"])), installed, "Runtime inventory differs from full SBOM");
bom.dependencies = bom.dependencies.filter(d => d.ref === root || installed.has(d.ref))
  .map(d => ({...d, dependsOn:d.dependsOn.filter(ref => installed.has(ref))}));
assert.deepEqual(new Set(bom.dependencies.map(d => d.ref)), new Set([root, ...installed]));
bom.serialNumber = "urn:uuid:" + randomUUID();
process.stdout.write(JSON.stringify(bom, null, 2));
