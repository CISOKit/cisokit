import { expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { unlockZip } from "./uplift/cloud-export/envelope.mjs";
import { readZip } from "./audit-pack.mjs";

const admin = randomUUID(), viewer = randomUUID();
const sessions = new Map([[admin,{local:true}], [viewer,{email:"reader@example.test",groups:["reader"]}]]);
const db = {
  migrationSourceId:() => "a".repeat(64),
  list:async kind => kind === "risks" ? [{id:admin,title:"Synthetic scenario"}] : [],
  put:vi.fn(async () => randomUUID()),
  recall:async (kind,id) => kind === "session" && sessions.get(id),
  pruneInstanceLogs:async () => {},
};
vi.mock("./db.mjs",()=>({
  tenant:randomUUID(), secret:()=>randomUUID(), auditDelivery:()=>({failed:0,dropped:0}),
  emitInstanceAudit:vi.fn(), initialize:async()=>({version:1,key:randomBytes(32)}), repository:()=>db, tx:vi.fn(),
}));
vi.mock("./runtime.mjs",()=>({collectorContext:()=>({})}));
vi.mock("./storage.mjs",()=>({check:async()=>{},inspect:vi.fn(),upload:vi.fn(),download:vi.fn()}));

it("requires an administrator, enforces protection choices and audits completed exports",async()=>{
  const server = createServer().listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    vi.stubEnv("PUBLIC_ORIGIN",origin);
    vi.stubEnv("SAMPLE_WORKSPACE","off");
    vi.stubEnv("SSO_PROVIDER","local");
    vi.stubEnv("SSO_JIT","true");
    vi.stubEnv("SSO_GROUP_ROLES",JSON.stringify({viewer:"reader"}));
    vi.stubEnv("ADMIN_HASH",["s1",randomBytes(16).toString("hex"),randomBytes(32).toString("hex")].join(":"));
    const {createApi} = await import("./api.mjs");
    server.on("request",await createApi());
    const request = (sid,body) => fetch(origin+"/api/export-cloud",{
      method:"POST",headers:{origin,cookie:"sid="+sid,"Content-Type":"application/json"},body:JSON.stringify(body),
    });
    const plain = {mode:"zip",confirmUnencrypted:true};
    expect((await request(viewer,plain)).status).toBe(403);
    expect((await request(admin,{mode:"zip"})).status).toBe(400);
    const events = () => db.put.mock.calls.filter(([kind,row]) => kind === "events" && row.action === "export-cloud");
    expect(events()).toHaveLength(0);
    const passphrase = randomUUID();
    const response = await request(admin,{mode:"encrypted",passphrase});
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("x-migration-protection")).toBe("CSKM1");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(response.headers.get("x-migration-sha256"));
    const zip = Buffer.from(await unlockZip(bytes,passphrase));
    expect(JSON.parse(readZip(zip)["data/risks.json"])).toHaveLength(1);
    const confirmed = await request(admin,plain);
    expect(confirmed.headers.get("x-migration-protection")).toBe("unencrypted");
    expect(readZip(Buffer.from(await confirmed.arrayBuffer()))["README.txt"].toString()).toContain("unencrypted");
    expect(events()).toHaveLength(2);
    expect(JSON.stringify(db.put.mock.calls).includes(passphrase)).toBe(false);
  } finally {
    vi.unstubAllEnvs();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
},15000);
