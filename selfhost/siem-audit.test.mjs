import { describe, expect, it, vi } from "vitest";
import { createSiemEmitter, formatSiemEvent, redactAuditPayload, signSiemPayload } from "./siem-audit.mjs";

describe("SIEM audit output", () => {
  it("redacts nested credentials and personal information", () => {
    const result = JSON.stringify(redactAuditPayload({ password: "hidden", nested: [{ authorization: "bearer-value", value: "person@example.invalid" }, { phone: "555-123-4567", apiKey: "private-value" }] }));
    for (const value of ["hidden", "bearer-value", "person@example.invalid", "555-123-4567", "private-value"]) expect(result).not.toContain(value);
  });
  it("signs the exact body", () => {
    expect(signSiemPayload("hello", "key")).toBe("sha256=9307b3b915efb5171ff14d8cb55fbcc798c6c0ef1456d66ded1a6aa723a58b7b");
  });
  it("outputs an allowlisted event and hashes the actor", () => {
    const write = vi.fn();
    const sink = createSiemEmitter({ SIEM_AUDIT_STDOUT: "on", SIEM_HMAC_KEY: "key" }, { write });
    sink.emit({ action: "update", kind: "controls", actor: "person@example.invalid", password: "hidden" });
    const result = JSON.parse(write.mock.calls[0][0]);
    expect(result).toEqual(expect.objectContaining({ schemaVersion: 1, eventType: "update", resource: "controls", actorIdHash: expect.stringMatching(/^[a-f0-9]{64}$/) }));
    expect(JSON.stringify(result)).not.toContain("person@example.invalid");
    expect(JSON.stringify(result)).not.toContain("hidden");
    expect(formatSiemEvent({ action: "update" }).outcome).toBe("success");
  });
  it("rejects insecure webhook configuration", () => {
    expect(() => createSiemEmitter({ SIEM_WEBHOOK_URL: "http://localhost/", SIEM_WEBHOOK_SECRET: "key" })).toThrow();
  });
});
