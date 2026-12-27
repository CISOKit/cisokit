import { beforeAll, beforeEach, afterAll, it, expect, describe, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { seal, open } from "./crypto.mjs";
import { testAddress } from "./test-address.mjs";
import { frameworkPacks, frameworkById, frameworkUnion, controlMappings, sharedControls, normalizePack, frameworkCategories, frameworkSummary } from "./frameworks/index.mjs";
import { libraries } from "./libraries.mjs";
import { sharedCore } from "./shared.mjs";
import { requirementCatalog, starterControls, frameworkPacks as catalogPacks } from "./catalog.mjs";
import { requirements as baselineRequirements } from "./model.mjs";
import { frameworkSelection, loadFrameworks, requirementId, stableId } from "./framework-packs.mjs";
import { kinds } from "./archive.mjs";
import { packageFiles } from "../scripts/source-digest.mjs";

describe("framework packs", () => {
  const count = id => frameworkById(id).requirementCount;
  it("loads every pack with its real requirement counts", () => {
    expect(frameworkPacks.map(p => p.id)).toEqual(["essentials", "soc2", "nist_csf", "iso27001", "cis_v8", "pci_dss", "glba",
      "nydfs_500", "hipaa", "gdpr", "ccpa_cpra", "iso27701", "iso42001", "eu_ai_act", "nist_800_53", "nist_800_171", "cmmc_2",
      "fedramp_moderate", "govramp", "csa_ccm", "owasp_asvs", "dora", "nis2"]);
    expect(catalogPacks).toBe(frameworkPacks);
    expect(count("essentials")).toBe(20);
    expect(frameworkById("essentials").controlCount).toBe(18);
    expect(count("soc2")).toBeGreaterThanOrEqual(60);
    expect(count("nist_csf")).toBe(106);
    expect(count("iso27001")).toBe(93);
    expect(count("hipaa")).toBeGreaterThanOrEqual(40);
    expect(count("nist_800_53")).toBeGreaterThanOrEqual(90);
    const pci = frameworkById("pci_dss");
    expect(pci.domains).toHaveLength(12);
    expect(new Set(pci.requirements.map(r => r.code.split(".")[0]))).toEqual(new Set(Array.from({length:12},(_, i)=>String(i+1))));
    expect(pci.requirementCount).toBeGreaterThanOrEqual(60);
  });
  it("covers the six CSF functions and the four Annex A themes", () => {
    expect(frameworkById("nist_csf").domains.map(d => d.name)).toEqual(["Govern", "Identify", "Protect", "Detect", "Respond", "Recover"]);
    expect(frameworkById("iso27001").domains.map(d => d.requirementCount)).toEqual([37, 8, 14, 34]);
    expect(frameworkById("nist_800_53").domains).toHaveLength(20);
  });
  it("ships at least 22 standard frameworks plus Essentials, each with picker metadata", () => {
    const formal = frameworkPacks.filter(p => p.id !== "essentials");
    expect(formal.length).toBeGreaterThanOrEqual(22);
    expect(new Set(frameworkPacks.map(p => p.id)).size).toBe(frameworkPacks.length);
    for (const pack of frameworkPacks) {
      expect(frameworkCategories, pack.id).toContain(pack.category);
      for (const field of ["id", "name", "shortName", "version", "description"]) expect(pack[field], pack.id + " " + field).toBeTruthy();
      expect(typeof pack.recommended, pack.id).toBe("boolean");
      expect(pack.description.length, pack.id).toBeGreaterThan(60);
      expect(pack.requirementCount, pack.id).toBeGreaterThanOrEqual(pack.id === "essentials" ? 20 : 25);
      expect(frameworkSummary(pack)).toMatchObject({ id: pack.id, category: pack.category, loaded: false });
    }
    expect(frameworkById("essentials").category).toBe("Starter");
    expect(formal.filter(p => p.recommended).map(p => p.id)).toEqual(["soc2", "nist_csf", "iso27001", "pci_dss"]);
    // Every picker category except Starter has at least one standard framework.
    for (const category of frameworkCategories.filter(c => c !== "Starter"))
      expect(formal.some(p => p.category === category), category).toBe(true);
    expect(() => normalizePack({ id: "x", name: "X", shortName: "X", version: "1", description: "X", recommended: false,
      category: "Unknown", groups: [["A", [["1", "T", "S", "ACC-01"]]]] })).toThrow();
  });
  it("keeps the authentic structure of each standard", () => {
    const domains = id => frameworkById(id).domains.length;
    expect(domains("cis_v8")).toBe(18);
    expect(domains("csa_ccm")).toBe(17);
    expect(domains("owasp_asvs")).toBe(14);
    expect(domains("nist_800_171")).toBe(14);
    expect(domains("fedramp_moderate")).toBe(18);
    expect(domains("govramp")).toBe(19);
    expect(new Set(frameworkById("nist_csf").requirements.map(r => r.code.split("-")[0])).size).toBe(22);
    expect(count("nist_800_171")).toBe(110);
    const cmmc = frameworkById("cmmc_2");
    expect(cmmc.requirementCount).toBe(110);
    expect(cmmc.requirements.filter(r => r.code.includes(".L1-"))).toHaveLength(17);
    expect(cmmc.requirements.find(r => r.code === "AC.L1-3.1.1")).toBeTruthy();
    expect(cmmc.requirements.find(r => r.code === "SC.L2-3.13.11").controls).toEqual(["CTL-DAT-10"]);
    const codes = id => frameworkById(id).requirements.map(r => r.code);
    expect(codes("soc2")).toEqual(expect.arrayContaining(["CC1.1", "CC9.2", "A1.1", "C1.1", "PI1.1", "P1.1"]));
    expect(codes("gdpr")).toEqual(expect.arrayContaining(["Art. 5(1)(a)", "Art. 25", "Art. 32", "Art. 33", "Art. 35"]));
    expect(codes("dora")).toEqual(expect.arrayContaining(["Art. 5", "Art. 19", "Art. 28(3)", "Art. 30"]));
    expect(codes("nis2").filter(c => /^Art\. 21\(2\)\([a-j]\)$/.test(c))).toHaveLength(10);
    expect(codes("eu_ai_act")).toEqual(expect.arrayContaining(["Art. 4", "Art. 9", "Art. 14", "Art. 50(1)"]));
    expect(codes("iso42001").every(c => /^A\.\d+\./.test(c))).toBe(true);
    expect(codes("iso42001")).toHaveLength(38);
    expect(codes("csa_ccm").map(c => c.split("-")[0]).filter((v, i, a) => a.indexOf(v) === i)).toHaveLength(17);
  });
  it("keeps the Essentials starter set intact", () => {
    expect(requirementCatalog).toHaveLength(20);
    expect(starterControls).toHaveLength(18);
    expect(sharedControls.slice(0, 18).map(c => c.key)).toEqual(starterControls.map(c => c.key));
    const essentials = frameworkById("essentials");
    expect(essentials.requirements.map(r => r.code).sort()).toEqual(requirementCatalog.map(r => r.id));
    for (const r of essentials.requirements) {
      const title = requirementCatalog.find(row => row.id === r.code).title;
      expect(r.controls).toEqual(starterControls.filter(c => c.requirements.includes(title)).map(c => c.key));
    }
  });
  it("links every requirement to known shared controls and every shared control to baseline requirements", () => {
    const keys = new Set(sharedControls.map(c => c.key));
    expect(keys.size).toBe(sharedControls.length);
    for (const pack of frameworkPacks) {
      expect(new Set(pack.requirements.map(r => r.code)).size, pack.id).toBe(pack.requirementCount);
      for (const r of pack.requirements) {
        expect(r.controls.length, pack.id + " " + r.code).toBeGreaterThan(0);
        for (const key of r.controls) expect(keys.has(key), key).toBe(true);
        expect(r.guidance.map(g => g.key)).toEqual(r.controls);
        for (const guide of r.guidance) {
          expect(guide.evidencePrompt).toMatch(/^Attach /);
          expect(guide.cadenceDays).toBeGreaterThan(0);
          expect(guide.procedure.length).toBeGreaterThan(20);
        }
      }
    }
    for (const c of sharedControls) {
      expect(c.requirements.length, c.key).toBeGreaterThan(0);
      for (const title of c.requirements) expect(baselineRequirements).toContain(title);
      expect(c.cadenceDays).toBeGreaterThanOrEqual(1);
      expect(c.procedure.length).toBeGreaterThan(20);
    }
    // Every shared control is used by at least one formal framework.
    const used = new Set(frameworkPacks.filter(p => p.id !== "essentials").flatMap(p => p.controlKeys));
    expect(sharedControls.filter(c => !used.has(c.key))).toEqual([]);
  });
  it("loads every mapping with unique, reproducible record IDs", async () => {
    const records = new Map();
    const store = {
      list: kind => records.get(kind) ?? [],
      put(kind, data, id) {
        if (kind === "events") return;
        if (!records.has(kind)) records.set(kind, []);
        records.get(kind).push({ ...data, id });
      },
    };
    const ids = frameworkPacks.map(p => p.id);
    await loadFrameworks(store, ids, "test");
    const controls = new Map(store.list("controls").map(c => [c.id, c.key]));
    expect(controls.size).toBe(sharedControls.length);
    for (const c of sharedControls) expect(controls.get(stableId(c.key))).toBe(c.key);
    const rows = store.list("framework-requirements");
    expect(rows).toHaveLength(frameworkPacks.flatMap(p => p.requirements).length);
    for (const row of rows) {
      expect(row.id).toBe(requirementId(row.framework, row.code));
      expect(row.controls.map(id => controls.get(id))).toEqual(row.keys);
      expect(new Set(row.controls).size).toBe(row.controls.length);
    }
    const links = store.list("control-crosswalk");
    expect(links).toHaveLength(sharedControls.flatMap(c => c.requirements).length);
    for (const link of links) {
      expect(baselineRequirements).toContain(link.Requirement);
      expect(link.id).toBe(stableId(controls.get(link.Control) + ":" + link.Requirement));
    }
    const all = [...records.values()].flat();
    expect(new Set(all.map(r => r.id)).size).toBe(all.length);
    expect(await loadFrameworks(store, ids.reverse(), "test")).toEqual({ addedControls: 0, addedLinks: 0, addedRequirements: 0 });
  });
  it("resolves every illustrative reference to a current pack requirement", () => {
    for (const { library, links } of libraries) {
      const pack = frameworkPacks.find(p => p.shortName === library);
      const codes = new Set(pack.requirements.map(r => r.code));
      for (const { ref } of links) expect(codes.has(ref), library + " " + ref).toBe(true);
    }
  });
  it("rejects incomplete or unknown links", () => {
    const base = {category:"Starter", id:"x", name:"X", shortName:"X", version:"1", description:"X", recommended:false};
    expect(() => normalizePack({...base, groups:[["A", [["1", "T", "S", "ACC-01 ACC-01"]]]]})).toThrow(/Duplicate control link/);
    expect(() => normalizePack({...base, groups:[["A", [["1", "T", "S", "ACC-99"]]]]})).toThrow();
    expect(() => normalizePack({...base, groups:[["A", [["1", "T", "S", ""]]]]})).toThrow();
    expect(() => normalizePack({...base, groups:[["A", [["1", "T", "S", "ACC-01"], ["1", "T", "S", "ACC-01"]]]]})).toThrow();
  });
  it("ships no restricted names and no long dashes in framework data", () => {
    const term = (...parts) => parts.join("");
    const banned = [term("af", "stud"), term("free ", "forever"), term("fa", "ir"), term("hi", "trust"), term("harbor", "line"), term("boise", "cyber"), term("boul", "der"),
      term("hal", "cyon"), term("clear", "way"), term("telle", "scope"), term("van", "ta"), term("dra", "ta"),
      term("zen", "grc"), term("thoro", "pass"), term("security", "blox"), term("supabase", ".co"), term("stripe", ".com")];
    const dashes = new RegExp("[" + String.fromCharCode(0x2013) + String.fromCharCode(0x2014) + "]");
    const files = [...readdirSync("selfhost/frameworks").map(f => "selfhost/frameworks/" + f), "selfhost/framework-packs.mjs"];
    const texts = [...files.map(f => readFileSync(f, "utf8")), JSON.stringify(frameworkPacks), JSON.stringify(sharedControls)];
    for (const text of texts) {
      const lower = text.toLowerCase();
      for (const word of banned) expect(lower.includes(word), word).toBe(false);
      expect(text).not.toMatch(dashes);
      for (const phrase of [term("internal use", " only"), term("free to self-host", " for internal use")])
        expect(lower.includes(phrase), phrase).toBe(false);
    }
  });
  it("packages the framework modules with the release and archives loaded frameworks", () => {
    for (const f of readdirSync("selfhost/frameworks")) {
      expect(packageFiles).toContain("selfhost/frameworks/" + f);
      expect(sharedCore).toContain("selfhost/frameworks/" + f);
      expect(readFileSync("docs/CLOUD_PARITY_UPGRADE_PLAN.md", "utf8")).toContain("selfhost/frameworks/" + f);
    }
    expect(kinds).toEqual(expect.arrayContaining(["frameworks", "framework-requirements"]));
    expect(readFileSync(".dockerignore", "utf8")).toContain("!selfhost/frameworks/*.mjs");
    expect(readFileSync("Dockerfile", "utf8").match(/COPY selfhost\/frameworks\//g)).toHaveLength(2);
  });
});

describe("crosswalk deduplication", () => {
  const four = ["soc2", "nist_csf", "iso27001", "pci_dss"];
  it("maps overlapping requirements to one shared control", () => {
    const union = frameworkUnion(four);
    const sum = four.reduce((n, id) => n + frameworkById(id).controlCount, 0);
    expect(new Set(union.controls.map(c => c.key)).size).toBe(union.controls.length);
    expect(union.controls.length).toBeLessThan(sum);
    expect(union.controls.length).toBeLessThanOrEqual(sharedControls.length);
    expect(union.requirements).toHaveLength(four.reduce((n, id) => n + frameworkById(id).requirementCount, 0));
    // Multi-factor sign-in satisfies a requirement in each of the four frameworks.
    const mfa = controlMappings("CTL-ACC-05", union.packs);
    expect(new Set(mfa.map(m => m.frameworkId))).toEqual(new Set(four));
    expect(mfa.find(m => m.frameworkId === "iso27001" && m.requirementCode === "A.8.5")).toBeTruthy();
    expect(mfa.find(m => m.frameworkId === "pci_dss" && m.requirementCode === "8.4")).toBeTruthy();
    // The Essentials audit trail control is reused instead of copied.
    const trail = controlMappings("CTL-OPS-04", union.packs);
    expect(new Set(trail.map(m => m.frameworkId))).toEqual(new Set(four));
  });
  it("deduplicates shared controls across every framework at once", () => {
    const all = frameworkPacks.map(p => p.id);
    const union = frameworkUnion(all);
    const keys = union.controls.map(c => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(union.controls).toHaveLength(sharedControls.length);
    expect(union.linkCount).toBeGreaterThan(union.controls.length * 5);
    expect(union.requirements).toHaveLength(frameworkPacks.reduce((n, p) => n + p.requirementCount, 0));
    // One multi-factor control satisfies a requirement in most frameworks.
    const mfa = new Set(controlMappings("CTL-ACC-05").map(m => m.frameworkId));
    expect(mfa.size).toBeGreaterThanOrEqual(15);
    for (const id of ["soc2", "nist_csf", "iso27001", "pci_dss", "cis_v8", "nist_800_171", "cmmc_2", "nis2", "glba", "nydfs_500"]) expect(mfa.has(id), id).toBe(true);
    // Breach notice is shared by the regulations with reporting deadlines.
    const notice = new Set(controlMappings("CTL-INC-01").map(m => m.frameworkId));
    for (const id of ["gdpr", "nis2", "dora", "nydfs_500", "glba", "hipaa", "fedramp_moderate"]) expect(notice.has(id), id).toBe(true);
    // AI governance controls are shared by the EU AI Act and ISO 42001.
    const oversight = new Set(controlMappings("CTL-AIG-04").map(m => m.frameworkId));
    for (const id of ["eu_ai_act", "iso42001", "gdpr"]) expect(oversight.has(id), id).toBe(true);
  });
  it("accepts only known, unique framework ids", () => {
    expect(frameworkSelection({frameworks:["soc2", "pci_dss"]})).toEqual(["soc2", "pci_dss"]);
    for (const body of [null, {}, {frameworks:[]}, {frameworks:"soc2"}, {frameworks:["soc2", "soc2"]}, {frameworks:["unknown"]}, {frameworks:[1]}])
      expect(frameworkSelection(body)).toBeNull();
  });
});

// Real Express routes on loopback. Persistence, storage and collectors are fixtures.
const tenant = randomUUID(), key = randomBytes(32), objects = new Map(), rows = new Map(), sessions = new Map();
const bucket = kind => rows.get(kind) ?? rows.set(kind, new Map()).get(kind);
const db = {
  reserveLogin: async () => true,
  resetLogin: async () => {},
  list: async kind => [...bucket(kind).values()],
  lockRecord: async (kind, id) => bucket(kind).get(id) ?? null,
  put: async (kind, data, id = randomUUID()) => {
    bucket(kind).set(id, {...data, id, updated: new Date()});
    return id;
  },
  transaction: async work => work(db),
  withCollectionLock: async work => work(db),
  remember: async (kind, id, value) => sessions.set(kind + id, value),
  recall: async (kind, id, consume) => {
    const value = sessions.get(kind + id);
    if (consume) sessions.delete(kind + id);
    return value && {...value};
  },
};
vi.mock("./db.mjs", () => ({
  tenant, secret: () => randomUUID(),
  initialize: async () => ({version:1, key, keys:new Map([[1, key]])}), repository: () => db,
  tx: async work => work({query: async () => ({rows: []})}),
}));
vi.mock("./runtime.mjs", () => ({collectorContext: () => ({})}));
vi.mock("./monitor.mjs", () => ({collect: async () => {}}));
vi.mock("./storage.mjs", () => ({
  check: async () => {}, inspect: async () => null,
  upload: async (ring, id, bytes) => objects.set(id, seal(key, [tenant, "objects", id, 1], bytes)),
  download: async (ring, id) => open(key, [tenant, "objects", id, 1], objects.get(id)),
}));
// Directory roles come from the synthetic address local part.
vi.mock("./auth.mjs", async original => ({...await original(),
  roleFor: async (env, store, email) => email.split("@")[0]}));

let server, app, base, origin;
const sid = {admin:randomUUID(), editor:randomUUID(), viewer:randomUUID(), auditor:randomUUID()};
const as = role => "sid=" + sid[role];
beforeAll(async () => {
  server = createServer((req, res) => app(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  base = origin + "/api/";
  vi.stubEnv("PUBLIC_ORIGIN", origin);
  vi.stubEnv("SAMPLE_WORKSPACE", "off");
  vi.stubEnv("TRUST_CRM_URL", "");
  vi.stubEnv("SSO_PROVIDER", "local");
  vi.stubEnv("ADMIN_HASH", ["s1", randomBytes(16).toString("hex"), randomBytes(32).toString("hex")].join(":"));
});
beforeEach(async () => {
  const {createApi} = await import("./api.mjs");
  app = await createApi();
  rows.clear();
  objects.clear();
  sessions.clear();
  await db.remember("session", sid.admin, {local:true});
  await db.remember("session", sid.editor, {email:testAddress("editor")});
  await db.remember("session", sid.viewer, {email:testAddress("viewer")});
  await db.remember("session", sid.auditor, {email:testAddress("auditor")});
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve => server.close(resolve));
});
async function call(path, {body, method = body === undefined ? "GET" : "POST", cookie = as("admin"), status = 200, headers = {}} = {}) {
  const response = await fetch(base + path, {method, headers:{origin, cookie, "content-type":"application/json", ...headers},
    body: body === undefined ? undefined : JSON.stringify(body)});
  expect(response.status, method + " " + path).toBe(status);
  return status === 200 ? response.json() : null;
}
const four = ["soc2", "nist_csf", "iso27001", "pci_dss"];

describe("framework API", () => {
  it("returns the catalog with accurate loaded state", async () => {
    const catalog = await call("frameworks/catalog", {cookie:as("viewer")});
    expect(catalog.map(f => f.id)).toEqual(frameworkPacks.map(p => p.id));
    for (const f of catalog) {
      expect(Object.keys(f).sort()).toEqual(["category", "controlCount", "description", "domains", "id", "loaded", "name", "recommended", "requirementCount", "shortName", "version"]);
      expect(f.loaded).toBe(false);
      expect(f.requirementCount).toBe(frameworkById(f.id).requirementCount);
    }
    await call("frameworks/load", {body:{frameworks:["soc2", "iso27001"]}});
    const after = await call("frameworks/catalog");
    expect(after.filter(f => f.loaded).map(f => f.id)).toEqual(["soc2", "iso27001"]);
  });
  it("loads several frameworks idempotently without duplicating shared controls", async () => {
    const first = await call("frameworks/load", {body:{frameworks:four}});
    const union = frameworkUnion(four);
    expect(first.loadedFrameworks).toEqual(four);
    expect(first.addedControls).toBe(union.controls.length);
    expect(first.totalControls).toBe(union.controls.length);
    expect(first.addedRequirements).toBe(union.requirements.length);
    expect(first.totalRequirements).toBe(union.requirements.length);
    expect(first.sharedControlLinks).toBeGreaterThan(0);
    expect(first.frameworks.map(f => f.id)).toEqual(four);
    const controls = (await db.list("controls")).length;
    const crosswalk = (await db.list("control-crosswalk")).length;
    const requirementRows = (await db.list("framework-requirements")).length;
    expect(controls).toBe(union.controls.length);
    expect(new Set((await db.list("controls")).map(c => c.key)).size).toBe(controls);

    const second = await call("frameworks/load", {body:{frameworks:four}});
    expect(second.addedControls).toBe(0);
    expect(second.addedRequirements).toBe(0);
    expect({...second, addedControls:first.addedControls, addedRequirements:first.addedRequirements}).toEqual(first);
    expect((await db.list("controls")).length).toBe(controls);
    expect((await db.list("control-crosswalk")).length).toBe(crosswalk);
    expect((await db.list("framework-requirements")).length).toBe(requirementRows);

    // Adding a framework later only adds what is new and reuses overlapping controls.
    const third = await call("frameworks/load", {body:{frameworks:["hipaa", "soc2"]}});
    const all = frameworkUnion([...four, "hipaa"]);
    expect(third.loadedFrameworks).toEqual([...four, "hipaa"]);
    expect(third.addedControls).toBe(all.controls.length - union.controls.length);
    expect(third.addedRequirements).toBe(frameworkById("hipaa").requirementCount);
    expect((await db.list("controls")).length).toBe(all.controls.length);
    const events = (await db.list("events")).filter(e => e.kind === "frameworks");
    expect(events).toHaveLength(3);
    expect(events.every(e => e.action === "load" && e.actor === "Operator")).toBe(true);
  });
  it("reuses the controls that setup seeded", async () => {
    const setup = await call("setup", {body:{title:"Example Co", starter:true, provider:"local"}});
    expect(setup.ok).toBe(true);
    const seeded = (await db.list("controls")).length;
    expect(seeded).toBe(18);
    expect((await call("frameworks/catalog")).find(f => f.id === "essentials").loaded).toBe(true);
    const crosswalk = (await db.list("control-crosswalk")).length;
    const result = await call("frameworks/load", {body:{frameworks:["essentials", "soc2"]}});
    expect(result.addedControls).toBe(frameworkUnion(["essentials", "soc2"]).controls.length - 18);
    const controls = await db.list("controls");
    expect(new Set(controls.map(c => c.id)).size).toBe(controls.length);
    expect(controls.find(c => c.key === "CTL-ACC-01").id).toBe(stableId("CTL-ACC-01"));
    expect((await db.list("control-crosswalk")).length).toBeGreaterThan(crosswalk);
  });
  it("returns state with mapped requirements on every control and readiness per framework", async () => {
    await call("frameworks/load", {body:{frameworks:four}});
    const state = await call("state", {cookie:as("editor")});
    expect(await call("frameworks/state", {cookie:as("viewer")})).toEqual(state);
    expect(state.loadedFrameworks.map(f => f.id)).toEqual(four);
    expect(state.frameworkCatalog.filter(f => f.loaded).map(f => f.id)).toEqual(four);
    for (const f of state.loadedFrameworks) {
      expect(f.mappedRequirements).toBe(frameworkById(f.id).requirementCount);
      expect(f.controlCount).toBe(frameworkById(f.id).controlCount);
      expect(f.readiness).toBe(0);
      expect(f.totals.Partial).toBe(f.requirementCount);
    }
    const mfa = state.controls.find(c => c.key === "CTL-ACC-05");
    expect(mfa.frameworks.sort()).toEqual([...four].sort());
    for (const r of mfa.requirements) expect(Object.keys(r).sort()).toEqual(["frameworkId", "frameworkName", "requirementCode", "requirementTitle"]);
    expect(mfa.requirements).toContainEqual({frameworkId:"soc2", frameworkName:"SOC 2", requirementCode:"CC6.1", requirementTitle:"Access security"});
    expect(state.totals).toEqual({controls:frameworkUnion(four).controls.length, requirements:frameworkUnion(four).requirements.length});
  });
  it("identifies a sample-only start until an operator passphrase is configured", async () => {
    const original = process.env.ADMIN_HASH;
    const {createApi} = await import("./api.mjs");
    try {
      vi.stubEnv("SAMPLE_WORKSPACE", "on");
      vi.stubEnv("ADMIN_HASH", "");
      app = await createApi();
      expect(await call("config", {cookie:""})).toMatchObject({sampleWorkspace:true, tourOnly:true});
      vi.stubEnv("ADMIN_HASH", original);
      app = await createApi();
      expect(await call("config", {cookie:""})).toMatchObject({sampleWorkspace:true, tourOnly:false});
    } finally {
      vi.stubEnv("ADMIN_HASH", original);
      vi.stubEnv("SAMPLE_WORKSPACE", "off");
    }
  });
  it("remembers an empty setup without adding Essentials or exposing the starter choice to viewers", async () => {
    await call("setup", {body:{title:"Empty workspace",provider:"local"}});
    expect(await call("config")).toMatchObject({setup:true, starter:false});
    expect(await call("config", {cookie:as("viewer")})).not.toHaveProperty("starter");
    expect((await call("frameworks/state")).loadedFrameworks).toEqual([]);
    await call("setup", {body:{title:"Starter workspace",provider:"local",starter:"on"}});
    expect(await call("config")).toMatchObject({setup:true, starter:true});
    expect((await call("frameworks/state")).loadedFrameworks).toMatchObject([{id:"essentials", mappedRequirements:20}]);
  });
  it("counts a requirement as covered once a linked control is ready", async () => {
    await call("frameworks/load", {body:{frameworks:["essentials"]}});
    const id = stableId("CTL-ACC-01");
    const control = bucket("controls").get(id);
    bucket("controls").set(id, {...control, "Test result":"Passed", "Last tested":new Date().toISOString()});
    await db.put("evidence-vault", {title:"Approvals", Control:id, object:randomUUID(), uploadedAt:new Date().toISOString()});
    const [essentials] = (await call("frameworks/state")).loadedFrameworks;
    expect(essentials.totals.Covered).toBe(1);
    expect(essentials.readyControls).toBe(1);
    expect(essentials.readiness).toBe(Math.round(1 / 20 * 100));
  });
  it("limits loading to administrators and rejects invalid bodies and other origins", async () => {
    for (const role of ["editor", "viewer", "auditor"])
      await call("frameworks/load", {body:{frameworks:["soc2"]}, cookie:as(role), status:403});
    await call("frameworks/catalog", {cookie:as("auditor"), status:403});
    await call("state", {cookie:as("auditor"), status:403});
    await call("frameworks/catalog", {cookie:"", status:401});
    for (const body of [{}, {frameworks:["soc2", "unknown"]}, {frameworks:["soc2", "soc2"]}, {frameworks:"soc2"}])
      await call("frameworks/load", {body, status:400});
    await call("frameworks/load", {body:{frameworks:["soc2"]}, headers:{origin:"http://other.test"}, status:403});
    expect(await db.list("controls")).toEqual([]);
    expect(await db.list("frameworks")).toEqual([]);
  });
});
