import { it, expect, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { pack } from "./archive.mjs";

const admin = randomUUID(), viewer = randomUUID();
const db = {
  recall: async (kind,id) => kind !== "session" ? undefined : id === admin ? {local:true}
    : id === viewer ? {email:"viewer@example.test",groups:["viewer"]} : undefined,
  list: async () => [], put:vi.fn(async () => randomUUID()), pruneInstanceLogs:async () => {},
};
vi.mock("./db.mjs", () => ({
  initialize:async () => ({key:randomBytes(32),version:1}), repository:() => db,
  tenant:randomUUID(), secret:() => randomUUID(), emitInstanceAudit:vi.fn(), tx:vi.fn(),
}));
vi.mock("./runtime.mjs", () => ({collectorContext:() => ({})}));
vi.mock("./monitor.mjs", () => ({collect:vi.fn()}));
vi.mock("./storage.mjs", () => ({check:async () => {},inspect:vi.fn(),upload:vi.fn(),download:vi.fn()}));

it("requires same-origin administrator access to check a binary archive through the application", async () => {
  let app;
  const server = createServer((req,res) => app(req,res)).listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    vi.stubEnv("PUBLIC_ORIGIN",origin);
    vi.stubEnv("LOCAL_PASSWORD_LOGIN","on");
    vi.stubEnv("ADMIN_HASH",["s1",randomBytes(16).toString("hex"),randomBytes(32).toString("hex")].join(":"));
    vi.stubEnv("SSO_JIT","true");
    vi.stubEnv("SSO_GROUP_ROLES",JSON.stringify({viewer:"viewer"}));
    vi.stubEnv("SAMPLE_WORKSPACE","off");
    app = await (await import("./api.mjs")).createApi();
    const phrase = randomUUID();
    const bundle = pack(phrase,{risks:[{id:randomUUID(),title:"Synthetic",updated:new Date().toISOString()}]},{});
    const send = (sid,source=origin) => fetch(origin+"/api/archive/validate",{
      method:"POST",headers:{origin:source,cookie:"sid="+sid,"Content-Type":"application/octet-stream"},
      body:JSON.stringify(phrase)+"\n"+bundle,
    });
    expect((await send(randomUUID())).status).toBe(401);
    expect((await send(viewer)).status).toBe(403);
    expect((await send(admin,"https://other.example.test")).status).toBe(403);
    const response = await send(admin);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ready:true,records:1,files:0});
    expect(db.put.mock.calls.every(([kind]) => kind.startsWith("instance-log"))).toBe(true);
  } finally {
    server.close();
    vi.unstubAllEnvs();
  }
},15000);
