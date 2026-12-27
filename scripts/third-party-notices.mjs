// Builds THIRD_PARTY_NOTICES.txt from what each distributed artifact ships, not only from the lockfile.
//   API image: production dependencies from package-lock.json (npm ci --omit=dev).
//   Browser bundle: every package reachable from a bare import in src/ (Vite bundles these even when they are
//   devDependencies; the dependency section makes no legal difference, only whether the code ships).
//   Fonts and the container base are listed from fixed entries below.
// Usage: node scripts/third-party-notices.mjs          writes the file (needs node_modules for license texts)
//        node scripts/third-party-notices.mjs --check  fails when the committed component list is stale
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";

export const OUTPUT = "THIRD_PARTY_NOTICES.txt";

export const FONTS = [
  { name: "Instrument Sans", license: "OFL-1.1", url: "https://github.com/Instrument/instrument-sans", files: /^instrument-sans-/ },
  { name: "Instrument Serif", license: "OFL-1.1", url: "https://github.com/Instrument/instrument-serif", files: /^instrument-serif-/ },
  { name: "IBM Plex Mono", license: "OFL-1.1", url: "https://github.com/IBM/plex", files: /^ibm-plex-mono-/ },
];

export const CONTAINER = [
  { name: "Node.js runtime (node binary from the pinned node:24-alpine image)", license: "MIT, plus the bundled component licenses listed in the Node.js LICENSE file", url: "https://github.com/nodejs/node/blob/main/LICENSE" },
  { name: "musl libc dynamic loader", license: "MIT", url: "https://musl.libc.org/" },
  { name: "libstdc++ and libgcc_s runtime libraries", license: "GPL-3.0-or-later WITH GCC-exception-3.1", url: "https://gcc.gnu.org/onlinedocs/libstdc++/manual/license.html" },
  { name: "CA certificate bundle (ca-certificates)", license: "MPL-2.0", url: "https://wiki.mozilla.org/CA/Included_Certificates" },
];

const lock = (root) => JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
const nameOf = (path) => path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);

function sourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(path, out);
    else if (/\.(tsx?|mjs|css)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(path);
  }
  return out;
}

/** Bare package names imported by the browser source. */
export function browserRoots(root = ".") {
  const names = new Set();
  const pattern = /(?:from\s+|import\s*\(\s*|import\s+|@import\s+)["']([^"'./][^"']*)["']/g;
  for (const file of sourceFiles(join(root, "src"))) {
    for (const [, spec] of readFileSync(file, "utf8").matchAll(pattern)) {
      if (spec.startsWith("@/") || spec.startsWith("node:")) continue;
      const parts = spec.split("/");
      names.add(spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]);
    }
  }
  return [...names].sort();
}

/** Lockfile paths of shipped packages, with the artifacts each ships in. */
export function shippedPackages(root = ".") {
  const { packages } = lock(root);
  const shipped = new Map();
  const add = (path, artifact) => {
    if (!shipped.has(path)) shipped.set(path, new Set());
    shipped.get(path).add(artifact);
  };
  for (const [path, meta] of Object.entries(packages)) if (path && !meta.dev) add(path, "api image");
  const resolve = (from, dep) => {
    for (let base = from; ; ) {
      const candidate = (base ? base + "/" : "") + "node_modules/" + dep;
      if (packages[candidate]) return candidate;
      if (!base) return null;
      const cut = base.lastIndexOf("/node_modules/");
      base = cut < 0 ? "" : base.slice(0, cut);
    }
  };
  // Tailwind emits its base styles into the shipped CSS. Its build-time dependencies do not ship.
  if (packages["node_modules/tailwindcss"]) add("node_modules/tailwindcss", "browser bundle");
  const queue = browserRoots(root).map((name) => resolve("", name)).filter(Boolean);
  const seen = new Set();
  while (queue.length) {
    const path = queue.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    add(path, "browser bundle");
    const meta = packages[path];
    for (const dep of Object.keys({ ...meta.dependencies, ...meta.optionalDependencies })) {
      const next = resolve(path, dep);
      if (next) queue.push(next);
    }
  }
  return [...shipped].map(([path, artifacts]) => ({
    path,
    name: nameOf(path),
    version: packages[path].version,
    license: packages[path].license || "UNKNOWN",
    artifacts: [...artifacts].sort(),
  })).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** One line per component. The --check mode compares exactly these lines. */
export function componentLines(root = ".") {
  const fonts = readdirSync(join(root, "public/fonts"));
  return [
    ...shippedPackages(root).map((p) => `- ${p.name} ${p.version} (${p.license}) [${p.artifacts.join(", ")}]`),
    ...FONTS.filter((f) => fonts.some((n) => f.files.test(n))).map((f) => `- font: ${f.name} (${f.license}) [browser bundle] ${f.url}`),
    ...CONTAINER.map((c) => `- container: ${c.name} (${c.license}) [api image] ${c.url}`),
  ];
}

// Omit author contact metadata only on copyright lines with a named holder.
const dashes = new RegExp("[" + String.fromCharCode(0x2012) + "-" + String.fromCharCode(0x2015) + "]", "g");
const crlf = String.fromCharCode(13, 10), lf = String.fromCharCode(10);
const plain = (text) => text.replaceAll(crlf, lf).replace(dashes, "-").trim();
const attribution = (text) => text.replace(/^(Copyright[^\n]*?[a-z]\.?) +(?:<[\w.+-]+@[\w.-]+\.[a-z]{2,}>?|\([\w.+-]+@[\w.-]+\.[a-z]{2,}\)|[\w.+-]+@[\w.-]+\.[a-z]{2,})(?= |$)/gim, "$1")
  .trim();

function noticeFiles(dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir).filter((n) => /^(licen[cs]e|copying|notice)([.-].*)?$/i.test(n)).sort()
    .map((n) => ({ file: n, text: plain(readFileSync(join(dir, n), "utf8")) }));
}

export function render(root = ".") {
  const lines = componentLines(root);
  const texts = new Map();
  const missing = [];
  for (const p of shippedPackages(root)) {
    const files = noticeFiles(join(root, p.path));
    if (!files.length) missing.push(p.name + " " + p.version);
    for (const { file, text } of files) {
      const id = createHash("sha256").update(text).digest("hex");
      if (!texts.has(id)) texts.set(id, { text, users: [] });
      texts.get(id).users.push(posix.join(p.name + "@" + p.version, file));
    }
  }
  return [
    "THIRD-PARTY NOTICES",
    "",
    "CISOKit Self-Hosted Edition includes the third-party components below. Each stays under its own license.",
    "Generated by scripts/third-party-notices.mjs for the source package, the browser bundle and the API container",
    "image. An SBOM (sbom.cdx.json) is inventory evidence, not proof of license compliance. Upstream texts are",
    "shown with plain hyphens and without author email addresses on copyright lines.",
    "",
    "Components",
    "==========",
    "",
    ...lines,
    "",
    "Fonts are licensed under the SIL Open Font License 1.1 (https://openfontlicense.org/).",
    "Container base components are copied from the pinned node:24-alpine image named in the Dockerfile. Their full",
    "license texts are published at the URLs above and in that image.",
    ...(missing.length ? ["", "No license file was found in the installed package for: " + missing.join(", ") + ".",
      "See the license field above and the package's upstream repository."] : []),
    "",
    "License and notice texts",
    "========================",
    ...[...texts.values()].flatMap(({ text, users }) => ["", "-".repeat(72), "Applies to: " + users.join(", "), "", attribution(text)]),
    "",
  ].join("\n");
}

/** Component lines recorded in the committed file. */
export function recordedLines(root = ".") {
  const body = readFileSync(join(root, OUTPUT), "utf8").replaceAll("\r\n", "\n");
  const start = body.indexOf("Components\n==========\n");
  const end = body.indexOf("\nFonts are licensed");
  return body.slice(start, end).split("\n").filter((l) => l.startsWith("- "));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--check")) {
    const expected = componentLines().join("\n"), actual = recordedLines().join("\n");
    if (expected !== actual) {
      console.error(OUTPUT + " is stale. Run node scripts/third-party-notices.mjs and review the result.");
      process.exit(1);
    }
    console.log(OUTPUT + " lists every shipped component.");
  } else {
    writeFileSync(OUTPUT, render());
    console.log("Wrote " + OUTPUT);
  }
}
