import { starterPolicies, requirementTitles, requirementCatalog, questionnaireTemplate } from "./catalog.mjs";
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
  const bindings = [
    "idp-admin-count","directory-deactivated","export-recent","aws-rds-encrypted",
    "vendors-reviewed",null,"idp-mfa-enrolled","access-review-current","asset-inventory",
    "github-review","github-alerts","aws-cloudtrail","policies-acknowledged","policies-approved",
    "risks-reviewed","aws-access-key-age","aws-admin-ports","storage-versioned"
  ];
  const controls = requirementTitles.map((title,i)=>{
    const check = bindings[i];
    const result = check ? byId.get(check).result : "Not run";
    return {id:"control-"+i,title,check,Owner:owners[i%3],"Cadence days":"30",
      "Test result":result,"Last tested":result==="Not run"?"":date(-1),Status:"Active"};
  });
  // Incident response has no supporting control yet. Keep this gap visible.
  const related = {0:[6,7],1:[0,7],3:[15,16],6:[0,16],9:[10,16],11:[16]};
  const crosswalk = controls.flatMap((c,i)=> i===5 ? [] : [i,...(related[i]??[])].map(j=>({
    id:"link-"+i+"-"+j,title:c.title,Control:c.id,Requirement:requirementTitles[j]
  })));
  const evidence = controls.slice(0,12).map((c,i)=>({
    id:"file-"+i, title:/\breview$/i.test(c.title) ? c.title+" record" : c.title+" review", Owner:c.Owner, Control:c.id, object:true, updated:date(-[3,25,35,9][i%4])
  }));
  const mapping = evidence.map((f,i)=>({id:"map-"+i,title:f.title,Control:f.Control,Evidence:f.id,Rationale:"Sample rationale: "+requirementCatalog[i].text}));
  // The weekly review samples the files mapped to the access control.
  const population = evidence.slice(0,8);
  for (const file of population.slice(1)) mapping.push({
    id:"audit-"+file.id,title:file.title,Control:controls[0].id,Evidence:file.id,Rationale:"Sample rationale: Include this file in the quarterly access review."
  });
  const draw = plan("Weekly",population.map(file=>file.id),Buffer.from("CISOKit sample 6").toString("hex"));
  const exceptions = [{Control:controls[1].id,State:"Approved",Expires:date(14),Reason:"Replacement check scheduled"}];
  const tests = controls.filter(c=>c["Last tested"]).map(c=>({
    id:c.id+"-1",control:c.id,at:date(-1),source:"replay",recordedAt:date(-1),result:c["Test result"],detail:"Recorded sample"
  }));
  const published = controls.slice(0,6).map(c=>({
    Audience:"Public",Control:c.id,title:c.title,Statement:"We review this control every 30 days."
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
  paths.set("coverage",coverage({requirements:requirementTitles,controls,crosswalk,evidence,mapping,exceptions,now}));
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
