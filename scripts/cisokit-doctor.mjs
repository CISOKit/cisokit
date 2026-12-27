import { parseArgs, parseEnv } from "node:util";
import { readFileSync, statSync, readdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { instancePosture } from "../selfhost/instance-posture.mjs";
try {
  if (existsSync("STOP")) throw Error("STOP file present");
  const options = Object.fromEntries(["env","compose","compose-prod","backup-dir","health-url"].map(n=>[n,{type:"string"}])); options.json={type:"boolean"}; options.help={type:"boolean"};
  const {values:v}=parseArgs({options}); if(v.help) { console.log("Usage: cisokit-doctor [--env PATH] [--compose PATH] [--compose-prod PATH] [--backup-dir PATH] [--health-url URL] [--json]"); process.exit(0); } const path=v.env || ".env"; const env=parseEnv(readFileSync(path,"utf8"));
  const facts={}; let archives=[];
  if (v["backup-dir"] && existsSync(v["backup-dir"])) archives=readdirSync(v["backup-dir"]).filter(n=>n.endsWith(".cskx")).map(n=>({path:`${v["backup-dir"]}/${n}`,time:statSync(`${v["backup-dir"]}/${n}`).mtimeMs})).sort((a,b)=>b.time-a.time);
  if (archives.length) facts.lastExportDays=(Date.now()-archives[0].time)/86400000;
  const result=instancePosture(env,facts); const add=(id,status,remediation)=>result.checks.push({id,label:({"env.permissions":"Configuration file permissions","backup.format":"Backup format","containers.available":"Container status","health.endpoint":"Health endpoint"})[id],category:"Local checks",status,remediation});
  let permissions = (statSync(path).mode & 0o077) ? "fail" : "pass";
  if (process.platform === "win32") {
    const acl = spawnSync("icacls", [path], {shell:false,windowsHide:true,encoding:"utf8"});
    const entries = (acl.stdout || "").split(/\r?\n/).filter(line => /:\s*\(/.test(line));
    const account = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`.toLowerCase();
    permissions = acl.status === 0 && entries.length === 1 && entries[0].toLowerCase().includes(account + ":") && !entries[0].includes("(I)") ? "pass" : "warn";
  }
  add("env.permissions",permissions,"Restrict access to the configuration file.");
  add("backup.format",!archives.length ? "warn" : readFileSync(archives[0].path).subarray(0,5).toString()==="CSK1." ? "pass" : "fail","Create a verified encrypted CSK1 backup.");
  const compose=v.compose || "docker-compose.yml"; const args=["compose","--env-file",path,"-f",compose]; if(v["compose-prod"]) args.push("-f",v["compose-prod"]);
  const p=spawnSync("docker",[...args,"ps","--format","json"],{shell:false,windowsHide:true,encoding:"utf8"}); let services = []; try { const output = p.stdout.trim(); services = output.startsWith("[") ? JSON.parse(output) : output.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)); } catch { /* Invalid Compose output. */ }
  add("containers.available",p.status===0 && ["api","web","worker"].every(name => services.some(service => service.Service === name && String(service.State).toLowerCase() === "running")) ? "pass" : "warn","Check the Compose service status and container hardening.");
  if(v["health-url"]) { try { const response=await fetch(v["health-url"],{signal:AbortSignal.timeout(5000)}); add("health.endpoint",response.ok ? "pass":"fail","Check the health endpoint."); } catch { add("health.endpoint","warn","Check the health endpoint when the instance is online."); } }
  const summary=Object.fromEntries(["pass","warn","fail"].map(s=>[s,result.checks.filter(c=>c.status===s).length]));
  if(v.json) console.log(JSON.stringify({checks:result.checks,summary})); else { console.log("CHECK | STATUS | FIX"); for(const c of result.checks) console.log(`${c.label} | ${c.status.toUpperCase()} | ${c.remediation}`); }
  if(summary.fail) process.exitCode=1;
} catch(e) { console.error(e.code === "ENOENT" ? "Environment file not found" : e.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" ? "Unknown option" : e instanceof SyntaxError ? "Environment parse error" : "Backup directory unreadable or configuration invalid."); process.exitCode=2; }
