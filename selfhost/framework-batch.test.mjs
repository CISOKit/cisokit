import { expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { open } from "./crypto.mjs";
import { loadFrameworks } from "./framework-packs.mjs";
import { recordTerms } from "./search.mjs";

const ids = ["soc2", "nist_csf", "iso27001", "pci_dss"];

it("writes four packs in five bounded starter inserts with identical encrypted record contents", async () => {
  const tenant = randomUUID(), key = randomBytes(32);
  vi.stubEnv("TENANT_ID", tenant);
  vi.stubEnv("DATABASE_URL", "postgres://localhost/unused");
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const { repository } = await import("./db.mjs");
    const expected = new Map(), actual = new Map(), batches = [];
    const baseline = await loadFrameworks({
      list: () => [],
      put(kind, data, id) {
        if (!["frameworks", "events"].includes(kind)) expected.set(id, { kind, data });
      },
    }, ids, "test");
    const query = vi.fn(async (sql, values) => {
      if (!sql.startsWith("INSERT")) return { rows: [] };
      batches.push(values[1]);
      expect(values.length).toBeLessThanOrEqual(150 * 7);
      expect(values.length % 7).toBe(0);
      for (let i = 0; i < values.length; i += 7) {
        const [owner, kind, id, version, lookup, sealed, terms] = values.slice(i);
        expect(owner).toBe(tenant);
        const data = JSON.parse(open(key, [tenant, kind, id, version], sealed));
        expect(lookup).toBeNull();
        expect(terms).toEqual(recordTerms(key, kind, data));
        if (kind === "events") expect(data).toMatchObject({ ...baseline, frameworks: ids });
        else if (kind === "frameworks") expect(data.loaded).toEqual(ids);
        else actual.set(id, { kind, data });
      }
      return { rowCount: values.length / 7 };
    });
    const tx = vi.fn(work => work({ query }));
    const store = repository({ key, version: 1, keys: new Map([[1, key]]) }, tx);
    expect(await store.withCollectionLock(db => loadFrameworks(db, ids, "test"))).toEqual(baseline);
    expect(tx).toHaveBeenCalledTimes(1);
    expect(batches).toEqual(["controls", "control-crosswalk", "framework-requirements",
      "framework-requirements", "framework-requirements", "frameworks", "events"]);
    expect(actual).toEqual(expected);
  } finally {
    log.mockRestore();
    vi.unstubAllEnvs();
  }
});
