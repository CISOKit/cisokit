import {it,expect,vi} from "vitest";
import {idpReader,idpChecks} from "./idp-checks.mjs";
import {runChecks} from "./collectors.mjs";
import {randomUUID} from "node:crypto";

const env = {SSO_PROVIDER:"okta",SSO_DOMAIN:"example.test",OKTA_ISSUER:"https://id.example.test/oauth2/default",OKTA_CHECKS_TOKEN:randomUUID()};
const user = id=>({id,status:"ACTIVE",profile:{email:id+"@example.test"},lastLogin:"2026-12-01"});
const run = (request,config=env)=>runChecks({idp:idpReader(config,request),now:Date.parse("2026-12-20"),
  list:async()=>["a","b"].map(id=>({userName:user(id).profile.email,active:true}))},idpChecks);
it("reads two pages once, checks factors and administrators and emits counts only",async()=>{
  const request=vi.fn(async (url,opts)=>{
    expect(opts.redirect).toBe("error");
    expect(opts.method).toBe("GET");
    if(url.endsWith("/roles")) return Response.json(url.includes("/a/")?[{status:"ACTIVE"}]:[]);
    if(url.endsWith("/factors")) return Response.json([{status:"ACTIVE",factorType:"push"}]);
    if(url.endsWith("after=a")) return Response.json([user("b")]);
    return Response.json([user("a")],{headers:{Link:'<https://id.example.test/api/v1/users?after=a>; rel="next"'}});
  });
  const rows=await run(request);
  expect(request).toHaveBeenCalledTimes(6);
  expect(rows.map(r=>r.result)).toEqual(Array(4).fill("Passed"));
  expect(JSON.stringify(rows)).not.toContain("@");
});
it("flags stale accounts, missing factors, no administrators and mismatched sets of equal size",async()=>{
  const rows=await run(async url=>Response.json(url.includes("?")?[user("a"),{...user("c"),lastLogin:"2025-01-01"}]:[]));
  expect(rows.map(r=>r.result)).toEqual(Array(4).fill("Failed"));
});
it.each([401,403])("reports only a permission error on %i",async status=>{
  const rows=await run(async()=>new Response("private",{status}));
  expect(rows.every(r=>r.result==="Error" && r.detail==="Permission missing for this check")).toBe(true);
});
it("refuses cross-origin paging without forwarding authorization",async()=>{
  const request=vi.fn(async()=>Response.json([],{headers:{Link:'<https://other.test/api/v1/users>; rel="next"'}}));
  expect((await run(request)).every(r=>r.result==="Error")).toBe(true);
  expect(request).toHaveBeenCalledOnce();
});
it("skips oversized directories and missing connections",async()=>{
  const request=vi.fn(async()=>Response.json(Array(2001).fill(user("a"))));
  for (const config of [env,{}]) expect((await run(request,config)).every(r=>r.result==="Not run")).toBe(true);
  expect(request).toHaveBeenCalledOnce();
});

import {googleDirectoryReader} from "./idp-checks.mjs";
import {reconcileGoogleSessions} from "./auth.mjs";

it("revokes suspended and missing Workspace sessions only after a complete read",async()=>{
  const config = {...env,SSO_PROVIDER:"google_workspace",GOOGLE_DIRECTORY_TOKEN:randomUUID()};
  const email = id=>user(id).profile.email;
  const people = ["active","suspended","deleted"].map(id=>({id,Email:email(id),Status:"Active"}));
  const store = {
    signedInAccounts:async()=>new Set(people.map(p=>p.Email)),list:async()=>people,
    lockRecord:async(_,id)=>people.find(p=>p.id===id),put:vi.fn(),purgeSessions:vi.fn(),
  };
  const db = {transaction:vi.fn(fn=>fn(store))};
  const request = vi.fn(async url=>Response.json(url.includes("pageToken") ?
    {users:[{primaryEmail:email("active"),suspended:false}]} :
    {nextPageToken:"next",users:[{primaryEmail:email("suspended"),suspended:true}]}));
  const incomplete = googleDirectoryReader(config,async()=>Response.json({users:[]}));
  await expect(reconcileGoogleSessions(db,incomplete)).rejects.toThrow();
  expect(db.transaction).not.toHaveBeenCalled();
  expect(await reconcileGoogleSessions(db,googleDirectoryReader(config,request))).toBe(2);
  expect(store.purgeSessions.mock.calls).toEqual([[email("suspended")],[email("deleted")]]);
  expect(store.put.mock.calls.filter(([kind])=>kind==="people").map(([,p])=>p.Status)).toEqual(["Left","Left"]);
  expect(request).toHaveBeenCalledTimes(2);
});
