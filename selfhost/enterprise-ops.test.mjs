import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createHash, createHmac } from "node:crypto";
import { instancePosture } from "./instance-posture.mjs";
import { createSiemEmitter, redactAuditPayload, signSiemPayload } from "./siem-audit.mjs";
import { pack, unpack } from "./archive.mjs";

const check = (result, id) => result.checks.find(c => c.id === id).status;

describe("enterprise operations", () => {
  it("reports posture and never includes protected configuration", () => {
    const secret = "synthetic-protected-value";
    const result = instancePosture({ ADMIN_HASH: secret, PUBLIC_ORIGIN: "http://localhost", SCIM_TOKEN_HASH: secret }, { dbHealthy: false, rlsSecured: false, lastExportDays: 9 });
    expect(result.status).toBe("fail");
    expect(check(result, "origin.https")).toBe("fail");
    expect(check(result, "database.health")).toBe("fail");
    expect(check(result, "backup.recent")).toBe("warn");
    expect(JSON.stringify(result)).not.toContain(secret);
    const healthy = instancePosture({ PUBLIC_ORIGIN: "https://example.test", SSO_PROVIDER: "okta", SSO_DEFAULT_ROLE: "none" }, { dbHealthy: true, rlsSecured: true, lastExportDays: 1 });
    expect(check(healthy, "origin.https")).toBe("pass");
    expect(check(healthy, "sso.enabled")).toBe("pass");
    expect(check(healthy, "sso.localLogin")).toBe("warn");
    expect(check(healthy, "backup.recent")).toBe("pass");
  });
  it("redacts nested SIEM data, emits NDJSON, and signs exact bytes", () => {
    const values = ["secret-password", "secret-token", "secret-cookie", "Bearer abc", "person@example.invalid", "555-123-4567", "123-45-6789"];
    const redacted = JSON.stringify(redactAuditPayload({ password: values[0], nested: [{ token: values[1], cookie: values[2], headers: { Authorization: values[3] } }, ...values.slice(4)] }));
    for (const value of values) expect(redacted).not.toContain(value);
    const lines = []; const emitter = createSiemEmitter({ SIEM_SINK: "stdout" }, { write: line => lines.push(line) });
    emitter.emit({ action: "update", kind: "controls" }); emitter.emit({ action: "read", kind: "controls" });
    expect(lines.join("").split("\n").filter(Boolean).map(JSON.parse)).toHaveLength(2);
    const body = '{"event":"update"}', key = "synthetic-key";
    expect(signSiemPayload(body, key)).toBe("sha256=" + createHmac("sha256", key).update(body).digest("hex"));
    expect(() => createSiemEmitter({ SIEM_WEBHOOK_URL: "http://127.0.0.1/", SIEM_HMAC_KEY: key })).toThrow();
  });
  it("preserves correlation identifiers and reports delivery failures", () => {
    const lines = [];
    const emitter = createSiemEmitter({ SIEM_SINK: "stdout" }, { write: line => lines.push(line) });
    const correlationId = "12345678-1234-1234-1234-123456789012";
    emitter.emit({ action: "update", correlationId, actorRole: "admin", outcome: "failure" });
    expect(JSON.parse(lines[0])).toMatchObject({ correlationId, actorRole: "admin", outcome: "failure" });
    expect(check(instancePosture({}, { failed: 1 }), "siem.delivery")).toBe("na");
    expect(check(instancePosture({ SIEM_SINK: "stdout" }, { failed: 1 }), "siem.delivery")).toBe("warn");
    expect(check(instancePosture({ SSO_PROVIDER: "local" }), "sso.localLogin")).toBe("na");
    expect(check(instancePosture({ PUBLIC_ORIGIN: "http://localhost" }), "proxy.trusted")).toBe("na");
    expect(redactAuditPayload({ pwd: "value", credential: "value", session: "value" })).toEqual({ pwd: "[redacted]", credential: "[redacted]", session: "[redacted]" });
  });
  it("keeps wrapper line endings portable", () => {
    for (const name of ["cisokit-setup", "cisokit-doctor", "cisokit-upgrade", "cisokit-restore-drill", "cisokit-export"]) expect(readFileSync(name).includes(Buffer.from("\r\n"))).toBe(false);
  });
  it("creates and verifies encrypted archives", () => {
    const passphrase = "synthetic-passphrase-for-testing-only";
    const bundle = pack(passphrase, { company: [{ id: "fixture" }] }, {});
    expect(bundle.startsWith("CSK1.")).toBe(true);
    expect(bundle).not.toContain("fixture");
    expect(unpack(passphrase, bundle)).toMatchObject({ manifestVerified: true, records: { company: [{ id: "fixture" }] } });
    expect(() => unpack(passphrase + "wrong", bundle)).toThrow();
    expect(createHash("sha256").update(bundle).digest("hex")).toMatch(/^[a-f0-9]{64}$/);
  });
});

it("reports evidence controls as applicable only for configured S3", () => {
  const local = instancePosture({});
  expect(check(local, "evidence.kmsCmk")).toBe("na");
  const aws = instancePosture({ EVIDENCE_BUCKET: "bucket", EVIDENCE_KMS_KEY_ID: "key" }, { evidenceCmk: true, evidenceKeyRotation: true, evidenceSseEnforced: true });
  for (const id of ["evidence.kmsCmk", "evidence.kmsRotation", "evidence.sseKmsEnforcement"]) expect(check(aws, id)).toBe("pass");
  expect(check(instancePosture({ EVIDENCE_BUCKET: "bucket" }), "evidence.kmsCmk")).toBe("fail");
});
