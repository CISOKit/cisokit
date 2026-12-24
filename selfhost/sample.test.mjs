import {it, expect} from "vitest";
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
  expect(sample.get("data/controls")).toHaveLength(18);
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
  expect(controls.filter(c=>links.filter(l=>l.Control===c.id).length>=3).length).toBeGreaterThanOrEqual(5);
  expect(sample.get("coverage").totals.Gap).toBeGreaterThan(0);
  const reasons=sample.get("data/evidence-mapping").map(m=>m.Rationale);
  expect(new Set(reasons).size).toBeGreaterThanOrEqual(4);
  expect(reasons.every(r=>r.startsWith("Sample rationale:"))).toBe(true);
});
