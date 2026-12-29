import {sourceNetworks} from "./scim-gate.mjs";
import {requiredConfig, presets, scimConfigured, scimProviders, groupMapping} from "./sso-presets.mjs";
import {mkdirSync, writeFileSync, readFileSync, existsSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {isKeyId} from "./key-ids.mjs";

const admission = ["SSO_GROUP_ROLES","SSO_GROUPS_CLAIM","SSO_DEFAULT_ROLE","SSO_JIT","SCIM_TOKEN_HASH","SCIM_SOURCE_CIDRS"];
function secureUrl(value, originOnly = false) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash &&
      (!originOnly || url.origin === value);
  } catch { return false; }
}

export function checkConfig(env, selection) {
  const provider = env.SSO_PROVIDER || "local";
  const protocol = provider === "local" ? null : env.SSO_PROTOCOL;
  const missing = requiredConfig(provider, protocol, env.SSO_JIT === "true").filter(k=>!env[k]?.trim());
  if (env.EVIDENCE_BUCKET && !env.EVIDENCE_KMS_KEY_ID?.trim()) missing.push("EVIDENCE_KMS_KEY_ID");
  // Key ids must be a key ARN, alias ARN, key id or alias/name. Only the name is reported.
  if (env.KMS_KEY_ID?.trim() && !isKeyId(env.KMS_KEY_ID)) missing.push("KMS_KEY_ID");
  if (env.EVIDENCE_KMS_KEY_ID?.trim() && !isKeyId(env.EVIDENCE_KMS_KEY_ID)) missing.push("EVIDENCE_KMS_KEY_ID");
  if (scimProviders.includes(provider) && env.SCIM_TOKEN_HASH && !scimConfigured(env)) missing.push("SCIM_TOKEN_HASH");
  if (scimProviders.includes(provider) && (env.SCIM_TOKEN_HASH || env.SCIM_SOURCE_CIDRS)) {
    try {
      if (!sourceNetworks(env.SCIM_SOURCE_CIDRS)) missing.push("SCIM_SOURCE_CIDRS");
    } catch { missing.push("SCIM_SOURCE_CIDRS"); }
  }
  if (env.GOOGLE_DIRECTORY_TOKEN !== undefined && !env.GOOGLE_DIRECTORY_TOKEN.trim()) missing.push("GOOGLE_DIRECTORY_TOKEN");
  if (selection && selection.provider !== provider) missing.push("SSO_PROVIDER");
  if (selection && selection.protocol !== protocol) missing.push("SSO_PROTOCOL");
  if (provider !== "local" && !Object.hasOwn(presets, provider)) missing.push("SSO_PROVIDER");
  if (provider !== "local" && !["oidc","saml"].includes(protocol)) missing.push("SSO_PROTOCOL");
  if (!/^s1:[a-f0-9]{32}:[a-f0-9]{64}$/.test(env.ADMIN_HASH || "")) missing.push("ADMIN_HASH");
  if (provider !== "local") {
    if (!secureUrl(env.PUBLIC_ORIGIN,true)) missing.push("PUBLIC_ORIGIN");
    if (!/^[a-z0-9-]+(?:[.][a-z0-9-]+)+$/.test(env.SSO_DOMAIN || "")) missing.push("SSO_DOMAIN");
    if (protocol === "saml" && !secureUrl(env.SAML_ENTRY_POINT)) missing.push("SAML_ENTRY_POINT");
    if (protocol === "oidc" && provider === "okta" && !secureUrl(env.OKTA_ISSUER)) missing.push("OKTA_ISSUER");
    if (protocol === "oidc" && provider === "entra_id" &&
      !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(env.ENTRA_TENANT_ID || "")) missing.push("ENTRA_TENANT_ID");
    if (!groupMapping(env)) missing.push("SSO_GROUP_ROLES");
    if (env.SSO_DEFAULT_ROLE && !["none","guest","viewer"].includes(env.SSO_DEFAULT_ROLE)) missing.push("SSO_DEFAULT_ROLE");
    if (env.SSO_JIT && !["true","false"].includes(env.SSO_JIT)) missing.push("SSO_JIT");
    for (const name of admission)
      if (selection?.admission?.includes(name) && !env[name]?.trim()) missing.push(name);
  }
  return {provider:Object.hasOwn(presets,provider) || provider==="local" ? provider : null,
    protocol:["oidc","saml"].includes(protocol) ? protocol : null, missing:[...new Set(missing)], checkedAt:new Date().toISOString()};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = ".local-review/identity-selection.json";
  const selecting = process.argv.includes("--select");
  const report = checkConfig(process.env, !selecting && existsSync(path) ? JSON.parse(readFileSync(path,"utf8")) : null);
  mkdirSync(".local-review",{recursive:true});
  writeFileSync(".local-review/config-check.json",JSON.stringify(report));
  if (report.missing.length) {
    console.error("Missing or invalid settings: "+report.missing.join(", ")+". Reload your protected configuration and run again.");
    process.exitCode = 2;
  } else if (selecting) writeFileSync(path,JSON.stringify({provider:report.provider,protocol:report.protocol,
    admission:report.provider === "local" ? [] : admission.filter(name => process.env[name]?.trim())}));
}
