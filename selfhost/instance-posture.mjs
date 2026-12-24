import { checkConfig } from "./config-check.mjs";
import { scimConfigured } from "./sso-presets.mjs";
import { sourceNetworks } from "./scim-gate.mjs";

// Only fixed text and derived booleans leave this module.
export function instancePosture(env, facts = {}) {
  const checks = [];
  const labels = {
    "config.complete":"Instance configuration", "origin.https":"HTTPS origin", "sso.enabled":"Single sign-on",
    "sso.localLogin":"Local password login", "sso.defaultRoleSafe":"Default sign-in role", "scim.restricted":"Provisioning access restrictions",
    "sample.disabled":"Sample workspace", "keys.kms":"Managed wrapping key", "evidence.kmsCmk":"Evidence encryption key",
    "evidence.kmsRotation":"Evidence key rotation", "evidence.sseKmsEnforcement":"Evidence bucket encryption", "keys.rotationRecent":"Data key rotation",
    "backup.recent":"Recent backup", "database.health":"Database connectivity", "database.rls":"Tenant isolation",
    "siem.configured":"Audit streaming", "siem.delivery":"Audit delivery", "siem.signed":"Webhook signing",
    "proxy.trusted":"Proxy trust", "image.pinned":"Pinned image release"
  };
  const categories = {config:"Configuration", origin:"Configuration", sso:"Identity", scim:"Identity", sample:"Configuration", keys:"Encryption", evidence:"Evidence", backup:"Backup", database:"Database", siem:"Monitoring", proxy:"Configuration", image:"Deployment"};
  const labelPass = id => labels[id] + " is configured.";
  const add = (id, status, remediation) => checks.push({ id, label:labels[id], category:categories[id.split(".")[0]], status, remediation, passText: labelPass(id) });
  add("config.complete", checkConfig(env).missing.length ? "fail" : "pass", "Complete the protected instance configuration.");
  let https = false;
  try { https = new URL(env.PUBLIC_ORIGIN).protocol === "https:"; } catch { /* Missing origin. */ }
  add("origin.https", https ? "pass" : "fail", "Configure an HTTPS public origin and a trusted reverse proxy.");
  add("sso.enabled", env.SSO_PROVIDER && env.SSO_PROVIDER !== "local" ? "pass" : "warn", "Configure an identity provider and verify admission rules.");
  add("sso.localLogin", !env.SSO_PROVIDER || env.SSO_PROVIDER === "local" ? "na" : env.LOCAL_PASSWORD_LOGIN === "off" ? "pass" : "warn", "Review local operator access: password login remains enabled when SSO is configured.");
  add("sso.defaultRoleSafe", !env.SSO_PROVIDER || ["none", "guest"].includes(env.SSO_DEFAULT_ROLE) ? "pass" : "warn", "Set the default identity provider role to none or guest.");
  let networks = false;
  try { networks = Boolean(sourceNetworks(env.SCIM_SOURCE_CIDRS)); } catch { /* Invalid networks. */ }
  add("scim.restricted", !env.SCIM_TOKEN_HASH && !env.SCIM_SOURCE_CIDRS ? "warn" : scimConfigured(env) && networks ? "pass" : "fail", "Configure a valid SCIM token digest and restricted source networks.");
  add("sample.disabled", env.SAMPLE_WORKSPACE === "on" ? "warn" : "pass", "Disable the sample workspace for production.");
  add("keys.kms", env.KMS_KEY_ID ? "pass" : "warn", "Use a managed wrapping key and review its rotation policy.");
  const status = value => value === true ? "pass" : value === false ? "fail" : "warn";
  const evidenceStatus = value => env.EVIDENCE_BUCKET ? status(value) : "na";
  add("evidence.kmsCmk", env.EVIDENCE_KMS_KEY_ID ? status(facts.evidenceCmk) : env.EVIDENCE_BUCKET ? "fail" : "na", "Configure and verify a customer-managed evidence KMS key.");
  add("evidence.kmsRotation", evidenceStatus(facts.evidenceKeyRotation), "Verify automatic rotation on the evidence KMS key.");
  add("evidence.sseKmsEnforcement", evidenceStatus(facts.evidenceSseEnforced), "Verify the evidence bucket encryption and enforcement policy.");
  add("keys.rotationRecent", facts.keyAgeDays == null ? "warn" : facts.keyAgeDays < 365 ? "pass" : "warn", "Review data key rotation with the operator.");
  add("backup.recent", facts.lastExportDays == null || facts.lastExportDays >= 7 ? "warn" : "pass", "Create and verify an encrypted backup at least weekly.");
  add("database.health", facts.dbHealthy === true ? "pass" : facts.dbHealthy === false ? "fail" : "warn", "Check database connectivity and row level security.");
  add("database.rls", facts.rlsSecured === true ? "pass" : facts.rlsSecured === false ? "fail" : "warn", "Verify forced tenant row level security on all storage tables.");
  add("siem.configured", env.SIEM_AUDIT_STDOUT === "on" || ["stdout", "both", "webhook"].includes(env.SIEM_SINK) || env.SIEM_WEBHOOK_URL ? "pass" : "warn", "Enable audit streaming and verify delivery to your monitoring system.");
  add("siem.delivery", !(env.SIEM_AUDIT_STDOUT === "on" || ["stdout", "both", "webhook"].includes(env.SIEM_SINK) || env.SIEM_WEBHOOK_URL) ? "na" : facts.failed || facts.dropped ? "warn" : "pass", "Investigate failed or dropped audit deliveries.");
  add("siem.signed", !env.SIEM_WEBHOOK_URL || env.SIEM_WEBHOOK_SECRET || env.SIEM_HMAC_KEY ? "pass" : "fail", "Configure a protected webhook signing secret.");
  add("proxy.trusted", !https ? "na" : env.TRUST_PROXY === "true" || env.TRUST_ALB === "true" ? "pass" : "warn", "Configure proxy trust only when the instance is behind a trusted proxy.");
  add("image.pinned", env.REVIEW_IMAGE_TAG && env.REVIEW_IMAGE_TAG !== "local" ? "pass" : "warn", "Pin and verify the production image release.");
  const summary = { pass: checks.filter(c => c.status === "pass").length, warn: checks.filter(c => c.status === "warn").length, fail: checks.filter(c => c.status === "fail").length };
  return { status: summary.fail ? "fail" : summary.warn ? "warn" : "pass", checks, summary };
}
