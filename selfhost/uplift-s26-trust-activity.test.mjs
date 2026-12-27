import { expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { singleton } from "./model.mjs";
import { readable } from "./policy.mjs";
import { revokeInvite } from "./trust-access.mjs";
import { recordIndex } from "./search.mjs";
import { documentVersion, grantSummary, publicPage, readerRows, review, selection, setPublication, versionedScope } from "./uplift/trust-activity/publication.mjs";
import { activity, markRead, projectEvent } from "./uplift/trust-activity/activity.mjs";
import { TrustPublic } from "../src/selfhost/pages/TrustPublic";
import { TrustDecision } from "../src/components/trust-center/TrustAccessQueue";

function fixture(data = {}) {
  const db = {
    list: async kind => data[kind] ?? [],
    listRecent: async (kind,n) => (data[kind] ?? []).slice(0,n),
    lockRecord: async (kind,id) => data[kind]?.find(r => r.id === id),
    withCollectionLock: work => work(db),
    put: async (kind,body,id = String(data[kind]?.length ?? 0)) => {
      data[kind] = [{...body,id}, ...(data[kind] ?? []).filter(r => r.id !== id)];
      return id;
    },
  };
  return db;
}

const email = "reader@example.test";
const restricted = {id:"r",title:"Review",Statement:"Restricted body",Audience:"NDA approved","Approved email":email};
const statement = {id:"s",title:"Summary",Statement:"Access is reviewed.",Audience:"Public",revision:"1"};
const vendor = {id:"v",title:"Storage provider","Public subprocessor":"Yes"};
const approve = (db,keys,status=false,revision=null) =>
  setPublication(db,{published:true,keys,status,revision},"Operator");

it("withholds all content until approved and never exposes a restricted body or contact", async () => {
  const db = fixture({trust:[statement,restricted,{...statement,id:"draft",Audience:"Private"},
    {...statement,id:"other",title:"Unselected"}],vendors:[vendor]});
  const probe = vi.fn();
  expect(await publicPage(db,[],probe)).toMatchObject({published:false,statements:[],components:[]});
  const {items} = selection(await review(db));
  expect(items.map(i => i.id)).toEqual(["s","r","other","v"]);
  const keys = items.filter(i => i.id !== "other").map(i => i.key);
  expect(await approve(db,["invalid"])).toBe(409);
  expect(await approve(db,[keys[0],keys[0]])).toBe(400);
  expect(await approve(db,keys)).toBe(200);
  const result = await publicPage(db,[],probe);
  expect(probe).not.toHaveBeenCalled();
  expect(result.statements).toEqual([{title:statement.title,Statement:statement.Statement}]);
  expect(result.restrictedTitles).toEqual(["Review"]);
  expect(result.subprocessors).toEqual([vendor.title]);
  expect(JSON.stringify(result)).not.toMatch(/Restricted body|example.test|Unselected|Operator/);
  const html = renderToStaticMarkup(createElement(TrustPublic,{status:result,documents:result.statements}));
  expect(html).toContain("Confidentiality agreement required");
  expect(html).not.toContain(restricted.Statement);
  expect(await approve(db,keys)).toBe(409);
  await db.put("trust",{...statement,revision:"2"},"s");
  await db.put("vendors",{...vendor,title:"Renamed"},"v");
  expect(await publicPage(db,[],probe)).toMatchObject({statements:[],subprocessors:[]});
  const {revision} = selection(await review(db));
  expect(await approve(db,keys,false,revision)).toBe(409);
  expect(await setPublication(db,{published:false,revision},"Operator")).toBe(200);
  const hidden = await publicPage(db,[],probe);
  expect(hidden).toMatchObject({published:false,requestsOnly:false});
  expect(renderToStaticMarkup(createElement(TrustPublic,{status:hidden,documents:[]}))).not.toContain("Request Access");
  expect((await db.list("events")).map(e => e.action)).toEqual(["unpublish","publish"]);
});

it("only reports current evidence and the actual application probe result", async () => {
  const snapshot = {id:singleton,updated:new Date(Date.now()-360000),checks:{"instance-sealed":{result:"Passed",detail:"internal"}}};
  const db = fixture({snapshot:[snapshot]});
  expect(await approve(db,[],true)).toBe(200);
  const stale = await publicPage(db,[],async () => {throw Error();});
  expect(stale.snapshotState).toBe("Expired");
  expect(stale.components.every(c => c.source && c.status === "Unknown")).toBe(true);
  snapshot.updated = new Date();
  const fresh = await publicPage(db,[{id:"missing"}],async () => {});
  expect(fresh.components.map(c => c.status)).toEqual(["Reachable","Unknown","Operational","Unknown"]);
  expect(JSON.stringify(fresh)).not.toContain("internal");
});

it("pins access to the approved version, recipient, agreement and live invite", async () => {
  const user = {role:"guest",email,invite:"i",nda:true};
  const invite = {id:"i",request:"q",role:"guest",email,expires:new Date(Date.now()+60000).toISOString(),
    documents:["r"],versions:{r:documentVersion(restricted)}};
  const db = fixture({invites:[invite],"trust-requests":[{id:"q",Status:"Approved"}]});
  const revised = {...restricted,Statement:"Changed"};
  const rows = [restricted,revised,statement,{...restricted,id:"unassigned"}];
  expect(await readerRows(db,user,rows)).toEqual([restricted]);
  expect(await readerRows(db,{...user,nda:false},rows)).toEqual([]);
  expect(await readerRows(db,{...user,email:"other@example.test"},rows)).toEqual([]);
  expect(grantSummary([invite],[revised])[0].currentTitles).toEqual([]);
  expect(await revokeInvite(db,"i","Operator")).toEqual({ok:true});
  expect(await readerRows(db,user,rows)).toEqual([]);
  expect((await db.list("trust-requests"))[0].Status).toBe("Revoked");
});

it("checks the locked document against the revision seen by the reviewer", async () => {
  const db = fixture({trust:[restricted]});
  const body = {documents:["r"],revisions:{}};
  expect(await versionedScope(db,{Email:email},body)).toMatchObject({versions:{r:documentVersion(restricted)}});
  expect(await versionedScope(db,{Email:"other@example.test"},body)).toEqual({status:400});
  db.lockRecord = async () => ({...restricted,revision:"changed"});
  expect(await versionedScope(db,{Email:email},body)).toEqual({status:409,stale:true});
});

it("opens the request review with no documents selected", () => {
  const html = renderToStaticMarkup(createElement(TrustDecision,{request:{id:"q",Email:email,Status:"Pending"},
    statements:[restricted,statement],onDecide:vi.fn()}));
  expect(html).toContain("0 selected");
  expect(html).toContain(restricted.Statement);
  expect(html).not.toContain(statement.Statement);
  expect(html).not.toContain('checked=""');
});

it("isolates notification reads and redacts inaccessible events and actor identities", async () => {
  const viewer = {role:"viewer",email};
  const change = {id:"1",kind:"risks",action:"update",actor:"owner@example.test",record:"a",previous:"hidden"};
  const request = {...change,id:"2",kind:"trust-requests"};
  const db = fixture({events:[change,request,{...change,id:"3",actor:email}]});
  expect(projectEvent(change,{role:"guest"})).toBeNull();
  expect(projectEvent(request,viewer)).toBeNull();
  expect(projectEvent(request,{role:"admin",local:true}).notification).toBe(true);
  const rows = await activity(db,viewer);
  expect(rows.map(row => row.notification)).toEqual([true,false]);
  expect(rows[0].href).toBe("/risks#a");
  expect(JSON.stringify(rows)).not.toMatch(/owner@example|hidden/);
  expect(await markRead(db,viewer,["1","2"])).toBe(409);
  expect(await markRead(db,viewer,["1"])).toBe(200);
  expect((await activity(db,viewer))[0].read).toBe(true);
  expect((await activity(db,{...viewer,email:"different@example.test"}))[0].read).toBe(false);
  expect(readable("activity-receipts")).toBe(false);
  expect(readable("trust-publication")).toBe(false);
});

it("searches approved facets without indexing document contents or recipients", async () => {
  const db = {search:async () => [{id:"r",kind:"trust",data:restricted},
    {id:"p",kind:"policies",data:{title:"Retention",Classification:"Confidential"}}]};
  expect(await recordIndex(db,"nda rev")).toEqual([{title:"Review",section:"Trust Center / NDA approved",href:"/trust#r"}]);
  expect(await recordIndex(db,"confid")).toHaveLength(1);
  for (const query of ["body","reader","example"]) expect(await recordIndex(db,query)).toEqual([]);
});
