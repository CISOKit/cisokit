// Cross-slice integration: the real customer key check registered through the assurance
// registry must stop every AI purpose before any provider call, and an evidence key lock
// must stop content reads of evidence while leaving policy monitoring available.
import { afterEach, describe, expect, it, vi } from "vitest";
import "./uplift/assurance/registry.mjs";
import { invokeAssurance, PURPOSES, resetBudget } from "./ai-invoke.mjs";
import { protectionStatus } from "./encryption-guard.mjs";
import { KeyLocked, assertKeyUsable, lockEvidenceKey, lockKeys, resetKeyLockForTests, trackRing } from "./keyring.mjs";
import { assuranceKinds } from "./uplift/assurance/kinds.mjs";

const memory = () => {
  const rows = new Map();
  return {
    rows,
    async list(kind) { return [...rows.values()].filter(r => r.kind === kind).map(r => r.data); },
    async put(kind, data, id = crypto.randomUUID()) { rows.set(kind + ":" + id, { kind, data: { ...data, id } }); return { ...data, id }; },
  };
};
const env = { AI_PROVIDER: "openai", AI_MODEL: "gpt-test", AI_API_KEY: "sk-test-provider-key-123456" };
const kindFor = { "evidence.verdict": "evidence-vault", "policy.monitor": assuranceKinds.policyRuns, "owner.guide": assuranceKinds.ownerGuides };
const call = (db, purpose) => invokeAssurance({ env, db, purpose, actor: "system:assurance", kind: kindFor[purpose],
  record: "00000000-0000-4000-8000-000000000001", system: "Test.", content: "synthetic", validate: v => v });

afterEach(() => { vi.unstubAllGlobals(); resetBudget(); resetKeyLockForTests(); });

describe("assurance integration with customer keys", () => {
  it("uses the registered key check for every AI purpose and never calls the provider when locked", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const ring = trackRing({ keys: new Map([[1, Buffer.alloc(32, 7)]]) });
    lockKeys("access-denied");
    expect(ring.keys.get(1).every(byte => byte === 0)).toBe(true);
    expect(() => assertKeyUsable()).toThrow(KeyLocked);
    for (const purpose of Object.keys(PURPOSES)) {
      const result = await call(memory(), purpose);
      expect(result).toMatchObject({ ok: false, outcome: "protected" });
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(await protectionStatus({ kind: assuranceKinds.policyMonitor })).toMatchObject({ protected: true, code: "key-locked" });
  });

  it("an evidence key lock protects evidence content only", async () => {
    lockEvidenceKey("access-denied");
    expect(await protectionStatus({ kind: "evidence-vault", purpose: "evidence.verdict" })).toMatchObject({ protected: true, code: "evidence-key-locked" });
    expect(await protectionStatus({ kind: "evidence-vault", purpose: "owner.guide" })).toMatchObject({ protected: true });
    expect((await protectionStatus({ kind: assuranceKinds.policyRuns, purpose: "policy.monitor" })).protected).toBe(false);
    expect(() => assertKeyUsable("evidence")).toThrow(KeyLocked);
    expect(() => assertKeyUsable("data")).not.toThrow();
  });

  it("reports not protected when keys verify", async () => {
    expect((await protectionStatus({ kind: "evidence-vault" })).protected).toBe(false);
  });
});
