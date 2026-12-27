import { testAddress } from "./test-address.mjs";
import { it, expect, describe } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { coverage, freshness, cadenceDays, frameworkRows } from "./coverage.mjs";
import { drawSample, sampleSize, plan, populationDigest, sampleTable } from "./sampling.mjs";
import { checks, runChecks, record, countCheck } from "./collectors.mjs";
import { collect } from "./monitor.mjs";
import { requirementCatalog, requirementTitles, starterControls, starterPolicies, questionnaireTemplate } from "./catalog.mjs";
import { sections, routes, choices, singleton, adminKinds, optionalChoices } from "./model.mjs";
import { reencrypt, rewrap, contact, shredOrder, indexedKinds } from "./keyring.mjs";
import { seal, open, index, wrapper } from "./crypto.mjs";
import { kinds as archiveKinds } from "./archive.mjs";

const DAY = 86400000;
const NOW = Date.parse("2026-12-20T12:00:00Z");
const ago = (days) => new Date(NOW - days * DAY).toISOString();
function memoryDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, rows]) => [k, new Map(rows.map((r) => [r.id, r]))]));
  const bucket = (k) => store.get(k) ?? store.set(k, new Map()).get(k);
  return {
    bucket,
    list: async (k) => [...bucket(k).values()],
    put: async (k, data, id = randomUUID()) => {
      bucket(k).set(id, { ...data, id, updated: new Date(NOW).toISOString() });
      return id;
    },
  };
}

describe("requirement coverage", () => {
  const controls = [
    { id: "c1", title: "Review access", "Test result": "Passed", "Last tested": ago(1), "Cadence days": "90" },
    { id: "c2", title: "Restore backup", "Test result": "Not run" },
  ];
  const crosswalk = [
    { Control: "c1", Requirement: "Access approval" },
    { Control: "c1", Requirement: "Periodic access review" },
    { Control: "c2", Requirement: "Recovery testing" },
  ];
  const requirements = ["Access approval", "Periodic access review", "Recovery testing", "Incident response"];
  it("maps one control to every requirement it is linked to", () => {
    const evidence = [{ id: "e1", Control: "c1", object: "o1", updated: ago(10) }];
    const result = coverage({ requirements, controls, crosswalk, evidence, now: NOW });
    expect(result.rows.map((r) => r.status)).toEqual(["Covered", "Covered", "Partial", "Gap"]);
    expect(result.totals).toEqual({ Covered: 2, Partial: 1, Gap: 1 });
    expect(result.controls.find((c) => c.id === "c1").requirements).toBe(2);
    expect(result.rows[2].controls[0].reason).toBe("Test not passed");
  });
  it("shows linked framework examples without inflating the baseline", () => {
    const evidence = [{ id: "e1", Control: "c1", object: "o1", updated: ago(10) }];
    const result = coverage({ requirements: requirementTitles, controls, crosswalk, evidence, now: NOW });
    const examples = frameworkRows(result.rows);
    expect(new Set(examples.map(r => r.library)).size).toBe(6);
    expect(examples.filter(r => r.requirement === "Access approval").map(r => r.status))
      .toEqual(["Covered", "Covered"]);
    expect(examples.find(r => r.requirement === "Risk assessment").status).toBe("Gap");
    expect(result.totals.Covered).toBe(2);
  });
  it("counts evidence linked through Evidence Mapping", () => {
    const evidence = [{ id: "e1", object: "o1", updated: ago(5) }];
    const mapping = [{ Evidence: "e1", Control: "c1" }];
    expect(coverage({ requirements, controls, crosswalk, evidence, mapping, now: NOW }).totals.Covered).toBe(2);
  });
  it("drops to partial when evidence is older than the control cadence", () => {
    const evidence = [{ id: "e1", Control: "c1", object: "o1", updated: ago(91) }];
    const result = coverage({ requirements, controls, crosswalk, evidence, now: NOW });
    expect(result.rows[0]).toMatchObject({ status: "Partial" });
    expect(result.rows[0].controls[0].reason).toBe("Evidence missing or stale");
    expect(result.freshness).toEqual({ Fresh: 0, "Due soon": 0, Stale: 1 });
  });
  it("treats evidence without a file as stale and ignores dangling links", () => {
    const evidence = [{ id: "e1", Control: "c1", updated: ago(1) }];
    const result = coverage({
      requirements,
      controls,
      crosswalk: [...crosswalk, { Control: "missing", Requirement: "Incident response" }],
      evidence,
      now: NOW,
    });
    expect(result.freshness.Stale).toBe(1);
    expect(result.rows[3].status).toBe("Gap");
  });
  it("grades freshness at 75 percent and 100 percent of cadence", () => {
    expect(freshness(ago(10), 100, NOW)).toBe("Fresh");
    expect(freshness(ago(80), 100, NOW)).toBe("Due soon");
    expect(freshness(ago(101), 100, NOW)).toBe("Stale");
    expect(freshness("not a date", 100, NOW)).toBe("Stale");
    expect(cadenceDays({ "Cadence days": "30" })).toBe(30);
    expect(cadenceDays({ "Cadence days": "0" })).toBe(365);
    expect(cadenceDays(undefined)).toBe(365);
  });
});

describe("audit sampling", () => {
  const ids = Array.from({ length: 100 }, (_, i) => "item-" + i);
  const seed = "a".repeat(32);
  it("is reproducible from the seed and independent of input order", () => {
    const first = drawSample(seed, ids, 10);
    expect(drawSample(seed, [...ids].reverse(), 10)).toEqual(first);
    expect(new Set(first).size).toBe(10);
    expect(drawSample("b".repeat(32), ids, 10)).not.toEqual(first);
    expect(() => drawSample("not hex", ids, 2)).toThrow();
  });
  it("sizes samples from the illustrative table and never exceeds the population", () => {
    expect(sampleSize("Annual", 50)).toBe(1);
    expect(sampleSize("Daily", 50)).toBe(25);
    expect(sampleSize("Many per day", 3)).toBe(3);
    expect(sampleSize("Unknown", 50)).toBe(sampleTable.Quarterly);
  });
  it("records the seed, population digest and method", () => {
    const result = plan("Weekly", ids, seed);
    expect(result).toMatchObject({ seed, size: 5, population: 100 });
    expect(result.populationSha256).toBe(populationDigest([...ids].reverse()));
    expect(result.selected).toEqual(drawSample(seed, ids, 5));
    expect(result.method).toContain("HMAC-SHA256");
    expect(plan("Weekly", ids).seed).toMatch(/^[a-f0-9]{32}$/);
  });
  it("spreads selections evenly across the population", { timeout: 30000 }, () => {
    const counts = new Map(ids.map((id) => [id, 0]));
    const rounds = 4000;
    for (let i = 0; i < rounds; i++) {
      const s = createHash("sha256").update("seed-" + i).digest("hex").slice(0, 32);
      for (const id of drawSample(s, ids, 10)) counts.set(id, counts.get(id) + 1);
    }
    const expected = (rounds * 10) / ids.length;
    for (const n of counts.values()) {
      expect(n).toBeGreaterThan(expected * 0.8);
      expect(n).toBeLessThan(expected * 1.2);
    }
  });
});

describe("continuous evidence collectors", () => {
  const ctx = (db, extra = {}) => ({
    now: NOW,
    list: (k) => db.list(k),
    inspect: async () => null,
    keyVersion: 2,
    keyCreated: ago(20),
    ...extra,
  });
  it("reports pass, fail and not run with counts only", async () => {
    const db = memoryDb({
      policies: [
        { id: "p1", title: "Access", "Review state": "Approved", version: 2 },
        { id: "p2", title: "Backup", "Review state": "Draft", version: 1 },
      ],
      actions: [
        { id: "a1", title: "Fix", "Due date": "2026-12-01", Status: "Open" },
        { id: "a2", title: "Done", "Due date": "2026-12-01", Status: "Done" },
      ],
      people: [{ id: "u1", title: "Person", Email: testAddress("gone"), Status: "Left" }],
      Users: [{ id: "u1", userName: testAddress("gone"), active: true }],
    });
    const results = Object.fromEntries(
      (await runChecks(ctx(db, { canary: async () => true }))).map((r) => [r.id, r]),
    );
    expect(results["policies-approved"]).toMatchObject({ result: "Failed", detail: "1 of 2 policies not approved" });
    expect(results["actions-overdue"]).toMatchObject({ result: "Failed", detail: "1 item past due" });
    expect(results["directory-deactivated"]).toMatchObject({ result: "Failed" });
    expect(results["instance-sealed"].result).toBe("Passed");
    expect(results["storage-private"].result).toBe("Not run");
    expect(results["key-rotation"]).toMatchObject({ result: "Passed", detail: "Data key version 2 is 20 days old" });
    expect(results["vendors-reviewed"].result).toBe("Not run");
    expect(results["export-recent"].result).toBe("Failed");
    for (const r of Object.values(results)) expect(r.detail).not.toContain(testAddress("gone"));
  });
  it("fails key rotation for old keys or disabled wrapping key rotation", async () => {
    const db = memoryDb();
    const [old] = await runChecks(ctx(db, { keyCreated: ago(400) }), checks.filter((c) => c.id === "key-rotation"));
    expect(old.result).toBe("Failed");
    const [kms] = await runChecks(
      ctx(db, { kmsRotation: async () => false }),
      checks.filter((c) => c.id === "key-rotation"),
    );
    expect(kms.result).toBe("Failed");
  });
  it("checks storage posture when a cloud bucket is configured", async () => {
    const db = memoryDb();
    const results = await runChecks(
      ctx(db, { inspect: async () => ({ encrypted: true, versioned: false, privateAccess: true }) }),
      checks.filter((c) => c.id.startsWith("storage-")),
    );
    expect(results.map((r) => r.result)).toEqual(["Passed", "Failed"]);
  });
  it("turns a thrown check into an Error result", async () => {
    const [r] = await runChecks({}, [{ id: "x", collector: "t", label: "x", run: async () => { throw Error("boom"); } }]);
    expect(r).toMatchObject({ result: "Error", detail: "Check could not complete" });
  });
  it("updates bound controls, keeps history and raises drift once", async () => {
    const db = memoryDb({ controls: [{ id: "c1", title: "Approve policies", check: "policies-approved", "Test result": "Not run" }] });
    const pass = [{ id: "policies-approved", label: "Policies", result: "Passed", detail: "ok" }];
    const fail = [{ id: "policies-approved", label: "Policies", result: "Failed", detail: "1 not approved" }];
    let out = await record(db, pass, NOW);
    await db.put("snapshot", { checks: out.state }, singleton);
    expect(db.bucket("controls").get("c1")["Test result"]).toBe("Passed");
    expect(db.bucket("control-tests").size).toBe(1);
    out = await record(db, fail, NOW + 60000);
    await db.put("snapshot", { checks: out.state }, singleton);
    expect(out.drift).toBe(1);
    expect(db.bucket("controls").get("c1")["Test result"]).toBe("Failed");
    expect([...db.bucket("actions").values()]).toHaveLength(1);
    expect([...db.bucket("observations").values()][0]).toMatchObject({ check: "policies-approved", previous: "Passed" });
    out = await record(db, pass, NOW + 120000);
    await db.put("snapshot", { checks: out.state }, singleton);
    out = await record(db, fail, NOW + 180000);
    expect(out.drift).toBe(1);
    expect([...db.bucket("observations").values()]).toHaveLength(2);
    // The first action is still open, so the second regression does not open another.
    expect([...db.bucket("actions").values()]).toHaveLength(1);
  });
  it("records a first test when setup binds an already passing check", async () => {
    const db = memoryDb({});
    const results = [{id:"instance-sealed", label:"Canary", result:"Passed", detail:"ok"}];
    const initial = await record(db, results, NOW);
    await db.put("snapshot", {checks:initial.state}, singleton);
    await db.put("controls", {title:"Storage", check:"instance-sealed", "Test result":"Not run"}, "new");
    await record(db, results, NOW + 1000);
    await record(db, results, NOW + 2000);
    expect(await db.list("control-tests")).toHaveLength(1);
    expect((await db.list("control-tests"))[0]).toMatchObject({control:"new",result:"Passed"});
  });
  it("writes the overview snapshot", async () => {
    const db = memoryDb({ controls: [{ id: "c1", title: "Control", "Test procedure": "Run", "Test result": "Failed" }], "evidence-vault": [{ id: "e1" }] });
    const result = await collect(db, { now: NOW, keyVersion: 1, keyCreated: ago(1), canary: async () => true });
    expect(result).toMatchObject({ controls: 1, failed: 1, missingFiles: 1, reachable: true });
    expect(db.bucket("snapshot").get(singleton).checks["instance-sealed"].result).toBe("Passed");
    expect(result.title).toMatch(/automated check/);
  });
});

describe("starter catalog and model", () => {
  it("links every starter control to known requirements", () => {
    for (const c of starterControls) {
      expect(c.requirements.length).toBeGreaterThan(0);
      for (const r of c.requirements) expect(requirementTitles).toContain(r);
      expect(c.cadenceDays).toBeGreaterThan(0);
      if (c.check) expect(checks.map((k) => k.id)).toContain(c.check);
    }
    expect(new Set(starterControls.map((c) => c.key)).size).toBe(starterControls.length);
    expect(new Set(requirementTitles).size).toBe(requirementCatalog.length);
  });
  it("keeps requirement titles saved by earlier releases", () => {
    for (const legacy of ["Access approval", "Access removal", "Recovery testing", "Data protection", "Supplier review", "Incident response"])
      expect(choices.Requirement).toContain(legacy);
  });
  it("ships ten starter policies and a supplier questionnaire", () => {
    expect(starterPolicies).toHaveLength(10);
    expect(questionnaireTemplate.length).toBeGreaterThanOrEqual(8);
  });
  it("routes every surface and exports every kind", () => {
    for (const kind of Object.keys(sections)) {
      expect(routes).toContain(kind);
      expect(archiveKinds).toContain(kind);
    }
    for (const page of ["overview", "setup", "system", "hosting", "help", "public"]) expect(routes).toContain(page);
    for (const k of adminKinds) expect(Object.keys(sections)).toContain(k);
    for (const f of optionalChoices) expect(Object.values(sections).flat()).toContain(f);
  });
  it("keeps user-facing catalog copy free of dashes, framework names and hype", () => {
    const copy = JSON.stringify({ requirementCatalog, starterControls, starterPolicies, questionnaireTemplate, sections, choices });
    expect(copy).not.toMatch(new RegExp("[\\u2013\\u2014]"));
    expect(copy).not.toMatch(/\b(nist|hipaa|iso ?27001|soc ?2|pci|gdpr|fedramp|cmmc)\b/i);
    expect(copy).not.toMatch(/\b(seamless|effortless|unlock|supercharge|revolutionary|game-changing)\b/i);
  });
});

describe("key lifecycle", () => {
  const tenantA = randomUUID(),
    tenantB = randomUUID();
  const rowsFor = (tenant, key, version) =>
    [
      { kind: "people", id: randomUUID(), data: { title: "Person", Email: testAddress("Person") } },
      { kind: "controls", id: randomUUID(), data: { title: "Control" } },
    ].map((r) => ({ ...r, version, ciphertext: seal(key, [tenant, r.kind, r.id, version], JSON.stringify(r.data)) }));
  it("re-encrypts every row under the next version and recomputes blind indexes", () => {
    const v1 = randomBytes(32),
      v2 = randomBytes(32);
    const rows = rowsFor(tenantA, v1, 1);
    const out = reencrypt({ tenant: tenantA, rows, keys: new Map([[1, v1]]), nextVersion: 2, nextKey: v2 });
    for (const [i, r] of out.entries()) {
      expect(r.version).toBe(2);
      expect(JSON.parse(open(v2, [tenantA, r.kind, r.id, 2], r.ciphertext))).toEqual(rows[i].data);
      expect(() => open(v1, [tenantA, r.kind, r.id, 2], r.ciphertext)).toThrow();
      expect(() => open(v2, [tenantA, r.kind, r.id, 1], r.ciphertext)).toThrow();
    }
    expect(out[0].terms.length).toBeGreaterThan(0);
    expect(out[0].lookup).toBe(index(v2, testAddress("person")));
    expect(out[1].lookup).toBeNull();
  });
  it("keeps tenants apart even when a key is reused by mistake", () => {
    const key = randomBytes(32);
    const rows = rowsFor(tenantA, key, 1);
    expect(() => reencrypt({ tenant: tenantB, rows, keys: new Map([[1, key]]), nextVersion: 2, nextKey: randomBytes(32) })).toThrow();
    for (const r of rows) expect(() => open(key, [tenantB, r.kind, r.id, 1], r.ciphertext)).toThrow();
    expect(() => reencrypt({ tenant: tenantA, rows, keys: new Map(), nextVersion: 2, nextKey: key })).toThrow();
  });
  it("rewraps key rows under a new wrapping key", async () => {
    const dek = randomBytes(32);
    const oldKek = randomBytes(32),
      newKek = randomBytes(32);
    const from = (v) => wrapper(tenantA, v, oldKek);
    const to = (v) => wrapper(tenantA, v, newKek);
    const rows = [{ version: 1, wrapped: await from(1).wrap(dek) }];
    const [moved] = await rewrap(rows, from, to);
    expect(await to(1).unwrap(moved.wrapped)).toEqual(dek);
    expect(() => from(1).unwrap(moved.wrapped)).toThrow();
    expect(() => wrapper(tenantB, 1, newKek).unwrap(moved.wrapped)).toThrow();
  });
  it("shreds records before key rows inside one transaction", () => {
    expect(shredOrder.indexOf("records")).toBeLessThan(shredOrder.indexOf("tenant_keys"));
    expect(shredOrder).toContain("transient");
  });
  it("indexes contact fields only when present", () => {
    expect(contact("people", { Email: " " })).toBeUndefined();
    expect(contact("vendors", { "Contact email": testAddress("v") })).toBe(testAddress("v"));
    expect(contact("controls", { title: "x" })).toBeUndefined();
    expect(indexedKinds).toContain("trust-requests");
  });
});

describe("evidence deadlines and directory monitoring", () => {
  it("uses upload time and the strictest mapping, once per expired object", async () => {
    const db = memoryDb({
      controls: [{id:"a","Cadence days":"90"}, {id:"b","Cadence days":"7"}],
      "evidence-mapping": [{id:"m",Control:"b",Evidence:"e"}],
      "evidence-vault": [{id:"e",title:"Backup log", Control:"a",object:"first",uploadedAt:ago(8),updated:ago(1)}],
    });
    for (const now of [NOW,NOW+60000]) {
      expect((await collect(db,{now},[])).staleFiles).toBe(1);
    }
    expect(await db.list("actions")).toHaveLength(1);
    const [file] = await db.list("evidence-vault");
    await db.put("evidence-vault",{...file,object:"second",uploadedAt:ago(0)},"e");
    expect((await collect(db,{now:NOW},[])).staleFiles).toBe(0);
    expect((await collect(db,{now:NOW+8*DAY},[])).staleFiles).toBe(1);
    expect(await db.list("actions")).toHaveLength(2);
  });
  it("rejects malformed provider counts without exposing the provider response", async () => {
    for (const payload of [{ total: 1, violations: 2 }, { total: -1, violations: 0 }, { total: 1, violations: "private" }]) {
      const check = countCheck({ id: "fleet", collector: "inventory", label: "Fleet", read: async () => payload });
      const [result] = await runChecks({}, [check]);
      expect(result).toMatchObject({result: "Error", detail: "Check could not complete"});
    }
  });
  it("routes every collection write through the locked repository", async () => {
    const scoped = memoryDb();
    const outer = { withCollectionLock: run => run(scoped) };
    await collect(outer, {now: NOW}, []);
    expect(scoped.bucket("snapshot").has(singleton)).toBe(true);
  });
  it("reports only counts of distinct inactive SCIM members", async () => {
    const db = memoryDb({Users:[{id:"u",active:true},{id:"retired",active:false}],
      Groups:[{id:"g",members:[{value:"u"},{value:"retired"},{value:"retired"}]}]});
    const [result] = await runChecks(db, checks.filter(c => c.id === "directory-inactive-members"));
    expect(result).toMatchObject({result:"Failed",detail:"1 of 2 need review"});
    expect(JSON.stringify(result)).not.toContain("retired");
  });
});
it("counts incomplete inventory without exposing asset details", async () => {
  const inventory = checks.filter(c => c.id === "asset-inventory");
  const run = async assets => (await runChecks({list:async () => assets}, inventory))[0];
  expect((await run([])).result).toBe("Not run");
  const good = {Owner:"Example team", Location:"Synthetic office"};
  expect((await run([good])).result).toBe("Passed");
  expect(await run([good, {...good, Owner:" "}, {}])).toMatchObject({result:"Failed", detail:"2 of 3 need review"});
});

it("requires the active roster to acknowledge the current version", async () => {
  const policies = [{id:"p", version:2, "Review state":"Approved"}];
  const people = [{Email:testAddress("staff")}, {Email:testAddress("former"), Status:"Left"}];
  const acknowledgements = ["Operator",testAddress("former")].map(actor => ({actor, policy:"p", version:2}));
  const data = {policies, people, acknowledgements};
  const run = async () => (await runChecks({list:async k => data[k]}, checks.filter(c => c.id === "policies-acknowledged")))[0];
  acknowledgements.push({actor:testAddress("staff"), policy:"p", version:1});
  expect((await run()).result).toBe("Failed");
  acknowledgements.push({actor:testAddress("STAFF"), policy:"p", version:2});
  expect((await run()).result).toBe("Passed");
  people.push({Email:""});
  expect((await run()).result).toBe("Failed");
  people.length = 0;
  expect((await run()).result).toBe("Not run");
});
