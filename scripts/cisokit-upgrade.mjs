import { parseArgs, parseEnv } from "node:util";
import { readFileSync, existsSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
let switched=false, backupPath, prior, base, v, checksum;
const run=(args,opts={})=>{const r=spawnSync("docker",args,{encoding:"utf8",maxBuffer:64*1024*1024,...opts}); if(r.status!==0) throw Error("Compose operation failed"); return r.stdout;};
try {
 if(existsSync("STOP")) throw Error("STOP file present");
 const options=Object.fromEntries(["to","env","compose-file","health-url","backup-dir","retries","retry-delay-ms"].map(n=>[n,{type:"string"}])); for(const n of ["dry-run","allow-unpinned","json","help","prod"]) options[n]={type:"boolean"}; ({values:v}=parseArgs({options}));
 if(v.help) { console.log("Usage: cisokit-upgrade --to TAG [--env PATH] [--compose-file PATH] [--prod] [--health-url URL] [--backup-dir PATH] [--dry-run] [--json]\nExecution is disabled in this release."); process.exit(0); }
 if(!v.to || (!/^v\d+\.\d+\.\d+(?:-rc\d+)?$/.test(v.to) && !(v.to==="latest" && v["allow-unpinned"]))) throw Error("A pinned release tag is required");
 const envPath=v.env||".env", compose=v["compose-file"]||"docker-compose.yml", env=existsSync(envPath) ? parseEnv(readFileSync(envPath,"utf8")) : {}; if(!existsSync(compose)) throw Error("Compose file missing");
 if(!v["dry-run"] && process.platform!=="win32" && (statSync(envPath).mode&0o077)) throw Error("Configuration file must be private");
 const retries=Number(v.retries||30), delay=Number(v["retry-delay-ms"]||2000); if(!Number.isInteger(retries)||retries<1||!Number.isInteger(delay)||delay<0) throw Error("Invalid retry settings");
 const health=v["health-url"]||`http://127.0.0.1:${env.REVIEW_PORT||8080}/api/health`; new URL(health);
 base=["compose","--env-file",envPath,"-f",compose]; if(v.prod) base.push("-f","docker-compose.prod.yml");
 const plan={target:v.to,steps:["Inspect current image and tag","Create and verify encrypted backup","Pull target image","Run database migrations","Start services","Probe health","On failure restore previous image and report backup"],healthUrl:health,retries,retryDelayMs:delay};
 if(v["dry-run"]) { console.log(v.json?JSON.stringify(plan):plan.steps.map((s,i)=>`${i+1}. ${s}`).join("\n")); process.exit(0); }
 throw Error("Upgrade execution is disabled until backup consistency and migration recovery are verified; use --dry-run");

} catch(e) { let rollback="not needed"; if(switched) {try {run([...base,"up","-d","--no-deps","api","worker","web"],{env:{...process.env,REVIEW_IMAGE_TAG:prior}}); rollback="services restarted with previous tag";}catch{rollback="failed";}} const result={ok:false,error:e.message,rollback,backupPath:backupPath||null,restore:"Restore only into an isolated empty instance using selfhost/restore.mjs with the backup passphrase and bundle on stdin"}; if(v?.json) console.log(JSON.stringify(result)); else console.error(JSON.stringify(result)); process.exitCode=2; }
