import {readFileSync,readdirSync} from "node:fs";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
export const packageFiles = [
  "LICENSE",
  ...readdirSync("selfhost/migrations").filter(f=>/^\d+-[a-z-]+\.sql$/.test(f)).map(f=>"selfhost/migrations/"+f),
  ...readdirSync("src/selfhost/pages").filter(f=>/^\w+\.tsx$/.test(f)).map(f=>"src/selfhost/pages/"+f),
  ...readdirSync("src/selfhost/components").filter(f=>/^[\w-]+\.tsx?$/.test(f)).map(f=>"src/selfhost/components/"+f),
  "selfhost/migrations/README.md",
  "docs/manifest.json",
  ...readFileSync(".dockerignore", "utf8").split(/\r?\n/).filter(line => /^!docs\/guides\/[a-z-]+\.md$/.test(line)).map(line => line.slice(1)),
  "docs/ARCHIVE_FORMAT.md",
  "docs/SEARCH_AND_DOCS.md",
  // README and guide screenshots. Binary bytes ship unchanged.
  ...readdirSync("docs/screenshots").filter(f=>/^[a-z0-9-]+\.png$/.test(f)).map(f=>"docs/screenshots/"+f),
  "vitest.config.mjs",
  "NOTICE",
  "THIRD_PARTY_NOTICES.txt",
  "LICENSE.md",
  "LICENSE_FAQ.md",

  "CLAUDE.md",
  "DEPLOY_WITH_CLAUDE.md",
  ".env.example",
  "Dockerfile",
  "docker-compose.yml",
  "docker-compose.prod.yml",
  "deploy/caddy/Caddyfile",
  "cisokit-setup",
  "cisokit-setup.ps1",
  "cisokit-doctor",
  "cisokit-doctor.ps1",
  "cisokit-upgrade",
  "cisokit-upgrade.ps1",
  "cisokit-restore-drill",
  "cisokit-restore-drill.ps1",
  "scripts/cisokit-setup.mjs",
  "scripts/cisokit-doctor.mjs",
  "scripts/cisokit-upgrade.mjs",
  "scripts/cisokit-restore-drill.mjs",
  "cisokit-export",
  "cisokit-export.ps1",
  "scripts/cisokit-export.mjs",
  "CONTRIBUTING.md",
  ".dockerignore",
  "tailwind.config.ts",
  "postcss.config.js",
  "scripts/selfhost-check.mjs",
  "scripts/check-dockerignore.mjs",
  "scripts/selfhost-release.mjs",
  "scripts/selfhost-review.mjs",
  "scripts/runtime-sbom.mjs",
  "scripts/review-clean.mjs",
  "scripts/source-digest.mjs",
  "scripts/third-party-notices.mjs",
  "scripts/selfhost-evidence.mjs",
  "scripts/verify-evidence-chain.mjs",
  "scripts/selfhost-e2e.mjs",
  "scripts/envelope-probe.mjs",
  "scripts/configure.sh",
  "scripts/bootstrap.sh",
  "scripts/preflight.sh",
  "scripts/configure.ps1",
  "scripts/restore-local.ps1",
  "scripts/bootstrap.ps1",
  "scripts/preflight.ps1",
  "tooling/selfhost-semgrep.yml",
  "tooling/sast-allowlist.json",
  "tooling/reserved-domains.json",
  "scripts/copy-addresses.mjs",
  ".github/workflows/selfhost-appsec.yml",
  ...readdirSync("deploy/aws")
    .filter((n) => /\.tf$/.test(n))
    .map((n) => "deploy/aws/" + n),
  "deploy/aws/.terraform.lock.hcl",
  "deploy/aws/review.tftest.hcl",
  "docs/adr/0001-tenant-collection.md",
  "docs/adr/README.md",
  "docs/adr/0002-envelope.md",
  "docs/adr/0003-tenant.md",
  "docs/adr/0004-search.md",
  "docs/adr/0005-sessions.md",
  "docs/adr/0006-archives.md",
  "docs/adr/0007-shared.md",
  "docs/adr/0008-collectors.md",
  "docs/adr/0009-release.md",
  ...[
    "README",
    "INTEGRATIONS",
    "ACCESS_MATRIX",
    "DATA_MODEL",
    "ADMIN_GUIDE",
    "ASSURANCE",
    "WORKSPACE",
    "CLOUD_PARITY_UPGRADE_PLAN",
    "BACKUP_AND_DR",
    "BYOK",
    "GRC_INVENTORY",
    "EMAIL_SETUP",
    "EVIDENCE-INTEGRITY",
    "HARDENING",
    "MANAGED_HOSTING",
    "OKTA_SETUP",
    "RUNBOOK",
    "SELF_HOSTING",
    "SELF_HOST_REVIEW",
    "SSO_SETUP",
    "TERRAFORM",
    "THREAT_MODEL",
    "UPGRADE",
  ].map((n) => "docs/" + n + ".md"),
  ...readFileSync(".dockerignore", "utf8")
    .split(/\r?\n/)
    .filter((line) => /^!src\/[\w./-]+$/.test(line))
    .map((line) => line.slice(1)),
  ...readdirSync("src/selfhost").filter(n => /^[\w.-]+\.(tsx|ts|css)$/.test(n)).map(n => "src/selfhost/" + n),
  ...readdirSync("public/fonts")
    .filter((n) => /^[\w.-]+\.(woff2?|txt)$/i.test(n))
    .map((n) => "public/fonts/" + n),
  ...readdirSync("selfhost")
    .filter((n) => /^[\w.-]+\.(mjs|mts|json|sh|sql|html)$/.test(n))
    .map((n) => "selfhost/" + n),
  ...readdirSync("selfhost/frameworks").filter((n) => /^[\w.-]+\.mjs$/.test(n)).map((n) => "selfhost/frameworks/" + n),
  // Feature modules under selfhost/uplift/<feature>/ ship with the server and the browser build.
  ...readdirSync("selfhost/uplift", { recursive: true }).map((n) => String(n).replaceAll("\\", "/"))
    .filter((n) => /^[\w-]+\/[\w.-]+\.(mjs|mts)$/.test(n) && !n.includes(".test.")).map((n) => "selfhost/uplift/" + n),
  ...readdirSync("src/selfhost/uplift", { recursive: true }).map((n) => String(n).replaceAll("\\", "/"))
    .filter((n) => /^[\w-]+\/[\w.-]+\.(tsx|ts|css)$/.test(n)).map((n) => "src/selfhost/uplift/" + n),

  "package.json","package-lock.json","tsconfig.json","README.md","docs/ARCHITECTURE.md","SECURITY.md",
  "src/hooks/use-risk-register.d.ts",
];
// Windows checkouts can contain CRLF. Ship exactly the bytes the Unix shell will run.
export const shellWrapper = file => file.endsWith(".sh") || /^cisokit-(setup|doctor|upgrade|restore-drill)$/.test(file);
export function packageBytes(file, root=".") {
  const bytes = readFileSync(root+"/"+file);
  return shellWrapper(file) ? Buffer.from(bytes.toString("utf8").replaceAll("\r\n","\n")) : bytes;
}
export function sourceDigest(root=".") {
  const hash = createHash("sha256");
  for (const file of [...new Set(packageFiles)].sort()) {
    const bytes = packageBytes(file,root);
    hash.update(file+"\0"+bytes.length+"\0").update(bytes);
  }
  return "sha256:"+hash.digest("hex");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(sourceDigest());
