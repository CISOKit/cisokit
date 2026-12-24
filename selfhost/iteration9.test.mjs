import { expect, it, vi } from "vitest";
import { acceptanceStatus } from "./risk-register.mjs";
import { explainPopulation, mappingReceipt } from "./audit-period.mjs";
import { scimGate } from "./scim-gate.mjs";
import { redact } from "./crypto.mjs";

it("requires a documented risk decision and expires at UTC day end",()=>{
  const risk={Response:"Accept", Owner:"Security", Treatment:"Time limited", "Review date":"2026-12-23"};
  expect(acceptanceStatus({...risk,Response:"Avoid"})).toBeNull();
  for(const field of ["Owner","Treatment","Review date"])
    expect(acceptanceStatus({...risk,[field]:""})).toBe("Incomplete");
  expect(acceptanceStatus(risk,"2026-12-23")).toBe("Pending");
  const approved={...risk,acceptedBy:"Operator"};
  expect(acceptanceStatus(approved,"2026-12-23")).toBe("Approved");
  expect(acceptanceStatus(approved,"2026-12-24")).toBe("Expired");
});

it("separates request receipts from evidence, deduplicates and respects scope and cutoff",()=>{
  const audit={Control:"a","Auditor email":"assigned","Period start":"2026-12-01","Period end":"2026-12-23"};
  const file={id:"e",title:"Review",Description:"internal"};
  const link={Control:"a",Evidence:"e",object:"sealed",recordedAt:"2026-12-23T23:59:59Z",evidenceTitle:file.title};
  expect(mappingReceipt(link,file,link.recordedAt)).toEqual({control:"a",evidence:"e",title:"Review",
    recordedAt:link.recordedAt,type:"evidence-request",attachment:"Missing at mapping time"});
  const result=explainPopulation(audit,[file],[link,link],[]);
  expect(result.files).toEqual([]);
  expect(result.preview).toMatchObject({ready:false,code:"no-file",population:[],requestPopulation:[{id:"e"}]});
  expect(JSON.stringify(result.preview)).not.toContain('"object"');
  for(const patch of [{Control:"b"},{recordedAt:"2026-12-24"},{object:null}])
    expect(explainPopulation(audit,[file],[{...link,...patch}],[]).requests).toEqual([]);
  expect(explainPopulation({...audit,"Auditor email":""},[file],[link],[]).requests).toEqual([]);
  expect(explainPopulation(audit,[{...file,object:"uploaded",uploadedAt:"2026-12-24"}],[link],[]).requests).toEqual([]);
  expect(explainPopulation(audit,[{...file,object:"uploaded",uploadedAt:"2026-12-20"}],[link],[]).requests).toEqual([]);
});

it("counts invalid SCIM bearers and stops verification at the shared limit",async()=>{
  const authenticate=vi.fn(()=>false), res={sendStatus:vi.fn()};
  const gate=scimGate("192.0.2.0/24",{reserveScim:vi.fn().mockResolvedValueOnce(60).mockResolvedValueOnce(61),put:vi.fn()});
  for(const status of [401,429]) {
    expect(await gate("192.0.2.1",res,authenticate)).toBe(false);
    expect(res.sendStatus).toHaveBeenLastCalledWith(status);
  }
  expect(authenticate).toHaveBeenCalledTimes(1);
});

it("never serializes binary material or decorated errors",()=>{
  expect(redact({data:Buffer.alloc(8),error:Object.assign(new Error(),{details:"private"})}))
    .toEqual({data:"[redacted]",error:"[redacted]"});
});

import {matchRule,trustRule,crmMatch} from "./trust-access.mjs";
import {trustRequest,visibleRows} from "./workflows.mjs";
import {inviteRole} from "./auth.mjs";
import {testAddress} from "./test-address.mjs";

it("limits preapproval to exact operator rules and prioritizes manual review",()=>{
  const request=trustRequest({title:"Customer",email:testAddress("reviewer"),name:"Reviewer",documents:"Summary"});
  const rule=trustRule({type:"domain",value:"Example.test",mode:"auto"});
  const manual=trustRule({type:"company",value:"Customer",mode:"manual"});
  expect(matchRule([rule],request)?.mode).toBe("auto");
  expect(matchRule([rule,manual],request)).toBe(manual);
  expect(matchRule([rule],{...request,Email:testAddress("reviewer").replace("example.test","sub.example.test")})).toBeUndefined();
  expect(trustRule({...manual,mode:"auto"})).toBeNull();
  expect(request).toMatchObject({requester:"Reviewer",requested:"Summary"});
});

it("uses only the domain for mocked CRM checks and never trusts an unknown response",async()=>{
  const email=testAddress("reader");
  const env={TRUST_CRM_URL:"https://review.my.salesforce.com",TRUST_CRM_PROVIDER:"salesforce",
    TRUST_QUALIFIED_STAGE:"Qualified",TRUST_CRM_TOKEN:"fixture"};
  const send=vi.fn(async()=>Response.json({records:[{StageName:"Qualified",IsWon:false}]}));
  expect(await crmMatch(env,email,send)).toBe("Qualified prospect");
  expect(send.mock.calls[0][0].searchParams.get("q")).not.toContain(email);
  const hook={...env,TRUST_CRM_URL:"https://crm.example.test/check",TRUST_CRM_PROVIDER:"webhook"};
  expect(await crmMatch(hook,email,async(_,options)=>{
    expect(JSON.parse(options.body)).toEqual({domain:"example.test"});
    return Response.json({match:"Customer"});
  })).toBe("Customer");
  expect(await crmMatch(hook,email,async()=>Response.json({match:"admin"}))).toBe("No match");
  expect(await crmMatch(hook,email,async()=>{throw Error()})).toBe("Unavailable");
});

it("rechecks statement scope, NDA acceptance and allowlist revocation on every request",async()=>{
  const invite={id:"i",role:"guest",email:testAddress("reader"),documents:["a"],rule:"r",expires:"2099-01-01"};
  const rule={id:"r",active:true};
  const db={list:async kind=>kind==="invites"?[invite]:[rule]};
  const guest={...await inviteRole(db,"i"),invite:"i"};
  const docs=["a","b"].map(id=>({id,title:id,Audience:"NDA approved",Readers:"Every approved reader"}));
  expect(visibleRows(guest,"trust",docs)).toEqual([]);
  expect(visibleRows({...guest,nda:true},"trust",docs).map(r=>r.title)).toEqual(["a"]);
  rule.active=false;
  expect(await inviteRole(db,"i")).toBeNull();
});


import {matches} from "./search.mjs";
import {coverage} from "./coverage.mjs";

it("keeps synthetic statements out of regular draws and live coverage",()=>{
  const audit={Control:"c","Auditor email":"assigned"};
  const record={Control:"c",id:"s",practice:true,form:"attestation",object:"sealed",uploadedAt:new Date().toISOString()};
  expect(explainPopulation(audit,[record],[],[]).files).toEqual([]);
  expect(explainPopulation({...audit,practice:true},[record],[],[]).preview.ready).toBe(true);
  const input={controls:[{id:"c","Test result":"Passed"}],requirements:["Review"],crosswalk:[{Control:"c",Requirement:"Review"}]};
  for(const evidence of [record,{...record,practice:false,source:"replay"}])
    expect(coverage({...input,evidence:[evidence]}).totals.Covered).toBe(0);
});

it("pins the statement form at cutoff and indexes its type without indexing the body",()=>{
  const audit={Control:"c","Auditor email":"assigned","Period start":"2026-12-01","Period end":"2026-12-19"};
  const previous={id:"s",Control:"c",form:"attestation",Description:"private",object:"old",uploadedAt:"2026-12-19"};
  const vault=[{...previous,form:"file",object:"new",uploadedAt:"2026-12-21"},{id:"f",Control:"c",object:"upload",uploadedAt:"2026-12-18"},{id:"m",Control:"c"}];
  const {preview,files}=explainPopulation(audit,vault,[],[{kind:"evidence-vault",previous}]);
  expect(preview.ready).toBe(true);
  expect(preview.excluded).toEqual([{id:"m",reason:"no-file"}]);
  expect(files.map(f=>f.object)).toEqual(["old","upload"]);
  expect(preview.population.map(f=>f.form)).toEqual(["attestation","file"]);
  expect(matches("evidence-vault",previous,["attestation"])).toBe(true);
  expect(matches("evidence-vault",previous,["private"])).toBe(false);
});
