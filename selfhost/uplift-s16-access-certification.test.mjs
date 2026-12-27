import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { testAddress } from "./test-address.mjs";
import { preview } from "./uplift/access-certification/roster.mjs";
import { AccessReview } from "../src/selfhost/pages/AccessReview";

const alice=testAddress("alice"), bob=testAddress("bob"), reviewer=testAddress("editor");
const roster={System:"Ledger",campaign:"Winter",Reviewer:reviewer,days:90,requireMfa:true,
  csv:'\uFEFFEmail,Name,Role,Last Login,MFA\r\n'+alice+',"Lane, ""A""\nLee",Admin,2020-01-01,no\r\n'+bob+',B,User,,yes\r\n'};

it("parses escaped, multiline and empty fields and reports physical lines",()=>{
  const result=preview(roster,[],new Date("2026-01-01"));
  expect(result.errors).toEqual([]);
  expect(result.rows[0]).toMatchObject({line:2,name:'Lane, "A"\nLee',flags:["Inactive over 90 days","MFA disabled","Privileged role"]});
  expect(result.rows[1]).toMatchObject({line:4,account:bob,flags:["Login unknown"]});
  expect(preview({...roster,requireMfa:false},[]).rows[0].flags).not.toContain("MFA disabled");
});

it.each([
  "Email,Account\n"+alice+","+bob, "Email\n"+alice+"\n"+alice.toUpperCase(),
  "Email\n"+reviewer, 'Email,Name\n'+alice+',"open', "Email,Name\n"+alice,
  "Email,MFA\n"+alice+",maybe", "Email,Name\n"+alice+",=1+2",
  "Email,Last login\n"+alice+",2025-02-29", "Email\n"+("a\n".repeat(501))
])("blocks ambiguous or unsafe roster input %#",csv=>{
  const result=preview({...roster,csv},[]);
  expect(result.errors.length).toBeGreaterThan(0);
  expect(result.revision).toBeUndefined();
});

const tenant=randomUUID(), key=randomBytes(32), records=new Map();
const sessions={admin:randomUUID(),viewer:randomUUID(),editor:randomUUID(),other:randomUUID()};
const bucket=kind=>records.get(kind) ?? records.set(kind,new Map()).get(kind);
const db={
  list:async kind=>[...bucket(kind).values()],
  lockRecord:async(kind,id)=>bucket(kind).get(id),
  put:async(kind,data,id=randomUUID())=>{
    bucket(kind).set(id,{...JSON.parse(JSON.stringify(data)),id,updated:new Date()});
    return id;
  },
  withCollectionLock:work=>work(db),transaction:work=>work(db),
  recall:async(kind,id)=>{
    const role=Object.keys(sessions).find(k=>sessions[k]===id);
    return role==="admin"?{local:true}:role?{email:testAddress(role)}:null;
  }
};
vi.mock("./db.mjs",()=>({tenant,secret:()=>randomUUID(),repository:()=>db,
  initialize:async()=>({version:1,key,keys:new Map([[1,key]])}),
  tx:work=>work({query:async(_,args)=>({rows:[await db.lockRecord(...args)]})})}));
vi.mock("./runtime.mjs",()=>({collectorContext:()=>({})}));
vi.mock("./monitor.mjs",()=>({collect:async()=>{}}));
vi.mock("./storage.mjs",()=>({check:async()=>{},inspect:async()=>null,upload:vi.fn(),download:vi.fn()}));
vi.mock("./auth.mjs",async original=>({...await original(),roleFor:async(_,store,email)=>email===testAddress("viewer")?"viewer":"editor"}));

let server,origin;
beforeAll(async()=>{
  let app;
  server=createServer((req,res)=>app(req,res)).listen(0,"127.0.0.1");
  await once(server,"listening");
  origin="http://127.0.0.1:"+server.address().port;
  vi.stubEnv("PUBLIC_ORIGIN",origin);
  vi.stubEnv("SAMPLE_WORKSPACE","off");
  vi.stubEnv("SSO_PROVIDER","local");
  vi.stubEnv("ADMIN_HASH",["s1",randomBytes(16).toString("hex"),randomBytes(32).toString("hex")].join(":"));
  app=await (await import("./api.mjs")).createApi();
});
beforeEach(()=>records.clear());
afterAll(async()=>{vi.unstubAllEnvs();await new Promise(resolve=>server.close(resolve));});
async function call(path,body,role="admin",expected=200) {
  const response=await fetch(origin+"/api/"+path,{method:body?"POST":"GET",
    headers:{origin,cookie:"sid="+sessions[role],"content-type":"application/json"},body:JSON.stringify(body)});
  expect(response.status,path).toBe(expected);
  if (response.ok) return response.json();
}
const inspect="access/roster/preview", commit="access/roster/import";
const list=()=>call("data/access",undefined,"editor");
async function start(){
  const {revision}=await call(inspect,roster);
  expect((await call(commit,{...roster,revision})).count).toBe(2);
  return list();
}
it("restricts import, rechecks the preview and prevents duplicate campaigns",async()=>{
  await call(inspect,roster,"editor",403);
  const {revision}=await call(inspect,roster);
  await call(commit,{...roster,revision},"viewer",403);
  await call(commit,{...roster,days:60,revision},"admin",409);
  expect(await list()).toEqual([]);
  const rows=await start();
  expect(rows.every(r=>r.Decision==="Pending" && r.roster.days===90)).toBe(true);
  await call(commit,{...roster,revision},"admin",409);
  expect((await call(inspect,{...roster,campaign:"Spring"})).errors).toHaveLength(2);
  expect(await list()).toHaveLength(2);
});

it("locks all signed members and reconciles the exact rejected account once",async()=>{
  const [a,b]=await start();
  const bulk={ids:[a.id,b.id],set:{Decision:"Rejected"},revisions:{[a.id]:a.revision,[b.id]:b.revision}};
  await call("bulk/access",bulk,"other",403);
  await call("bulk/access",{...bulk,revisions:{[a.id]:a.revision}},"editor",409);
  expect(await db.list("actions")).toHaveLength(0);
  await call("data/access",{...b,Decision:"Approved",Exception:"Temporary",expectedRevision:b.revision},"editor");
  await call("bulk/access",bulk,"editor",409);
  await call("bulk/access",{...bulk,ids:[a.id]},"editor");
  const rows=await list(), entry=rows.find(r=>r.id===a.id), review=rows.find(r=>r.review).review;
  const verify="access/"+a.id+"/verify", sign="access/"+a.id+"/attest";
  const proof={note:"Checked source account list",revision:entry.revision,verifiedBy:"forged"};
  await call(verify,proof,"editor",409);
  await call(sign,{revision:"stale",statement:"Checked"},"editor",409);
  await call(sign,{revision:review.revision,statement:"Checked"},"editor");
  const signed=await list(), signature=signed.find(r=>r.review).review.attestation;
  expect(signature.decisions).toHaveLength(2);
  expect(signature.decisions.find(r=>r.id===b.id).Exception).toBe("Temporary");
  await call("data/access",{...entry,Decision:"Approved"},"admin",409);
  await call("bulk/access",{ids:[a.id,b.id],set:{Decision:"Pending"},
    revisions:Object.fromEntries(rows.map(r=>[r.id,r.revision]))},"admin",409);
  await call(verify,proof,"other",403);
  await call(verify,{...proof,revision:a.revision},"editor",409);
  expect((await db.list("actions"))[0].Status).toBe("Open");
  await call(verify,proof,"editor");
  await call(verify,proof,"editor",409);
  expect((await db.list("actions"))[0]).toMatchObject({access:a.id,Status:"Done",verifiedBy:reviewer,verificationNote:proof.note});
  const final=await list();
  expect(final.find(r=>r.review).review.attestation).toEqual(signature);
  expect(final.find(r=>r.id===a.id).reconciliation).toMatchObject({verifiedBy:reviewer,revision:entry.revision});
  const html=renderToStaticMarkup(createElement(AccessReview,{rows:final,admin:true,refresh:async()=>{}}));
  expect(html).toContain("Import a CSV roster");
  expect(html).toContain("MFA disabled");
  expect(html).toContain("0 removals awaiting verification");
});

it("rejects stale forms and retires superseded tasks without claiming verification",async()=>{
  const [account]=await start();
  const save=(patch,role,status)=>call("data/access",{...account,...patch},role,status);
  await save({Decision:"Approved"},"other",403);
  await save({Decision:"Approved",revision:undefined},"admin",409);
  await save({Account:bob},"admin",409);
  await save({Decision:"Rejected"},"editor",200);
  await save({Decision:"Approved"},"editor",409);
  const rejected=(await list()).find(r=>r.id===account.id);
  await save({Decision:"Approved",expectedRevision:rejected.revision},"editor",200);
  const [task]=await db.list("actions");
  expect(task.Status).toBe("Superseded");
  expect(task.verifiedAt).toBeUndefined();
  expect(task.access).toBeUndefined();
  await call("access/"+account.id+"/verify",{note:"Late check",revision:rejected.revision},"admin",409);
});
