import { parseArgs, parseEnv } from "node:util";
import { randomBytes } from "node:crypto";
import { openSync, closeSync, writeFileSync, chmodSync, existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { encode } from "../selfhost/operator.mjs";
import { checkConfig } from "../selfhost/config-check.mjs";
import { createServer } from "node:net";
const names = ["target","domain","tls","sso","sso-domain","siem-mode","siem-url","backup-schedule","out"];
const options = Object.fromEntries(names.map(n => [n,{type:"string"}]));
for (const n of ["non-interactive","force","skip-preflight","json","help","rotate-backup-passphrase"]) options[n] = {type:"boolean"};
try {
  if (existsSync("STOP")) throw Error("STOP file present");
  const {values:v} = parseArgs({options});
  if (v.help) { console.log("Usage: cisokit-setup [--target docker-local|docker-prod|aws-terraform] [--domain NAME] [--tls caddy|internal-proxy|none] [--sso none|okta|entra|google] [--sso-domain NAME] [--siem-mode off|stdout|webhook|both] [--siem-url URL] [--backup-schedule hourly|daily|weekly] [--out PATH] [--non-interactive] [--force] [--rotate-backup-passphrase] [--skip-preflight] [--json]"); process.exit(0); }
  const defaults = {target:"docker-local",domain:"localhost",tls:"none",sso:"none","siem-mode":"off","backup-schedule":"daily",out:".env"};
  const choices = {target:["docker-local","docker-prod","aws-terraform"],tls:["caddy","internal-proxy","none"],sso:["none","okta","entra","google"],"siem-mode":["off","stdout","webhook","both"],"backup-schedule":["hourly","daily","weekly"]};
  if (!v["non-interactive"]) {
    const rl = createInterface({input:process.stdin,output:process.stderr});
    try { for (const n of ["target","domain","tls","sso","sso-domain","siem-mode","siem-url","backup-schedule","out"]) if (!v[n] && !(n === "sso-domain" && (v.sso || defaults.sso) === "none") && !(n === "siem-url" && !["webhook","both"].includes(v["siem-mode"] || defaults["siem-mode"]))) v[n] = (await rl.question(`${n}${choices[n] ? " [" + choices[n].join("|") + "]" : ""}${defaults[n] ? " (" + defaults[n] + ")" : ""}: `)).trim() || defaults[n]; } finally { rl.close(); }
  }
  for (const [k,val] of Object.entries(defaults)) v[k] ||= val;
  for (const [k,allowed] of Object.entries({target:["docker-local","docker-prod","aws-terraform"],tls:["caddy","internal-proxy","none"],sso:["none","okta","entra","google"],"siem-mode":["off","stdout","webhook","both"],"backup-schedule":["hourly","daily","weekly"]})) if (!allowed.includes(v[k])) throw Error(`Invalid ${k}`);
  if (!/^(localhost|[a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.test(v.domain)) throw Error("Invalid domain");
  if (v.target !== "docker-local" && v.tls === "none") throw Error("TLS is required for production");
  const webhook = ["webhook","both"].includes(v["siem-mode"]);
  if (webhook) { let u; try { u = new URL(v["siem-url"]); } catch { throw Error("A valid HTTPS SIEM URL is required"); } if (u.protocol !== "https:" || u.username || u.password) throw Error("A valid HTTPS SIEM URL is required"); }
  if (existsSync(v.out) && !v.force) throw Error("Configuration already exists; use --force to preserve existing credentials");
  const previous = existsSync(v.out) ? parseEnv(readFileSync(v.out,"utf8")) : {};
  const password = randomBytes(32).toString("base64url");
  const env = { ADMIN_HASH:previous.ADMIN_HASH || await encode(password), PUBLIC_DOMAIN:v.domain, CADDY_TLS_DIRECTIVE:v.tls === "internal-proxy" ? "tls internal" : "", REVIEW_IMAGE_TAG:previous.REVIEW_IMAGE_TAG || "local", SIEM_AUDIT_STDOUT:["stdout","both"].includes(v["siem-mode"]) ? "on" : "off", PUBLIC_ORIGIN:`${v.tls === "none" ? "http" : "https"}://${v.domain}`, SSO_PROVIDER:({none:"local",okta:"okta",entra:"entra_id",google:"google_workspace"})[v.sso], SAMPLE_WORKSPACE:"off", SSO_DEFAULT_ROLE:"none", BACKUP_SCHEDULE:v["backup-schedule"], BACKUP_PASSPHRASE:!v["rotate-backup-passphrase"] && previous.BACKUP_PASSPHRASE || randomBytes(32).toString("base64url"), SIEM_SINK:v["siem-mode"] };
  if (v.sso !== "none") { env.SSO_PROTOCOL = process.env.SSO_PROTOCOL || "oidc"; env.SSO_DOMAIN = v["sso-domain"] || ""; for (const n of ["OKTA_ISSUER","ENTRA_TENANT_ID","OIDC_CLIENT_ID","OIDC_CLIENT_SECRET","SAML_ISSUER","SAML_ENTRY_POINT","SAML_CERT","SSO_GROUP_ROLES","SSO_GROUPS_CLAIM","SSO_JIT"]) if (process.env[n] && !["OIDC_CLIENT_SECRET","SAML_CERT"].includes(n)) env[n] = process.env[n]; }
  if (webhook) { env.SIEM_WEBHOOK_URL = v["siem-url"]; env.SIEM_HMAC_KEY = randomBytes(32).toString("hex"); }
  const check = checkConfig({...process.env,...env}); if (check.missing.length) throw Error("Missing or invalid settings: " + check.missing.join(", "));
  if (!v["skip-preflight"] && v.target !== "aws-terraform") {
    for (const args of [["compose","version"],["info"],["compose","config","--quiet"]]) { const p = spawnSync("docker",args,{stdio:"ignore"}); if (p.status !== 0) throw Error("Docker preflight failed"); }
    const ports = v.target === "docker-prod" ? [80,443] : [8080];
    for (const port of ports) await new Promise((resolve,reject) => { const s=createServer(); s.once("error",e=>e.code === "EACCES" ? resolve() : reject(Error(`Port ${port} unavailable`))); s.listen(port,"0.0.0.0",()=>s.close(resolve)); });
  }
  const secure = path => { if (process.platform === "win32") { const account = process.env.USERDOMAIN + "\\" + process.env.USERNAME; const result = spawnSync("icacls",[path,"/inheritance:r","/grant:r",account + ":(F)"],{stdio:"ignore"}); if (result.status !== 0) throw Error("Unable to secure file ACL"); } else chmodSync(path,0o600); };
  const fd = openSync(v.out, v.force ? "w" : "wx", 0o600); try { secure(v.out); writeFileSync(fd,Object.entries(env).map(([k,val]) => `${k}=${JSON.stringify(val)}`).join("\n")+"\n"); } finally { closeSync(fd); }
  let passwordPath = null;
  if (!previous.ADMIN_HASH) { passwordPath = v.out + ".admin-password"; const passwordFd = openSync(passwordPath,"wx",0o600); try { secure(passwordPath); writeFileSync(passwordFd,password + "\n"); } finally { closeSync(passwordFd); } }
  if (passwordPath) console.error(`Move the password to your password manager, then delete ${passwordPath}.`);
  if (v["rotate-backup-passphrase"]) console.error("Backup passphrase rotated. Preserve the old passphrase to restore earlier backups.");
  if (v.json) console.log(JSON.stringify({ok:true,path:v.out,settings:Object.keys(env).length,adminPasswordPath:passwordPath}));
  else console.log(`Wrote ${Object.keys(env).length} settings to ${v.out}${passwordPath ? `. Administrator password file: ${passwordPath}` : ""}`);
} catch (e) { console.error(e.message); process.exitCode=2; }
