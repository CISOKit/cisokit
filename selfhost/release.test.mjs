import { testAddress } from "./test-address.mjs";
import {it, expect, describe} from "vitest";
import {publicAreas, publishedCounts, publicTrust, monitoringStatus, visibleRows, approvalState, questionnaireRound, vendorStatus, reviewItems} from "./workflows.mjs";
import {lineDiff} from "../src/selfhost/diff.ts";
import {importAnswers} from "../src/selfhost/pages/Questionnaire.tsx";
import {csvDocument} from "../src/lib/csv-cell.ts";
import {checkConfig} from "./config-check.mjs";
import {githubReader, githubChecks} from "./github-checks.mjs";
import {checks, defineCheck} from "./collectors.mjs";

import {releaseInventory, classify} from "../scripts/copy-addresses.mjs";
it("keeps dependency references and removes author contacts from release inventories", () => {
  const item = {"bom-ref":"fixture@1", authors:[{email:testAddress("author")}],
    externalReferences:[{url:"mailto:"+testAddress("contact")},{url:"git+ssh://git"+"@example.test/team/project.git"}]};
  const {inventory,rewritten,contactsStripped} = releaseInventory({components:[item],dependencies:[{ref:"fixture@1"}]});
  expect(rewritten).toBe(1);
  expect(contactsStripped).toBe(2);
  expect(inventory.components[0]).toEqual({"bom-ref":"fixture@1",externalReferences:[{url:"git+https://example.test/team/project.git"}]});
  expect(inventory.dependencies[0].ref).toBe("fixture@1");
  expect(classify("sbom.cdx.json",JSON.stringify(inventory))).toEqual({other:0,reserved:0,locator:0});
});

describe("statement scope",()=>{
  const viewer = {role:"guest",nda:true,email:testAddress("reader")};
  const row = {Audience:"NDA approved", title:"Summary", Statement:"Text"};
  it("hides a blank reader row by default",()=>{
    expect(visibleRows(viewer,"trust",[row])).toEqual([]);
    expect(visibleRows(viewer,"trust",[{...row,Readers:"Every approved reader"}])).toHaveLength(1);
    expect(visibleRows({...viewer,nda:false},"trust",[{...row,Readers:"Every approved reader"}])).toEqual([]);
  });
  it("counts each published control once and excludes missing and private controls",()=>{
    const rows = ["a","a","b","missing"].map(Control=>({Control, Audience:"Public"}));
    rows.push({Control:"c",Audience:"NDA approved"});
    expect(publishedCounts(rows,["a","b","c"].map(id=>({id})),[{control:"a",at:"2026-12-01",result:"Passed"}],Date.parse("2026-12-02")))
      .toEqual({Passing:1,"Needs attention":0,"Not yet tested":1});
  });
  it("projects only the public statement and dated result",()=>{
    const rows = [row,{...row,Audience:"Public",Control:"c",Owner:"private"}];
    const controls = [{id:"c","Cadence days":"1"}];
    const tests = [{control:"c",at:"2026-12-01",result:"Passed",detail:"private"}];
    const project = now=>publicTrust(rows,controls,tests,Date.parse(now));
    expect(project("2026-12-01")).toEqual([{title:"Summary",Statement:"Text",monitoring:{state:"Passing",checked:"2026-12-01"}}]);
    expect(monitoringStatus(project("2026-12-01"))).toBe("Operational");
    expect(monitoringStatus(project("2026-12-03"))).toBe("Needs attention");
    expect(monitoringStatus(publicTrust([{...row,Audience:"Public"}],controls,tests))).toBe("Unknown");
  });
});

it("two approvals exclude the author and duplicate operator",()=>{
  const version = {editedBy:"author"};
  expect(approvalState(version,"author",2).approvals).toHaveLength(0);
  const one = approvalState(version,"Operator",2,true);
  expect(approvalState(one,"Operator",2,true)["Review state"]).toBe("In review");
  expect(approvalState(one,"second",2)["Review state"]).toBe("Approved");
});
it("diff marks added and removed lines and caps memory",()=>{
  expect(lineDiff("same\nold","same\nnew").map(c=>c.op)).toEqual(["same","removed","added"]);
  expect(lineDiff("a\n".repeat(2000),"")).toBeNull();
});
it("imports by exact question, preserves earlier rounds and derives review state",()=>{
  const template=["One, two?", "Three?"];
  const first=questionnaireRound({"Answer 1":"old"},template);
  const second=questionnaireRound({rounds:[first],"Answer 1":"old"},template);
  expect(second.number).toBe(2);
  expect(second.items[0].answer).toBe("");
  const csv=csvDocument([["Question","Answer"],[template[0],'a "quote"\nnext'],["Unknown","ignored"],[template[1],"yes"]]);
  const {next,count,unmatched}=importAnswers(csv,second.items);
  expect([count,unmatched]).toEqual([2,1]);
  expect(next[0].answer).toBe('a "quote"\nnext');
  expect(vendorStatus(next,"Approved")).toBe("Responded");
  expect(vendorStatus(first.items,"Approved")).toBe("Sent");
  const accepted=reviewItems(second.items,next.map(i=>({...i,status:"Accepted"})),new Set(),"reviewer");
  expect(vendorStatus(accepted,"Pending")).toBe("Responded");
  expect(vendorStatus(accepted,"Approved")).toBe("Reviewed");
  expect(()=>reviewItems(second.items,next.map(i=>({...i,evidence:"missing"})),new Set(),"reviewer")).toThrow();
});
it("requires a reviewer comment for follow up and starts imported answers as Answered", () => {
  const {items} = questionnaireRound({"Answer 1":"Available"}, ["Evidence?"]);
  expect(items[0].status).toBe("Answered");
  const follow = {...items[0], status:"Follow up", comment:"  "};
  expect(() => reviewItems(items, [follow], new Set(), "reviewer")).toThrow();
  follow.comment = "Please attach the test report";
  expect(reviewItems(items, [follow], new Set(), "reviewer")[0].status).toBe("Follow up");
});
it("groups only published controls without revealing private titles or test details", () => {
  const controls = ["a","b","c"].map(id=>({id, key:"CTL-ACC-01", title:"Private"}));
  const rows = controls.map(c=>({Control:c.id, Audience:c.id==="c"?"NDA approved":"Public"}));
  const tests = [{control:"a",result:"Passed",at:"2026-12-01"}, {control:"c",result:"Failed",at:"2026-12-02"}];
  expect(publicAreas(rows,controls,tests,Date.parse("2026-12-02")))
    .toEqual([{name:"Access",state:"Not monitored",checked:"2026-12-01"}]);
});
it.each(["okta","google_workspace","entra_id"])("reports missing %s settings without disclosing values",provider=>{
  const env={SSO_PROVIDER:provider,SSO_PROTOCOL:"oidc",SSO_JIT:"true",ADMIN_HASH:"fixture"};
  const report=checkConfig(env);
  expect(report.missing).toContain("OIDC_CLIENT_SECRET");
  expect(JSON.stringify(report)).not.toContain("fixture");
  expect(checkConfig({},report).missing).toContain("SSO_PROVIDER");
  expect(checkConfig({...env,SSO_PROTOCOL:"saml"}).missing).toContain("SAML_CERT");
});
it("every check satisfies the collector contract",async()=>{
  expect(new Set(checks.map(c=>c.id)).size).toBe(checks.length);
  const check={id:"sample",collector:"program",label:"Sample",run:async()=>({result:"Passed",detail:testAddress("private")})};
  await expect(defineCheck(check,new Set()).run({})).rejects.toThrow();
  expect(()=>defineCheck(check,new Set(["sample"]))).toThrow();
});
it.each([200,401,403])("reports only aggregate code hosting outcomes for HTTP %i",async status=>{
  const github=githubReader({GITHUB_ORG:"example",GITHUB_REPOS:"demo",GITHUB_TOKEN:"fixture"},async (url,opts)=>{
    expect(opts.redirect).toBe("error");
    return {ok:status===200,status:url.endsWith("/vulnerability-alerts") && status===200?204:status,
      json:async()=>({two_factor_requirement_enabled:false,default_branch:"main",required_pull_request_reviews:{required_approving_review_count:1},security_and_analysis:{secret_scanning:{status:"enabled"}}})};
  });
  const results=await Promise.all(githubChecks.map(c=>c.run({github})));
  expect(results.map(r=>r.result)).toEqual(status===200?["Failed","Passed","Passed","Passed"]:Array(4).fill("Error"));
  expect(JSON.stringify(results)).not.toContain("demo");
});

import { readFileSync } from "node:fs";
import { capabilities, routes, levels, choices } from "./model.mjs";
import { kinds } from "./archive.mjs";
it("validates risk levels and treatment options",()=>{
  expect(levels).toEqual(["Very Low","Low","Medium","High","Very High"]);
  expect(choices.Response).toEqual(["Mitigate","Accept","Transfer","Avoid"]);
});
it("links every capability to routes, record kinds, API handlers and tests",()=>{
  const api = readFileSync("selfhost/api.mjs","utf8");
  const browser = readFileSync("scripts/selfhost-e2e.mjs","utf8");
  expect(capabilities.reduce((total,c)=>total+c.points,0)).toBe(20);
  for (const c of capabilities) {
    for (const path of c.routes) expect(routes).toContain(path);
    for (const kind of c.kinds) expect([...kinds,"snapshot","invites"]).toContain(kind);
    for (const handler of c.api) {
      const [method,path] = handler.split(" ");
      expect(api.includes("app."+method.toLowerCase()+"("+JSON.stringify(path))).toBe(true);
    }
    for (const test of c.tests) {
      const [file,title] = test.split(": ");
      expect(readFileSync("selfhost/"+file,"utf8").includes("it("+JSON.stringify(title))).toBe(true);
    }
    for (const flow of c.e2e) expect(browser.includes(JSON.stringify(flow))).toBe(true);
  }
});
it.each(["okta","entra_id"])("rejects malformed directory digests for %s even with JIT", provider => {
  const env = {SSO_PROVIDER:provider,SSO_PROTOCOL:"oidc",SSO_JIT:"true"};
  const key = "SCIM_TOKEN_HASH";
  expect(checkConfig(env).missing).not.toContain(key);
  expect(checkConfig({...env,[key]:"invalid"}).missing).toContain(key);
  expect(checkConfig({...env,[key]:"0".repeat(64)}).missing).not.toContain(key);
  expect(checkConfig({...env,SSO_JIT:"false"}).missing).toContain(key);
  const sync = {...env,[key]:"0".repeat(64)};
  for (const networks of [undefined, "0.0.0.0/0", "::/0", "invalid"])
    expect(checkConfig({...sync,SCIM_SOURCE_CIDRS:networks}).missing).toContain("SCIM_SOURCE_CIDRS");
  expect(checkConfig({...sync,SCIM_SOURCE_CIDRS:"192.0.2.0/24,2001:db8::/32"}).missing).not.toContain("SCIM_SOURCE_CIDRS");
});

it.each(["okta","google_workspace","entra_id"])("blocks lost admission settings on restart for %s", provider => {
  const env = {SSO_PROVIDER:provider, SSO_PROTOCOL:"oidc", SSO_DOMAIN:"example.test",
    PUBLIC_ORIGIN:"https://app.example.test", SSO_JIT:"true", SSO_DEFAULT_ROLE:"none",
    SSO_GROUP_ROLES:JSON.stringify({Reviewers:"viewer"}), OIDC_CLIENT_ID:"fixture",
    OIDC_CLIENT_SECRET:"fixture", OKTA_ISSUER:"https://id.example.test",
    ENTRA_TENANT_ID:"00000000-0000-4000-8000-000000000001",
    ADMIN_HASH:"s1:"+"0".repeat(32)+":"+"0".repeat(64)};
  const selection = {provider, protocol:"oidc", admission:["SSO_DEFAULT_ROLE","SSO_GROUP_ROLES"]};
  expect(checkConfig(env,selection).missing).toEqual([]);
  const report = checkConfig({...env, SSO_GROUP_ROLES:undefined, SSO_DEFAULT_ROLE:undefined,
    PUBLIC_ORIGIN:"https://app.example.test/callback"},selection);
  expect(report.missing.sort()).toEqual(["PUBLIC_ORIGIN","SSO_DEFAULT_ROLE","SSO_GROUP_ROLES"]);
  expect(checkConfig({...env,SSO_GROUP_ROLES:"[]",SSO_DEFAULT_ROLE:"admin"}).missing.sort())
    .toEqual(["SSO_DEFAULT_ROLE","SSO_GROUP_ROLES"]);
  expect(checkConfig({...env,SSO_PROTOCOL:"saml",SAML_ENTRY_POINT:"http://id.example.test"}).missing)
    .toContain("SAML_ENTRY_POINT");
});
it("rejects duplicate blank CSV answers and preserves unchanged reviews",()=>{
  const item = {question:"Access?",answer:"Yes",status:"Accepted",comment:"Checked",evidence:"a"};
  expect(()=>importAnswers("Question,Answer\nAccess?,\nAccess?,Yes",[item])).toThrow();
  expect(importAnswers("Question,Answer\nAccess?,Yes",[item]).next).toEqual([item]);
});

import {packageFiles} from "../scripts/source-digest.mjs";
import {libraries} from "./libraries.mjs";

it("ships the evidence chain verifier and its documentation",()=>{
  expect(packageFiles).toContain("scripts/verify-evidence-chain.mjs");
  expect(packageFiles).toContain("docs/EVIDENCE-INTEGRITY.md");
});

it("excludes internal drafts, review output and unapproved tooling from the release",()=>{
  const tools = ["tooling/selfhost-semgrep.yml","tooling/sast-allowlist.json","tooling/reserved-domains.json"];
  expect(packageFiles.filter(path=>/^(docs\/(ollama-drafts|xai-reviews|claude-design)|iterations|\.local-review|tooling)\//.test(path) && !tools.includes(path))).toEqual([]);
  expect(packageFiles).toContain("docs/guides/first-audit-sample.md");
});
it("keeps the proprietary library out of the illustrative catalog",()=>{
  expect(JSON.stringify(libraries).toLowerCase()).not.toContain("hi"+"trust");
});
