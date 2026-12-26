/** Webhook destination and audit redaction regression tests. */
import { describe, expect, it, vi } from "vitest";
import { publicWebhookAddress, sendWebhook, createSiemEmitter, formatSiemEvent, redactAuditPayload, signSiemPayload } from "./siem-audit.mjs";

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
  it("rejects local and reserved webhook addresses before connecting", async () => {
    expect(publicWebhookAddress("8.8.8.8")).toBe(true);
    expect(publicWebhookAddress("2606:4700:4700::1111")).toBe(true);
    for (const host of ["127.1","169.254.169.254","10.0.0.1","[::1]","[::ffff:7f00:1]","[::7f00:1]","[64:ff9b:1::1]","[fec0::1]","192.0.2.1"])
      await expect(sendWebhook("https://"+host,null,"{}",false)).rejects.toThrow("address rejected");
  });
  it("rejects insecure webhook configuration", () => {
    expect(() => createSiemEmitter({ SIEM_WEBHOOK_URL: "http://localhost/", SIEM_WEBHOOK_SECRET: "key" })).toThrow();
  });
});
