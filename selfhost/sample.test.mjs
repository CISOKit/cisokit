import {it, expect} from "vitest";
import {frameworkById, frameworkUnion} from "./catalog.mjs";
import {sampleSeed} from "./sample-seed.mjs";
import {sampleRoutes} from "./model.mjs";
import {awsChecks} from "./aws-checks.mjs";
import { replayChecks } from "./sample-replay.mjs";
import {checks,runChecks} from "./collectors.mjs";

const now = Date.UTC(2026,11,23);
it("serves synthetic projections without private fields or auditor routes",async()=>{
  const sample=await sampleSeed(now,replayChecks);
  for(const kind of Object.values(sampleRoutes)) {
    const path=kind==="public"?kind:"data/"+(kind==="overview"?"snapshot":kind);
    expect(sample.get(path)?.length).toBeGreaterThan(0);
  }
  expect(sample.get("data/audits")[0].draw.selected).toHaveLength(5);
  expect(sample.get("data/controls")).toHaveLength(sample.get("frameworks/state").totals.controls);
  expect(sample.get("data/policies")).toHaveLength(10);
  expect(sample.get("public")).toHaveLength(6);
  expect(JSON.stringify([...sample])).not.toMatch(/"[^"]*(email|answer|contact|policy text|object|auditor)[^"]*":/i);
  for (const path of ["export","data/auditor","search","data/people","__proto__"]) expect(sample.has(path)).toBe(false);
  expect(sample.get("coverage").totals.Partial).toBeGreaterThan(0);
  expect(sample.get("data/control-tests").every(t=>t.detail==="Recorded sample")).toBe(true);
});
it("fails closed on stale or incomplete credential reports", async()=>{
  const check=awsChecks.find(c=>c.id==="aws-credential-report");
  for (const GeneratedTime of [new Date(now-86400001),new Date(now)]) {
    const aws=async()=>({Content:Buffer.from("user,password_enabled,mfa_active\nsynthetic,true,true"),GeneratedTime});
    expect((await runChecks({aws,now},[check]))[0].result).toBe("Error");
  }
});

it("sample results equal replayed check output",async()=>{
  const sample=await sampleSeed(now,replayChecks);
  const results=await replayChecks(now,Object.fromEntries(["access","vendors","policies","risks"].map(k=>[k,sample.get("data/"+k)])));
  expect(results).toHaveLength(checks.length);
  expect(results.filter(r=>r.result==="Error")).toEqual([]);
  const links=sample.get("data/control-crosswalk");
  const controls=sample.get("data/controls");
  for(const c of controls.filter(c=>c.check))
    expect(c["Test result"]).toBe(results.find(r=>r.id===c.check).result);
  const union = frameworkUnion(sample.get("frameworks/state").loadedFrameworks.map(f=>f.id));
  for (const control of controls) {
    const timeline = sample.get("controls/"+control.id+"/timeline");
    expect(timeline.tests.map(t=>t.result)).toEqual(control["Last tested"] ? [control["Test result"]] : []);
    expect(sample.get("controls/"+control.id+"/playbook-progress")).toEqual({done:[]});
    const mapped = links.filter(l=>l.Control===control.id).map(l=>l.Requirement);
    expect(mapped).toEqual(union.controls.find(c=>c.key===control.key).requirements);
  }
  expect(sample.get("coverage").totals.Gap).toBe(0);
  const reasons=sample.get("data/evidence-mapping").map(m=>m.Rationale);
  expect(new Set(reasons).size).toBeGreaterThanOrEqual(4);
  expect(reasons.every(r=>r.startsWith("Sample rationale:"))).toBe(true);
});

it("reconciles sample cards, catalog, crosswalk and control mappings with evidence-backed coverage", async()=>{
  const sample = await sampleSeed(now,replayChecks);
  const { loadedFrameworks, controls, totals } = sample.get("frameworks/state");
  const catalog = sample.get("frameworks/catalog").filter(f=>f.loaded);
  const ready = new Set(sample.get("coverage").controls.filter(c=>c.ready).map(c=>c.id));
  expect(catalog.map(f=>f.id)).toEqual(["soc2","nist_csf","iso27001","pci_dss"]);
  expect(loadedFrameworks.map(f=>[f.id,f.totals.Covered,f.requirementCount])).toEqual([
    ["soc2",44,61],["nist_csf",61,106],["iso27001",61,93],["pci_dss",44,63],
  ]);
  expect(totals).toEqual({controls:controls.length,requirements:323});
  for (const pack of loadedFrameworks) {
    const source = frameworkById(pack.id);
    expect(pack.requirements.map(r=>r.code)).toEqual(source.requirements.map(r=>r.code));
    expect(catalog.find(f=>f.id===pack.id).requirementCount).toBe(pack.requirements.length);
    for (const row of pack.requirements) {
      const mapped = controls.filter(c=>c.requirements.some(r=>r.frameworkId===pack.id && r.requirementCode===row.code));
      expect(new Set(row.controls)).toEqual(new Set(mapped.map(c=>c.id)));
      expect(row.status).toBe(mapped.some(c=>ready.has(c.id)) ? "Covered" : "Partial");
    }
    expect(pack.totals.Covered).toBe(pack.requirements.filter(r=>r.status==="Covered").length);
    expect(pack.readiness).toBe(Math.round(100*pack.totals.Covered/pack.requirements.length));
  }
});
