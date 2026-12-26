import { projectFrameworks, stableId } from "./framework-state.mjs";
import { frameworkPacks, frameworkUnion, starterPolicies, requirementTitles, requirementCatalog, questionnaireTemplate } from "./catalog.mjs";
import { publicTrust, publishedCounts } from "./workflows.mjs";
import { plan } from "./sampling.mjs";
import { coverage, fileDeadlines } from "./coverage.mjs";
import { levels } from "./model.mjs";

// A closed set of public projections. No credentials, storage handles or tenant inputs.
export async function sampleSeed(now, replayChecks) {
  const date = days => new Date(now + days * 86400000).toISOString().slice(0,10);
  const owners = ["Operations","Engineering","Security"];
  const rank = level => levels.indexOf(level) + 1;
  const treatments = [
    "Keep disk encryption on and confirm remote wipe for every laptop.",
    "Document the failover steps and test them each quarter.",
    "Patch internet-facing systems within the agreed window.",
    "Remove access that no longer matches the person's role.",
    "Run a restore test from backup and record the result.",
    "Renew certificates before they expire and track the dates.",
    "Agree a fallback supplier for critical services.",
    "Require a second reviewer for production changes.",
    "Run phishing awareness refreshers and report suspicious mail.",
    "Limit exports of customer data and log each download"
  ];
  const policies = starterPolicies.map(({title},i)=>({id:"policy-"+i,title,Owner:owners[i%3],version:i?1:2,"Review state":i?"Approved":"In review"}));
  const registers = {
    policies, acknowledgements:Array.from({length:7},(_,i)=>({id:"ack-"+i,policy:policies[0].id,version:1})),
    vendors:["Payroll","File storage","Support","Messaging","Analytics","Training","Backups","Travel"].map((title,i)=>({
      id:"supplier-"+i,title:title+" provider",Tier:["Critical","High","Medium","Low"][i%4],Owner:owners[i%3],"Review date":date(30*i-5),Decision:i?"Approved":"Pending"
    })),
    risks:["Lost device","Service interruption","Late patch","Excess access","Missing backup","Expired certificate","Supplier outage","Unreviewed change","Phishing","Data loss"].map((title,i)=>({
      id:"risk-"+i,title,Owner:owners[i%3],Likelihood:levels[i%5],Impact:levels[(i*3+Math.floor(i/5))%5],Response:i%4===3?"Accept":"Mitigate",Treatment:treatments[i],"Residual likelihood":levels[Math.max(0,i%5-1)],"Residual impact":levels[Math.min(1,(i*3+Math.floor(i/5))%5)],"Review date":date(14),updated:date(-(2+i*2))
    })),
    access:Array.from({length:5},(_,i)=>({id:"access-"+i,title:"Account "+(i+1),System:"File storage",Reviewer:"Operations",Decision:i===4?"Pending":"Approved"})),
  };
  const results = await replayChecks(now,registers);
  const byId = new Map(results.map(r=>[r.id,r]));
  const loaded = frameworkPacks.filter(p => p.recommended && p.category !== "Starter").map(p => p.id);
  const { controls: definitions } = frameworkUnion(loaded);
  // Synthetic manual reviews supplement the replayed collector results.
  const reviewed = new Set([
    "ACC-01", "ACC-04", "ACC-05", "ACC-06", "ACC-08", "DAT-04", "DAT-05", "DAT-06", "DAT-08",
    "OPS-02", "OPS-04", "OPS-05", "OPS-06", "OPS-08", "OPS-10", "OPS-11", "OPS-12", "OPS-14",
    "GOV-04", "GOV-07", "GOV-10", "PHY-01", "PHY-03", "PPL-02", "PPL-03", "RES-03", "SUP-02",
    "PRV-01", "PRV-04", "GOV-08", "AST-03", "INC-02", "SUP-03",
  ]);
  const failed = new Set(["OPS-09", "OPS-15", "AST-02", "SUP-04"]);
  const stale = new Set(["ACC-08", "OPS-05", "OPS-11", "RES-03", "PPL-03"]);
  const controls = definitions.map(({key,title,check,procedure,cadenceDays},i)=>{
    const result = check ? byId.get(check).result : reviewed.has(key.slice(4)) ? "Passed" : failed.has(key.slice(4)) ? "Failed" : "Not run";
    return {id:stableId(key),key,title,check,Owner:owners[i%3],"Cadence days":String(cadenceDays),
      "Test procedure":procedure,"Test result":result,"Last tested":result==="Not run"?"":date(-1),Status:"Active"};
  });
  const crosswalk = definitions.flatMap((c,i)=>c.requirements.map(requirement=>({
    id:stableId(c.key+":"+requirement),title:c.title,Control:controls[i].id,Requirement:requirement
  })));
  const evidence = controls.filter(c=>c["Last tested"]).map((c,i)=>({
    id:"file-"+i,title:c.title+" review",Owner:c.Owner,Control:c.id,object:true,
    updated:date(-Math.ceil(Number(c["Cadence days"])*(stale.has(c.key.slice(4)) ? 1.2 : [0.1,0.8,0.3][i%3])))
  }));
  const mapping = evidence.map((f,i)=>({id:"map-"+i,title:f.title,Control:f.Control,Evidence:f.id,
    Rationale:"Sample rationale: "+controls.find(c=>c.id===f.Control)["Test procedure"]}));
  // The weekly review samples the files mapped to the access control.
  const accessIds = new Set(controls.filter(c=>c.key.startsWith("CTL-ACC-")).map(c=>c.id));
  const population = evidence.filter(file=>accessIds.has(file.Control));
  for (const file of population.slice(1)) mapping.push({
    id:"audit-"+file.id,title:file.title,Control:controls[0].id,Evidence:file.id,Rationale:"Sample rationale: Include this file in the quarterly access review."
  });
  const draw = plan("Weekly",population.map(file=>file.id),Buffer.from("CISOKit sample 6").toString("hex"));
  const exceptions = [{Control:controls[1].id,State:"Approved",Expires:date(14),Reason:"Replacement check scheduled"}];
  const tests = controls.filter(c=>c["Last tested"]).map(c=>({
    id:c.id+"-1",control:c.id,at:date(-1),source:"replay",recordedAt:date(-1),result:c["Test result"],detail:"Recorded sample"
  }));
  const published = controls.slice(0,6).map(c=>({
    Audience:"Public",Control:c.id,title:c.title,Statement:"We review this control every "+c["Cadence days"]+" days."
  }));
  const data = {
    controls, "control-tests":tests, "control-crosswalk":crosswalk, "evidence-mapping":mapping,
    "evidence-vault": fileDeadlines(evidence,controls,mapping,now).map(({object,...row})=>row),
    "evidence-versions":evidence.flatMap(f=>[2,1].map(Version=>({Evidence:f.id,Version,Uploaded:Version===2?f.updated:date(-45)}))),
    ...registers,
    audits:[{id:"audit",title:"Quarterly review",Control:controls[0].id,Scope:"Access and evidence",Frequency:"Weekly",draw,"Period start":date(-60),"Period end":date(30)}],
    actions:[{id:"review",title:"Review overdue payroll provider",Owner:"Operations",Status:"Open"},{id:"drift",title:"Investigate failed "+controls[1].title+" check",Owner:"Engineering",Status:"Open"}],
    snapshot:[{title:"Recorded sample",updated:date(-1),controls:controls.length,
      untested:controls.filter(c=>!c["Last tested"]).length,failed:controls.filter(c=>c["Test result"]==="Failed").length,
      missingFiles:controls.length-evidence.length,staleFiles:fileDeadlines(evidence,controls,mapping,now).filter(f=>f.freshness==="Stale").length}]
  };
  const paths = new Map(Object.entries(data).map(([kind,rows])=>["data/"+kind,rows.map(row=>({...row,source:"replay",recordedAt:row.recordedAt || date(-1)}))]));
  // Compute from the same in-memory evidence before removing storage markers for public display.
  const result = coverage({requirements:requirementTitles,controls,crosswalk,evidence,mapping,exceptions,now});
  const state = projectFrameworks(loaded,controls,result);
  paths.set("frameworks/state",state);
  paths.set("frameworks/catalog",state.frameworkCatalog);
  for (const control of controls) {
    const prefix = "controls/" + control.id;
    const files = new Set(mapping.filter(link=>link.Control===control.id).map(link=>link.Evidence));
    paths.set(prefix + "/playbook-progress", {done:[]});
    paths.set(prefix + "/timeline", {
      tests: tests.filter(test=>test.control===control.id),
      evidence: evidence.filter(file=>files.has(file.id)).map(file=>({
        evidence:file.id, title:file.title, version:2, uploaded:file.updated,
      })),
    });
  }
  paths.set("coverage",result);
  paths.set("catalog",{requirements:requirementCatalog,questionnaire:questionnaireTemplate});
  paths.set("public",publicTrust(published,controls,tests,now));
  paths.set("public/status",{areas:[],components:[{name:"Sample service",status:"Operational"}],subprocessors:[],updated:date(-1),
    counts:publishedCounts(published,controls,tests,now)});
  paths.set("vendors",paths.get("data/vendors"));
  paths.set("exceptions",exceptions);
  for (const p of policies) paths.set("policies/"+p.id+"/history",p.version===1?[{...p,updated:date(-14)}]:
    [{...p,updated:date(-1)},{...p,version:1,"Review state":"Approved",updated:date(-14)}]);
  return paths;
}
