export const presets = {
  okta: "Okta",
  google_workspace: "Google Workspace",
  entra_id: "Microsoft Entra ID",
};
// Google Workspace can use an operator-managed SCIM bridge.
export const scimProviders = Object.keys(presets);
export const scimConfigured = env => scimProviders.includes(env.SSO_PROVIDER) &&
  /^[a-f0-9]{64}$/.test(env.SCIM_TOKEN_HASH || "");
export function requiredConfig(provider, protocol, jit) {
  const names = ["ADMIN_HASH"];
  if (provider === "local") return names;
  names.push("PUBLIC_ORIGIN","SSO_DOMAIN","SSO_PROVIDER","SSO_PROTOCOL");
  if (protocol === "saml") names.push("SAML_ISSUER","SAML_CERT","SAML_ENTRY_POINT");
  if (protocol === "oidc") {
    names.push("OIDC_CLIENT_ID","OIDC_CLIENT_SECRET");
    if (provider === "okta") names.push("OKTA_ISSUER");
    if (provider === "entra_id") names.push("ENTRA_TENANT_ID");
  }
  if (!jit && scimProviders.includes(provider)) names.push("SCIM_TOKEN_HASH", "SCIM_SOURCE_CIDRS");
  return names;
}

export const roles = ["admin", "editor", "viewer", "auditor", "guest"];
export function groupMapping(env) {
  try {
    const map = JSON.parse(env.SSO_GROUP_ROLES || "{}");
    if (!map || typeof map !== "object" || Array.isArray(map) ||
        !Object.values(map).every(role => roles.includes(role))) return null;
    return map;
  } catch { return null; }
}
