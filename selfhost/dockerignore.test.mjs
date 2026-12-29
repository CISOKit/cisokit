import { expect, it } from "vitest";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { contextFiles, missingFromContext, parseDockerignore, inContext, checkDockerContext } from "../scripts/check-dockerignore.mjs";

it("matches Docker ignore rules, including allow entries under a deny-all rule", () => {
  const rules = parseDockerignore("**\n!src/components/ui/*.tsx\n**/*.test.*\n");
  expect(inContext(rules, "src/components/ui/RecordOrder.tsx")).toBe(true);
  expect(inContext(rules, "src/components/ui/RecordOrder.test.tsx")).toBe(false);
  expect(inContext(rules, "README.md")).toBe(false);
});

it("keeps every file the self-hosted image build needs in the Docker build context", () => {
  const present = new Set(contextFiles("."));
  expect(present.has("src/components/ui/RecordOrder.tsx")).toBe(true);
  expect(missingFromContext(".", present)).toEqual([]);
});

it("fails the Docker context check when an imported file is left out of .dockerignore", () => {
  const dir = mkdtempSync(join(tmpdir(), "cisokit-dockerignore-test-"));
  try {
    for (const file of [...contextFiles("."), ".dockerignore", "Dockerfile", "src/components/ui/RecordOrder.tsx"]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      cpSync(file, join(dir, file));
    }
    const ignore = readFileSync(".dockerignore", "utf8").split(/\r?\n/)
      .filter((line) => line.trim() !== "!src/components/ui/RecordOrder.tsx").join("\n");
    writeFileSync(join(dir, ".dockerignore"), ignore);
    const result = checkDockerContext(dir, { build: false });
    expect(result.ok).toBe(false);
    expect(result.problems.join("\n")).toContain("RecordOrder");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);

it("builds the self-hosted app from a copy filtered by .dockerignore", () => {
  const result = checkDockerContext(".");
  if (!result.ok) console.error(result.problems.join("\n") + "\n" + result.output);
  expect(result.ok).toBe(true);
}, 180000);
