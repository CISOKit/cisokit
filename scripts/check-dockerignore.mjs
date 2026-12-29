// Fails when .dockerignore keeps a file out of the Docker build context that the
// self-hosted image build needs. The Docker build only sees the filtered context,
// so a missing allowlist entry breaks "docker compose build" even though a plain
// checkout builds fine.
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, mkdtempSync, rmSync, rmdirSync, copyFileSync, symlinkSync } from "node:fs";
import { join, dirname, resolve, posix } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const SKIP_TOP = new Set([".git", "node_modules", "dist-selfhost", ".local-review"]);

function globToRegExp(pattern) {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*") {
      if (pattern[i + 1] === "*") {
        i++;
        if (pattern[i + 1] === "/") { i++; re += "(?:.*/)?"; }
        else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else if (".+^${}()|[]\\".includes(c)) re += "\\" + c;
    else re += c;
  }
  return new RegExp("^" + re + "$");
}

export function parseDockerignore(text) {
  return text.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && line !== ".")
    .map((line) => {
      let include = false;
      if (line.startsWith("!")) { include = true; line = line.slice(1).trim(); }
      line = line.replace(/^\/+/, "").replace(/\/+$/, "");
      return { include, re: globToRegExp(line) };
    });
}

// Docker applies the last rule that matches the path or one of its parent directories.
export function inContext(rules, path) {
  let included = true;
  const parts = path.split("/");
  for (const rule of rules) {
    for (let k = 1; k <= parts.length; k++) {
      if (rule.re.test(parts.slice(0, k).join("/"))) { included = rule.include; break; }
    }
  }
  return included;
}

function walk(dir, prefix = "") {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (!prefix && SKIP_TOP.has(name)) continue;
    const rel = prefix ? prefix + "/" + name : name;
    if (statSync(join(dir, name)).isDirectory()) out.push(...walk(join(dir, name), rel));
    else out.push(rel);
  }
  return out;
}

export function contextFiles(root) {
  const rules = parseDockerignore(readFileSync(join(root, ".dockerignore"), "utf8"));
  return walk(root).filter((file) => inContext(rules, file)).sort();
}

// Sources named by COPY/ADD instructions that read from the build context.
export function dockerfileSources(text) {
  const sources = [];
  for (const raw of text.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^(COPY|ADD)\s+(.*)$/i.exec(line);
    if (!m) continue;
    let rest = m[2];
    let fromStage = false;
    rest = rest.replace(/--(\S+)\s*/g, (_, flag) => { if (/^from=/i.test(flag)) fromStage = true; return ""; });
    if (fromStage || rest.startsWith("[")) continue;
    const parts = rest.trim().split(/\s+/);
    sources.push(...parts.slice(0, -1));
  }
  return sources;
}

function globMatches(pattern, file) {
  return globToRegExp(pattern.replace(/^\.\//, "").replace(/\/+$/, "")).test(file);
}

function relativeImports(source) {
  const specs = new Set();
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'](\.{1,2}\/[^"']+)["']/g;
  for (const [, spec] of source.matchAll(re)) specs.add(spec.split("?")[0]);
  return [...specs];
}

function resolveImport(fromFile, spec, present) {
  const base = posix.normalize(posix.join(posix.dirname(fromFile), spec));
  const candidates = [base, base + ".ts", base + ".tsx", base + ".mts", base + ".js",
    base + "/index.ts", base + "/index.tsx", base + "/index.mjs", base + "/index.js"];
  if (/\.js$/.test(base)) candidates.push(base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"));
  return candidates.some((c) => present.has(c)) ? null : base;
}

export function missingFromContext(root, present) {
  const missing = [];
  const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8");
  for (const src of dockerfileSources(dockerfile)) {
    const clean = src.replace(/^\.\//, "").replace(/\/+$/, "");
    const hit = clean.includes("*") || clean.includes("?")
      ? [...present].some((f) => globMatches(clean, f))
      : present.has(clean) || [...present].some((f) => f.startsWith(clean + "/"));
    if (!hit) missing.push("Dockerfile copies " + src + ", which .dockerignore leaves out of the build context");
  }
  for (const file of present) {
    if (!/\.(mjs|js|mts|ts|tsx|jsx)$/.test(file) || /\.test\./.test(file)) continue;
    if (!/^(selfhost|src)\//.test(file) && !/^[^/]+\.(mjs|js|ts)$/.test(file)) continue;
    const source = readFileSync(join(root, file), "utf8");
    for (const spec of relativeImports(source)) {
      const unresolved = resolveImport(file, spec, present);
      if (unresolved && existsSync(join(root, unresolved)) || unresolved && [".ts", ".tsx", ".mts"].some((e) => existsSync(join(root, unresolved + e))))
        missing.push(file + " imports " + spec + ", which .dockerignore leaves out of the build context");
    }
  }
  return missing;
}

export function checkDockerContext(root = process.cwd(), { build = true } = {}) {
  root = resolve(root);
  const present = new Set(contextFiles(root));
  const problems = missingFromContext(root, present);
  if (problems.length) return { ok: false, problems, output: "" };
  if (!build) return { ok: true, problems, output: "" };
  const dir = mkdtempSync(join(tmpdir(), "cisokit-dockerignore-"));
  try {
    for (const file of present) {
      const dest = join(dir, file);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(join(root, file), dest);
    }
    const modules = join(root, "node_modules");
    if (!existsSync(modules)) return { ok: false, problems: ["node_modules is missing; run npm ci first"], output: "" };
    symlinkSync(modules, join(dir, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    // Same command as "npm run build:selfhost", run through node directly.
    const vite = join(modules, "vite", "bin", "vite.js");
    const run = spawnSync(process.execPath, [vite, "build", "--config", "selfhost/vite.config.mjs"], { cwd: dir, encoding: "utf8" });
    const output = (run.stdout || "") + (run.stderr || "");
    if (run.status !== 0) return { ok: false, problems: ["npm run build:selfhost failed on the source filtered by .dockerignore"], output };
    return { ok: true, problems: [], output };
  } finally {
    // Remove the link itself first so the real node_modules is never touched.
    try { rmSync(join(dir, "node_modules"), { recursive: process.platform !== "win32", force: true }); } catch {}
    try { if (existsSync(join(dir, "node_modules"))) rmdirSync(join(dir, "node_modules")); } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.argv.find((a) => a.startsWith("--root="))?.slice(7) || process.cwd();
  const result = checkDockerContext(root, { build: !process.argv.includes("--no-build") });
  if (!result.ok) {
    for (const p of result.problems) console.error("dockerignore check: " + p);
    if (result.output) console.error(result.output);
    process.exit(1);
  }
  console.log("Docker context check passed: every file the self-hosted image build needs is allowed by .dockerignore");
}
