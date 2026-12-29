import { parseArgs, parseEnv } from "node:util";
import { randomBytes } from "node:crypto";
import { openSync, closeSync, writeFileSync, chmodSync, existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { encode } from "../selfhost/operator.mjs";
import { checkConfig } from "../selfhost/config-check.mjs";
import { createServer } from "node:net";
import { validateKeyId, keyLabel } from "../selfhost/key-ids.mjs";
const names = ["target","domain","tls","sso","sso-domain","siem-mode","siem-url","backup-schedule","key-mode","kms-key-id","aws-region","evidence-bucket","evidence-kms-key-id","out"];
const options = Object.fromEntries(names.map(n => [n,{type:"string"}]));
for (const n of ["non-interactive","force","skip-preflight","json","help","rotate-backup-passphrase"]) options[n] = {type:"boolean"};
try {
  if (existsSync("STOP")) throw Error("STOP file present");
  const {values:v} = parseArgs({options});
  if (v.help) { console.log("Usage: cisokit-setup [--target docker-local|docker-prod|aws-terraform] [--domain NAME] [--tls caddy|internal-proxy|none] [--sso none|okta|entra|google] [--sso-domain NAME] [--siem-mode off|stdout|webhook|both] [--siem-url URL] [--backup-schedule hourly|daily|weekly] [--key-mode local|kms] [--kms-key-id KEY_ARN|ALIAS] [--aws-region REGION] [--evidence-bucket NAME --evidence-kms-key-id KEY_ARN] [--out PATH] [--non-interactive] [--force] [--rotate-backup-passphrase] [--skip-preflight] [--json]\n\nKeys: --key-mode local keeps the generated local key in the protected volume. --key-mode kms (docker-prod only) writes KMS_KEY_ID and AWS_REGION, and with --evidence-bucket also EVIDENCE_BUCKET and the required EVIDENCE_KMS_KEY_ID. A separate evidence key needs S3 evidence storage; the bundled local store has no server side encryption. The API and worker both receive these settings and need AWS credentials from the host environment or a workload role. Ids are key ARNs, alias ARNs, key ids or alias/name. Setup never asks for key bytes. See docs/BYOK.md."); process.exit(0); }
  const defaults = {target:"docker-local",domain:"127.0.0.1",tls:"none",sso:"none","siem-mode":"off","backup-schedule":"daily","key-mode":"local",out:".env"};
  const choices = {target:["docker-local","docker-prod","aws-terraform"],tls:["caddy","internal-proxy","none"],sso:["none","okta","entra","google"],"siem-mode":["off","stdout","webhook","both"],"backup-schedule":["hourly","daily","weekly"],"key-mode":["local","kms"]};
  if (!v["non-interactive"]) {
    const rl = createInterface({input:process.stdin,output:process.stderr});
    console.error("Press Enter for the value in parentheses. For a local workspace, keep the defaults. For production, enter your domain and choose TLS. Use a private output path outside the checkout.");
    try { for (const n of ["target","domain","tls","sso","sso-domain","siem-mode","siem-url","backup-schedule","key-mode","kms-key-id","aws-region","evidence-bucket","evidence-kms-key-id","out"]) if (!v[n] && !(n === "sso-domain" && (v.sso || defaults.sso) === "none") && !(n === "siem-url" && !["webhook","both"].includes(v["siem-mode"] || defaults["siem-mode"])) && !((n.endsWith("kms-key-id") || n === "aws-region" || n === "evidence-bucket") && (v["key-mode"] || defaults["key-mode"]) !== "kms") && !(n === "evidence-kms-key-id" && !v["evidence-bucket"])) v[n] = (await rl.question(`${n}${choices[n] ? " [" + choices[n].join("|") + "]" : ""}${defaults[n] ? " (" + defaults[n] + ")" : ""}: `)).trim() || defaults[n]; } finally { rl.close(); }
  }
  for (const [k,val] of Object.entries(defaults)) v[k] ||= val;
  for (const [k,allowed] of Object.entries(choices)) if (!allowed.includes(v[k])) throw Error("Choose --" + k + " from " + allowed.join(", ") + ".");
  const byok = keyChoice(v);
  const local = v.target === "docker-local" && v.tls === "none";
  const port = Number(process.env.REVIEW_PORT || 8080);
  if (local && (!Number.isInteger(port) || port < 1 || port > 65535)) throw Error("Set REVIEW_PORT to a number from 1 to 65535.");
  if (v.target !== "docker-local" && ["127.0.0.1","localhost"].includes(v.domain)) throw Error("Set --domain to your production host name and choose --tls caddy or internal-proxy.");
  if (!/^(localhost|[a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.test(v.domain)) throw Error("Enter --domain as a host name without a scheme, port or path.");
  if (v.target !== "docker-local" && v.tls === "none") throw Error("TLS is required for production. Choose --tls caddy or --tls internal-proxy.");
  const webhook = ["webhook","both"].includes(v["siem-mode"]);
  if (webhook) { let u; try { u = new URL(v["siem-url"]); } catch { throw Error("A valid HTTPS SIEM URL is required"); } if (u.protocol !== "https:" || u.username || u.password) throw Error("A valid HTTPS SIEM URL is required"); }
  if (existsSync(v.out) && !v.force) throw Error("Configuration already exists. Choose a new --out path or back up the file before using --force. Only the operator hash, image tag and unrotated backup passphrase carry over.");
  const previous = existsSync(v.out) ? parseEnv(readFileSync(v.out,"utf8")) : {};
  if (!previous.ADMIN_HASH && existsSync(v.out + ".admin-password")) throw Error("A password file already exists. Secure it in your password manager and choose a new --out path.");
  const password = randomBytes(32).toString("base64url");
  const env = { ADMIN_HASH:previous.ADMIN_HASH || await encode(password), PUBLIC_DOMAIN:v.domain, CADDY_TLS_DIRECTIVE:v.tls === "internal-proxy" ? "tls internal" : "", REVIEW_IMAGE_TAG:previous.REVIEW_IMAGE_TAG || "local", SIEM_AUDIT_STDOUT:["stdout","both"].includes(v["siem-mode"]) ? "on" : "off", PUBLIC_ORIGIN:`${v.tls === "none" ? "http" : "https"}://${v.domain}${local && port !== 80 ? ":" + port : ""}`, SSO_PROVIDER:({none:"",okta:"okta",entra:"entra_id",google:"google_workspace"})[v.sso], SAMPLE_WORKSPACE:"off", SSO_DEFAULT_ROLE:"none", BACKUP_SCHEDULE:v["backup-schedule"], BACKUP_PASSPHRASE:!v["rotate-backup-passphrase"] && previous.BACKUP_PASSPHRASE || randomBytes(32).toString("base64url"), SIEM_SINK:v["siem-mode"] };
  if (local) env.REVIEW_PORT = String(port);
  Object.assign(env, byok.env);
  if (v.sso !== "none") { env.SSO_PROTOCOL = process.env.SSO_PROTOCOL || "oidc"; env.SSO_DOMAIN = v["sso-domain"] || ""; for (const n of ["OKTA_ISSUER","ENTRA_TENANT_ID","OIDC_CLIENT_ID","OIDC_CLIENT_SECRET","SAML_ISSUER","SAML_ENTRY_POINT","SAML_CERT","SSO_GROUP_ROLES","SSO_GROUPS_CLAIM","SSO_JIT"]) if (process.env[n] && !["OIDC_CLIENT_SECRET","SAML_CERT"].includes(n)) env[n] = process.env[n]; }
  if (webhook) { env.SIEM_WEBHOOK_URL = v["siem-url"]; env.SIEM_HMAC_KEY = randomBytes(32).toString("hex"); }
  const check = checkConfig({...process.env,...env}); if (check.missing.length) throw Error("Missing or invalid settings: " + check.missing.join(", ") + ". Load protected settings in this shell and retry. See docs/SSO_SETUP.md for sign-in settings.");
  if (!v["skip-preflight"] && v.target !== "aws-terraform") {
    const files = v.target === "docker-prod" ? ["-f","docker-compose.yml","-f","docker-compose.prod.yml"] : [];
    for (const [args,fix] of [
      [["compose","version"], "Install Docker Compose v2 and check docker compose version."],
      [["info"], "Start Docker and check docker info."],
      [["compose",...files,"config","--quiet"], "Run docker compose " + files.join(" ") + " config --quiet from the repository root and correct the reported settings."],
    ]) {
      const p = spawnSync("docker",args,{shell:false,windowsHide:true,stdio:"ignore",env:{...process.env,...env}});
      if (p.status !== 0) throw Error("Docker preflight failed. " + fix);
    }
    const ports = v.target === "docker-prod" ? [80,443] : [port];
    for (const port of ports) await new Promise((resolve,reject) => { const s=createServer(); s.once("error",e=>e.code === "EACCES" ? resolve() : reject(Error(`Port ${port} unavailable. Stop the service using it, then retry setup.`))); s.listen(port,"0.0.0.0",()=>s.close(resolve)); });
  }
  const secure = path => { if (process.platform === "win32") { const account = process.env.USERDOMAIN + "\\" + process.env.USERNAME; const result = spawnSync("icacls",[path,"/inheritance:r","/grant:r",account + ":(F)"],{shell:false,windowsHide:true,stdio:"ignore"}); if (result.status !== 0) throw Error("Unable to secure file ACL"); } else chmodSync(path,0o600); };
  const fd = openSync(v.out, v.force ? "w" : "wx", 0o600); try { secure(v.out); writeFileSync(fd,Object.entries(env).map(([k,val]) => `${k}=${JSON.stringify(val)}`).join("\n")+"\n"); } finally { closeSync(fd); }
  let passwordPath = null;
  if (!previous.ADMIN_HASH) { passwordPath = v.out + ".admin-password"; const passwordFd = openSync(passwordPath,"wx",0o600); try { secure(passwordPath); writeFileSync(passwordFd,password + "\n"); } finally { closeSync(passwordFd); } }
  if (passwordPath) console.error(`Move the password to your password manager, then delete ${passwordPath}.`);
  if (v["rotate-backup-passphrase"]) console.error("Backup passphrase rotated. Preserve the old passphrase to restore earlier backups.");
  if (v.json) console.log(JSON.stringify({ok:true,path:v.out,settings:Object.keys(env).length,adminPasswordPath:passwordPath,keyMode:byok.mode,keySettings:Object.keys(byok.env)}));
  else if (byok.mode === "kms") console.error("Customer KMS key " + byok.label + " set in KMS_KEY_ID" + (byok.env.EVIDENCE_KMS_KEY_ID ? " and evidence key " + byok.evidenceLabel + " in EVIDENCE_KMS_KEY_ID" : "") + ". Apply the least privilege key policy in docs/BYOK.md before starting services.");
  else {
    console.log(`Wrote ${Object.keys(env).length} settings to ${v.out}${passwordPath ? `. Administrator password file: ${passwordPath}` : ""}`);
    if (local) console.log("Run docker compose --env-file PATH up with the settings path above, then open " + env.PUBLIC_ORIGIN + "/setup.");
    else console.log("Review " + (v.target === "aws-terraform" ? "docs/TERRAFORM.md" : "docs/SELF_HOSTING.md") + " before starting services.");
  }
} catch (e) { console.error(e.message); process.exitCode=2; }

// BYOK step. Key ids are identifiers, not secrets, but only labels are printed.
function keyChoice(v) {
  if (v["key-mode"] === "local") {
    if (v["kms-key-id"] || v["evidence-kms-key-id"] || v["evidence-bucket"] || v["aws-region"]) throw Error("Key ids, region and evidence bucket need --key-mode kms.");
    return {mode:"local", env:{}};
  }
  if (v["key-mode"] !== "kms") throw Error("Choose --key-mode from local, kms.");
  if (v.target === "aws-terraform") throw Error("The Terraform module creates its own data and evidence keys in your account. Keep --key-mode local here and see docs/BYOK.md.");
  if (v.target !== "docker-prod") throw Error("Customer KMS keys need --target docker-prod. Local Compose uses the generated local key.");
  const data = validateKeyId(v["kms-key-id"] || "");
  if (!data.ok) throw Error("--kms-key-id: " + data.reason);
  const region = v["aws-region"] || process.env.AWS_REGION || "";
  if (!/^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/.test(region)) throw Error("--aws-region: enter the AWS region of the key, for example us-east-1.");
  const out = {KMS_KEY_ID:v["kms-key-id"], AWS_REGION:region};
  // The evidence key is S3 server side encryption, so it needs an S3 bucket. The bundled store has no SSE.
  if (v["evidence-kms-key-id"] && !v["evidence-bucket"]) throw Error("--evidence-kms-key-id needs --evidence-bucket. The bundled local evidence store has no server side encryption.");
  if (v["evidence-bucket"]) {
    if (!/^(?!xn--)[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(v["evidence-bucket"]) || v["evidence-bucket"].includes("..")) throw Error("--evidence-bucket: enter an S3 bucket name.");
    const evidence = validateKeyId(v["evidence-kms-key-id"] || "");
    if (!evidence.ok) throw Error("--evidence-kms-key-id: S3 evidence storage requires an evidence key. " + evidence.reason);
    if (evidence.type === "alias" || evidence.type === "alias-arn") throw Error("--evidence-kms-key-id: use the key ARN or key id. S3 reports the key ARN, so an alias cannot be verified during rotation.");
    out.EVIDENCE_BUCKET = v["evidence-bucket"];
    out.EVIDENCE_KMS_KEY_ID = v["evidence-kms-key-id"];
  }
  return {mode:"kms", env:out, label:keyLabel(out.KMS_KEY_ID), evidenceLabel:out.EVIDENCE_KMS_KEY_ID ? keyLabel(out.EVIDENCE_KMS_KEY_ID) : null};
}
