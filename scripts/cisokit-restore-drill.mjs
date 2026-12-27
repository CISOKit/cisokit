import { parseArgs, parseEnv } from "node:util";
import { randomBytes, createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { pack, unpack } from "../selfhost/archive.mjs";
try {
  if (existsSync("STOP")) throw Error("STOP file present");
  const {values:v}=parseArgs({options:{help:{type:"boolean"},archive:{type:"string"},fixture:{type:"boolean"},offline:{type:"boolean"},json:{type:"boolean"},out:{type:"string"},env:{type:"string"},"compose-file":{type:"string"}}});
  if(v.help) { console.log("Usage: cisokit-restore-drill [--fixture] [--archive PATH] [--env PATH] [--compose-file PATH] [--out PATH] [--json]"); process.exit(0); }
  if ((v.fixture || v.offline) && v.archive) throw Error("Cannot combine --fixture or --offline with --archive");
  if (v.archive && !existsSync(v.archive + ".sha256")) throw Error("Checksum file " + v.archive + ".sha256 not found");
  if (v.out && existsSync(v.out)) throw Error("Output file exists");
  const started=Date.now(); const fixture=v.fixture||v.offline; const env=fixture ? {} : parseEnv(readFileSync(v.env||".env","utf8"));
  const passphrase=fixture ? randomBytes(32).toString("base64url") : process.env.BACKUP_PASSPHRASE || env.BACKUP_PASSPHRASE;
  if (!passphrase || passphrase.length<24) throw Error("A backup passphrase is required in protected configuration");
  let bundle;
  if(v.archive) { bundle=readFileSync(v.archive,"utf8"); const expected=readFileSync(v.archive+".sha256","utf8").trim().split(/\s+/)[0]; if(!/^[a-f0-9]{64}$/i.test(expected) || createHash("sha256").update(bundle).digest("hex")!==expected.toLowerCase()) throw Error("Archive checksum mismatch"); }
  else if(fixture) bundle=pack(passphrase,{company:[{id:"fixture",name:"Verification fixture"}]},{});
  else { const r=spawnSync("docker",["compose","--env-file",v.env||".env","-f",v["compose-file"]||"docker-compose.yml","exec","-T","api","node","selfhost/backup.mjs"],{shell:false,windowsHide:true,input:JSON.stringify({passphrase}),encoding:"utf8",maxBuffer:64*1024*1024}); if(r.status!==0) throw Error("Backup failed"); bundle=r.stdout; }
  const dir=mkdtempSync(join(tmpdir(),"cisokit-drill-")); let data; const digest=createHash("sha256").update(bundle).digest("hex");
  try { const path=join(dir,"verification.cskx"); writeFileSync(path,bundle,{mode:0o600}); const copy=readFileSync(path,"utf8"); if(createHash("sha256").update(copy).digest("hex")!==digest) throw Error("Checksum mismatch"); data=unpack(passphrase,copy); if(!data.manifestVerified) throw Error("Archive manifest missing"); } finally { rmSync(dir,{recursive:true,force:true}); }
  const receipt={title:"Archive Verification Receipt",timestamp:new Date().toISOString(),source:fixture?"synthetic fixture":"live export",archiveSha256:digest,archiveBytes:Buffer.byteLength(bundle),manifestVerified:data.manifestVerified,counts:Object.fromEntries(Object.entries(data.records).map(([k,rows])=>[k,rows.length])),durationMs:Date.now()-started,result:"pass",scope:"Archive decryption and integrity verification; no database restore performed"};
  const md=`# ${receipt.title}\n\n- Timestamp: ${receipt.timestamp}\n- Source: ${receipt.source}\n- Archive SHA-256: ${digest}\n- Archive bytes: ${receipt.archiveBytes}\n- Manifest verified: ${receipt.manifestVerified}\n- Duration ms: ${receipt.durationMs}\n- Result: ${receipt.result}\n- Scope: ${receipt.scope}\n\n## Record counts\n\n${Object.entries(receipt.counts).map(([k,n])=>`- ${k}: ${n}`).join("\n")}\n`;
  if(v.out) writeFileSync(v.out,md,{flag:"wx",mode:0o600}); if(v.json) console.log(JSON.stringify(receipt)); else console.log(md);
} catch(e) { console.error(e.code === "ENOENT" ? "File not found; use --fixture for an offline check" : e.message); process.exitCode=2; }
