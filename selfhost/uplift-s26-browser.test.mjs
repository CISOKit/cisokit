import { expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";

it.runIf(process.env.CISOKIT_BROWSER_TEST === "on")("publishes, grants, acknowledges and revokes through the local workspace", async ({onTestFinished}) => {
  const { chromium } = await import("playwright");
  const { build } = await import("vite");
  const { default:config } = await import("./vite.config.mjs");
  const bundle = await build({...config,configFile:false,logLevel:"error",
    build:{...config.build,write:false,emptyOutDir:false}});
  const assets = new Map(bundle.output.map(item => ["/"+item.fileName,item]));
  const app = express();
  const server = app.listen(0,"127.0.0.1");
  await once(server,"listening");
  onTestFinished(() => {server.close(); vi.unstubAllEnvs();});
  const origin = "http://127.0.0.1:"+server.address().port;
  for (const name of ["TRUST_CRM_URL","TRUST_WEBHOOK_URL","LOCAL_PASSWORD_LOGIN","EMAIL_PROVIDER"]) vi.stubEnv(name,"");
  vi.stubEnv("PUBLIC_ORIGIN",origin);
  vi.stubEnv("SSO_PROVIDER","local");
  vi.stubEnv("SAMPLE_WORKSPACE","off");
  vi.stubEnv("ADMIN_HASH",["s1",randomBytes(16).toString("hex"),randomBytes(32).toString("hex")].join(":"));
  const data = new Map(), sessions = new Map();
  const rows = kind => data.get(kind) ?? data.set(kind,new Map()).get(kind);
  const db = {
    list:async kind => [...rows(kind).values()].reverse(),
    listRecent:async (kind,n) => (await db.list(kind)).slice(0,n),
    lockRecord:async (kind,id) => rows(kind).get(id),
    put:async (kind,body,id=randomUUID()) => {
      rows(kind).set(id,{...body,id,updated:new Date()});
      return id;
    },
    remember:async (kind,id,value) => sessions.set(kind+id,value),
    recall:async (kind,id,consume) => {
      const value = sessions.get(kind+id);
      if (consume) sessions.delete(kind+id);
      return value && {...value};
    },
    transaction:work => work(db), withCollectionLock:work => work(db),
    pruneInstanceLogs:async () => {}, pruneAnonymousLogs:async () => {},
  };
  vi.doMock("./db.mjs",() => ({tenant:randomUUID(),secret:randomUUID,emitInstanceAudit:vi.fn(),
    initialize:async () => ({version:1,key:randomBytes(32)}),repository:() => db,tx:work => work({query:async () => ({rows:[]})})}));
  vi.doMock("./runtime.mjs",() => ({collectorContext:() => ({})}));
  vi.doMock("./storage.mjs",() => ({check:async () => {},inspect:vi.fn(),upload:vi.fn(),download:vi.fn()}));
  vi.doMock("./monitor.mjs",() => ({collect:vi.fn()}));
  const {createApi} = await import("./api.mjs");
  const api = await createApi();
  app.use((req,res) => {
    if (req.path.startsWith("/api/")) return api(req,res);
    const item = assets.get(req.path) ?? assets.get("/index.html");
    res.type(item.fileName.split(".").at(-1)).send(item.type === "chunk" ? item.code : item.source);
  });
  const sid = randomUUID();
  await db.remember("session",sid,{local:true});
  await db.put("setup",{title:"Test workspace"});
  await db.put("trust",{title:"Summary",Audience:"Public",Statement:"We review access."});
  const id = await db.put("trust",{title:"Review report",Audience:"NDA approved",
    Readers:"Every approved reader",Statement:"Reader text",revision:randomUUID()});
  const browser = await chromium.launch({headless:true,channel:process.env.CISOKIT_BROWSER_CHANNEL || undefined});
  onTestFinished(() => browser.close());
  const admin = await browser.newPage(), guest = await browser.newPage();
  for (const page of [admin,guest]) {
    page.setDefaultTimeout(6000);
    await page.route("**/*",route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  }
  await admin.context().addCookies([{name:"sid",value:sid,url:origin}]);
  await admin.goto(origin+"/trust");
  await admin.getByRole("checkbox",{name:/Summary/}).check();
  await admin.getByRole("checkbox",{name:/Review report/}).check();
  await admin.getByRole("button",{name:"Approve and publish"}).click();
  await admin.getByText("Open public page").waitFor();
  await guest.goto(origin+"/public");
  await guest.getByText("Review report",{exact:true}).waitFor();
  expect(await guest.getByText("Reader text").count()).toBe(0);
  await guest.getByRole("button",{name:"Request Access",exact:true}).click();
  await guest.getByLabel("Work email").fill("reader@example.test");
  await guest.getByLabel("Company",{exact:true}).fill("Test organization");
  await guest.getByRole("dialog").getByRole("button",{name:"Request access",exact:true}).click();
  await guest.getByText(/Request received/).waitFor();
  await admin.goto(origin+"/trust-requests");
  await admin.getByRole("button",{name:/Notifications and activity, 1 unread/}).click();
  await admin.getByRole("button",{name:"Mark read",exact:true}).click();
  await admin.getByRole("button",{name:/Notifications and activity, 0 unread/,includeHidden:true}).waitFor({state:"attached"});
  await admin.keyboard.press("Escape");
  await admin.getByRole("checkbox",{name:/Review report/}).check();
  await admin.getByRole("button",{name:"Approve for 30 days"}).click();
  const link = await admin.getByLabel("Invite link").inputValue();
  await guest.goto(link);
  await guest.getByRole("button",{name:"I agree to the confidentiality terms"}).click();
  const download = () => guest.evaluate(async id => (await fetch("/api/trust/"+id+"/download")).status,id);
  await guest.getByText(/Reader text/).first().waitFor();
  expect(await download()).toBe(200);
  await admin.getByRole("button",{name:"Revoke approved request"}).click();
  await admin.getByText("Revoked",{exact:true}).first().waitFor();
  expect(await download()).toBe(401);
},90000);
