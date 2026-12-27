import { isDeepStrictEqual } from "node:util";
import { scimGate } from "./scim-gate.mjs";
import * as oidc from "openid-client";
import { SAML } from "@node-saml/node-saml";
import { X509Certificate, createHash, timingSafeEqual, randomUUID } from "node:crypto";
import { presets, scimProviders } from "./sso-presets.mjs";
export { presets, scimProviders, requiredConfig } from "./sso-presets.mjs";
import { roles, groupMapping } from "./sso-presets.mjs";
import { readState, assignmentFor, mappedGroups, highest, defaultRole } from "./uplift/identity-performance/directory.mjs";
export { roles, groupMapping };
export const digest = (value) => createHash("sha256").update(value).digest();
export const equal = (a, b) => !!a && !!b && timingSafeEqual(digest(a), digest(b));
export function hosting(value) {
  try {
    const u = new URL(value);
    if (u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash)
      return u.href;
  } catch {}
  return "/hosting";
}
// Adds only the friction point and release version. Never company, user or instance details.
export function hostingLink(base, from, version) {
  if (base === "/hosting") return "/hosting";
  const u = new URL(base);
  if (/^[a-z-]{2,20}$/.test(from)) u.searchParams.set("from", from);
  if (/^[0-9a-z.+-]{1,32}$/i.test(version)) u.searchParams.set("v", version);
  return u.href;
}
function requireValid(ok) {
  if (!ok) throw Error("Identity rejected");
}
export function identity(env, claims) {
  const google = env.SSO_PROVIDER === "google_workspace";
  const email = claims.email?.trim().toLowerCase();
  requireValid(/^[^@\s]+@[^@\s]+$/.test(email) && email.split("@")[1] === env.SSO_DOMAIN);
  if (env.SSO_PROTOCOL === "oidc") {
    requireValid(claims.sub && claims.email_verified !== false);
    if (google) requireValid(claims.email_verified === true && claims.hd === env.SSO_DOMAIN);
    if (env.SSO_PROVIDER === "entra_id") requireValid(claims.tid === env.ENTRA_TENANT_ID);
  } else requireValid(claims.issuer === env.SAML_ISSUER && claims.nameID);
  return email;
}
export async function adapter(env, client = oidc, Service = SAML) {
  const provider = env.SSO_PROVIDER;
  requireValid(
    Object.hasOwn(presets, provider) &&
      env.SSO_DOMAIN &&
      new URL(env.PUBLIC_ORIGIN).protocol === "https:",
  );
  const callback = env.PUBLIC_ORIGIN + "/sso/callback";
  if (env.SSO_PROTOCOL === "saml") {
    requireValid(
      env.SAML_ISSUER && env.SAML_CERT && new URL(env.SAML_ENTRY_POINT).protocol === "https:",
    );
    const service = (flow) =>
      new Service({
        generateUniqueId: () => flow.requestId,
        cacheProvider: {
          async saveAsync(key, value) {
            flow.cached = { key, value };
            return { value, createdAt: Date.now() };
          },
          async getAsync(key) {
            return flow.cached?.key === key ? flow.cached.value : null;
          },
          async removeAsync(key) {
            if (flow.cached?.key !== key) return null;
            delete flow.cached;
            return key;
          },
        },
        issuer: env.PUBLIC_ORIGIN + "/sso",
        audience: env.PUBLIC_ORIGIN + "/sso",
        callbackUrl: callback,
        entryPoint: env.SAML_ENTRY_POINT,
        idpCert: env.SAML_CERT.replaceAll("\\n", "\n"),
        idpIssuer: env.SAML_ISSUER,
        validateInResponseTo: "always",
        requestIdExpirationPeriodMs: 300000,
        wantAssertionsSigned: true,
        wantAuthnResponseSigned: true,
        maxAssertionAgeMs: 300000,
      });
    return {
      inspect: async () => {
        const cert = new X509Certificate(env.SAML_CERT.replaceAll("\\n", "\n"));
        const valid = Date.parse(cert.validFrom) <= Date.now() && Date.now() < Date.parse(cert.validTo);
        return { certificateExpires:new Date(cert.validTo).toISOString().slice(0,10), valid };
      },
      start: async (flow) => {
        flow.requestId = "_" + randomUUID();
        return service(flow).getAuthorizeUrlAsync(flow.state, undefined, {});
      },
      finish: async (flow, req) => {
        requireValid(equal(req.body.RelayState, flow.state));
        const { profile } = await service(flow).validatePostResponseAsync({
          SAMLResponse: req.body.SAMLResponse,
        });
        requireValid(profile?.inResponseTo === flow.requestId && !!flow.requestId);
        flow.groups = verifiedGroups(env, profile);
        return identity(env, profile);
      },
    };
  }
  requireValid(env.SSO_PROTOCOL === "oidc" && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET);
  if (provider === "entra_id") requireValid(/^[a-f0-9-]{36}$/i.test(env.ENTRA_TENANT_ID));
  const issuer = {
    okta: env.OKTA_ISSUER,
    google_workspace: "https://accounts.google.com",
    entra_id: "https://login.microsoftonline.com/" + env.ENTRA_TENANT_ID + "/v2.0",
  }[provider];
  requireValid(new URL(issuer).protocol === "https:");
  const config = await client.discovery(
    new URL(issuer),
    env.OIDC_CLIENT_ID,
    env.OIDC_CLIENT_SECRET,
    client.ClientSecretPost(env.OIDC_CLIENT_SECRET),
  );
  client.enableNonRepudiationChecks(config);
  return {
    async inspect(fetchKeys = fetch) {
      const metadata = config.serverMetadata();
      const uri = new URL(metadata.jwks_uri);
      requireValid(metadata.issuer === issuer && uri.protocol === "https:" && !uri.username && !uri.password);
      const response = await fetchKeys(uri, {redirect:"error", signal:AbortSignal.timeout(5000)});
      requireValid(response.ok);
      const {keys} = await response.json();
      const signingKeys = keys.filter(k => (!k.use || k.use === "sig") && ["RSA","EC","OKP"].includes(k.kty)).length;
      return { discovery:"ok", issuer, signingKeys, valid:signingKeys > 0 };
    },
    start: async (flow) => {
      flow.verifier = client.randomPKCECodeVerifier();
      flow.nonce = client.randomNonce();
      return client.buildAuthorizationUrl(config, {
        redirect_uri: callback,
        scope: provider === "okta" && env.SSO_GROUPS_CLAIM ? "openid email profile groups" : "openid email profile",
        state: flow.state,
        nonce: flow.nonce,
        code_challenge: await client.calculatePKCECodeChallenge(flow.verifier),
        code_challenge_method: "S256",
      }).href;
    },
    finish: async (flow, req) => {
      const url = new URL(callback);
      url.search = new URL(req.originalUrl, env.PUBLIC_ORIGIN).search;
      const tokens = await client.authorizationCodeGrant(config, url, {
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        pkceCodeVerifier: flow.verifier,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      flow.groups = verifiedGroups(env, claims);
      return identity(env, claims);
    },
  };
}

const ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";
const ENTERPRISE = "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User";
class ScimError extends Error {
  constructor(status, scimType, detail) {
    super(detail);
    this.status = status;
    this.scimType = scimType;
  }
}
const invalid = (detail, scimType = "invalidValue") => new ScimError(400, scimType, detail);
const text = (value, path) => {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "string" || value.length > 256) throw invalid("Expected text for " + path);
  return value;
};
export function bool(value) {
  if (typeof value === "boolean") return value;
  if (/^(true|false)$/i.test(String(value))) return String(value).toLowerCase() === "true";
  throw invalid("Expected true or false");
}
function workEmail(emails, value) {
  const list = Array.isArray(emails) ? emails.filter((e) => e?.type !== "work") : [];
  return value === undefined ? list : [{ value, type: "work", primary: true }, ...list];
}
// Applies one attribute change to a SCIM User. Paths are case-insensitive per RFC 7644.
export function applyUser(data, path, value, remove = false) {
  const p = path.toLowerCase();
  const v = remove ? undefined : value;
  if (p === "active") data.active = bool(value);
  else if (p === "username") data.userName = text(v, path);
  else if (["externalid", "displayname", "title"].includes(p))
    data[{ externalid: "externalId", displayname: "displayName", title: "title" }[p]] = text(v, path);
  else if (p === "name") {
    const parts = remove ? {} : objectValue(value);
    data.name = remove
      ? undefined
      : {
          ...data.name,
          ...Object.fromEntries(
            ["givenName", "familyName", "formatted"]
              .filter((k) => k in parts)
              .map((k) => [k, text(parts[k], "name." + k)]),
          ),
        };
  }
  else if (["name.givenname", "name.familyname", "name.formatted"].includes(p))
    data.name = { ...data.name, [{ "name.givenname": "givenName", "name.familyname": "familyName", "name.formatted": "formatted" }[p]]: text(v, path) };
  else if (p === "emails") data.emails = remove ? [] : emailList(value);
  else if (p === 'emails[type eq "work"].value') data.emails = workEmail(data.emails, text(v, path));
  else if (p === ENTERPRISE.toLowerCase()) {
    for (const [k, val] of Object.entries(objectValue(value))) {
      if (enterpriseFields.includes(k)) applyUser(data, ENTERPRISE + ":" + k, val, remove);
    }
  } else if (p.startsWith(ENTERPRISE.toLowerCase() + ":")) {
    const name = enterpriseFields.find((f) => f.toLowerCase() === p.slice(ENTERPRISE.length + 1));
    if (!name) throw invalid("Unsupported attribute " + path.slice(0, 80), "invalidPath");
    const raw = name === "manager" && v && typeof v === "object" ? v.value : v;
    data.enterprise = { ...data.enterprise, [name]: text(raw, path) };
  }
  // Standard profile attributes that directories send by default. Accepted and not stored.
  else if (ignoredUserAttributes.test(p)) return;
  else throw invalid("Unsupported attribute " + path.slice(0, 80), "invalidPath");
}
const enterpriseFields = ["department", "manager", "employeeNumber", "costCenter", "organization", "division"];
const ignoredUserAttributes =
  /^(addresses|phonenumbers|preferredlanguage|locale|timezone|nickname|profileurl|usertype|ims|photos|x509certificates)(\[|\.|$)/;
function objectValue(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid("Expected an object");
  return value;
}
function emailList(value) {
  if (!Array.isArray(value) || value.length > 10) throw invalid("Expected a list of emails");
  return value.map((e) => ({ value: text(e?.value, "emails"), type: text(e?.type, "emails"), primary: e?.primary === true }));
}
function members(value) {
  if (!Array.isArray(value) || value.length > 5000 || value.some((m) => typeof m?.value !== "string"))
    throw invalid("Expected a list of members");
  return value.map((m) => ({ value: m.value }));
}
export function applyGroup(data, op, path, value) {
  const p = (path || "").toLowerCase();
  const removal = /^members\[value eq "([^"]+)"\]$/i.exec(path || "");
  if (op === "remove" && (removal || p === "members")) {
    const ids = removal ? [removal[1]] : Array.isArray(value) ? value.map((m) => m?.value) : null;
    data.members = ids ? (data.members || []).filter((m) => !ids.includes(m.value)) : [];
  } else if (p === "members" && op === "add") data.members = [...(data.members || []), ...members(value)];
  else if (p === "members" && op === "replace") data.members = members(value);
  else if (p === "displayname" && op !== "remove") data.displayName = text(value, path);
  else if (p === "externalid") data.externalId = op === "remove" ? undefined : text(value, path);
  else if (!path && op !== "remove")
    for (const [k, v] of Object.entries(objectValue(value))) applyGroup(data, op, k, v);
  else throw invalid("Unsupported attribute " + String(path).slice(0, 80), "invalidPath");
}
export function patch(kind, row, operations) {
  if (!Array.isArray(operations) || !operations.length || operations.length > 100)
    throw invalid("Operations required", "invalidSyntax");
  const data = structuredClone(row);
  for (const operation of operations) {
    const op = String(operation?.op || "").toLowerCase();
    if (!["add", "replace", "remove"].includes(op)) throw invalid("Unsupported operation", "invalidSyntax");
    if (kind === "Groups") {
      applyGroup(data, op, operation.path, operation.value);
      continue;
    }
    if (operation.path) applyUser(data, operation.path, operation.value, op === "remove");
    else if (op === "remove") throw invalid("Path required for remove", "noTarget");
    else for (const [k, v] of Object.entries(objectValue(operation.value))) applyUser(data, k, v);
  }
  return data;
}
function resourceFrom(kind, id, data) {
  const field = kind === "Users" ? "userName" : "displayName";
  const resource = {
    id,
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:" + kind.slice(0, -1)],
    [field]: data[field],
    active: data.active,
    externalId: data.externalId,
  };
  if (kind === "Users") {
    Object.assign(resource, { displayName: data.displayName, name: data.name, emails: data.emails, title: data.title });
    if (data.enterprise) {
      resource.enterprise = data.enterprise;
      resource.schemas.push(ENTERPRISE);
    }
  } else resource.members = data.members || [];
  return resource;
}
function fromBody(kind, body) {
  const data = { active: true };
  if (kind === "Users") {
    for (const key of ["userName", "externalId", "displayName", "title", "name", "emails", "active", ENTERPRISE])
      if (body[key] !== undefined) applyUser(data, key, body[key]);
  } else {
    data.displayName = text(body.displayName, "displayName");
    data.externalId = text(body.externalId, "externalId");
    if (body.members !== undefined) data.members = members(body.members);
    if (body.active !== undefined) data.active = bool(body.active);
  }
  return data;
}
// People roster mirrors the directory so access reviews and acknowledgement coverage use SCIM data.
export function personFrom(user) {
  const email = user.emails?.find((e) => e.primary)?.value || user.emails?.[0]?.value || user.userName;
  return {
    title: user.displayName || [user.name?.givenName, user.name?.familyName].filter(Boolean).join(" ") || user.userName,
    Email: email,
    Team: user.enterprise?.department || "",
    Status: user.active ? "Active" : "Left",
    source: "Directory",
  };
}
// Read-only discovery documents (RFC 7643 sections 5 to 7). Provisioning validators call these first.
// They describe only what this server accepts and need the same bearer token as Users and Groups.
const CORE = "urn:ietf:params:scim:schemas:core:2.0:";
const attr = (name, type = "string", extra = {}) => ({
  name, type, multiValued: false, required: false, caseExact: false,
  mutability: "readWrite", returned: "default", uniqueness: "none", ...extra,
});
const scimSchemas = [
  {
    id: CORE + "User", name: "User", description: "Directory person",
    attributes: [
      attr("userName", "string", { required: true, uniqueness: "server", mutability: "immutable" }),
      attr("name", "complex", { subAttributes: [attr("givenName"), attr("familyName"), attr("formatted")] }),
      attr("displayName"), attr("title"), attr("active", "boolean"),
      attr("emails", "complex", { multiValued: true, subAttributes: [attr("value"), attr("type"), attr("primary", "boolean")] }),
    ],
  },
  {
    id: CORE + "Group", name: "Group", description: "Directory group used for role mapping",
    attributes: [
      attr("displayName", "string", { required: true, uniqueness: "server" }),
      attr("members", "complex", { multiValued: true, subAttributes: [attr("value", "string", { mutability: "immutable" })] }),
    ],
  },
  {
    id: ENTERPRISE, name: "EnterpriseUser", description: "Enterprise user extension",
    attributes: enterpriseFields.map((f) => attr(f, f === "manager" ? "complex" : "string")),
  },
].map((s) => ({ schemas: [CORE + "Schema"], ...s, meta: { resourceType: "Schema", location: "/scim/v2/Schemas/" + s.id } }));
const scimTypes = [
  { id: "User", name: "User", endpoint: "/Users", schema: CORE + "User", schemaExtensions: [{ schema: ENTERPRISE, required: false }] },
  { id: "Group", name: "Group", endpoint: "/Groups", schema: CORE + "Group" },
].map((t) => ({ schemas: [CORE + "ResourceType"], ...t, meta: { resourceType: "ResourceType", location: "/scim/v2/ResourceTypes/" + t.id } }));
const listOf = (items) => ({
  schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
  totalResults: items.length, startIndex: 1, itemsPerPage: items.length, Resources: items,
});
// Returns undefined for non-discovery paths, null for an unknown discovery id.
export function discovery(kind, id) {
  if (kind === "ServiceProviderConfig")
    return id ? null : {
      schemas: [CORE + "ServiceProviderConfig"],
      patch: { supported: true },
      bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 200 },
      changePassword: { supported: false },
      sort: { supported: false },
      etag: { supported: false },
      authenticationSchemes: [{ type: "oauthbearertoken", name: "Bearer token", description: "Token set by the operator", primary: true }],
      meta: { resourceType: "ServiceProviderConfig", location: "/scim/v2/ServiceProviderConfig" },
    };
  const set = kind === "Schemas" ? scimSchemas : kind === "ResourceTypes" ? scimTypes : undefined;
  if (!set) return undefined;
  return id ? set.find((s) => s.id === id) || null : listOf(set);
}
export function scim(env, db) {
  const admit = scimGate(env.SCIM_SOURCE_CIDRS, db);
  return async (req, res) => {
    if (Object.keys(req.query ?? {}).some(key => /^(?:access_token|token|bearer|authorization)$/i.test(key)))
      return res.sendStatus(400);
    const match = /^Bearer (\S+)$/.exec(req.get("authorization") || "");
    if (!scimProviders.includes(env.SSO_PROVIDER) || !match) return res.sendStatus(401);
    if (!(await admit(req.ip, res, () => equal(digest(match[1]).toString("hex"), env.SCIM_TOKEN_HASH)))) return;
    req.logActor = { role: "system" };
    const { kind, id } = req.params;
    const described = discovery(kind, id);
    if (described !== undefined) {
      if (req.method !== "GET") return res.sendStatus(405);
      if (!described) return res.sendStatus(404);
      return res.type("application/scim+json").json(described);
    }
    if (!["Users", "Groups"].includes(kind)) return res.sendStatus(404);
    const field = kind === "Users" ? "userName" : "displayName";
    try {
      const filter = req.query.filter;
      const query =
        filter && /^(userName|externalId|displayName) eq "([^"]{1,256})"$/i.exec(String(filter));
      const filterable = kind === "Users" ? ["username", "externalid"] : ["displayname", "externalid"];
      if (filter && (!query || !filterable.includes(query[1].toLowerCase())))
        throw invalid("Unsupported filter", "invalidFilter");
      const byIndex = query && query[1].toLowerCase() === field.toLowerCase();
      let rows = await db.list(kind, byIndex ? query[2] : null);
      if (query && !byIndex) rows = rows.filter((r) => r.externalId === query[2]);
      const start = Number(req.query.startIndex ?? 1),
        count = Number(req.query.count ?? 100);
      if (!Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(count) || count < 0)
        throw invalid("Invalid paging");
      const row = rows.find((r) => r.id === id);
      if (id && !row) return res.sendStatus(404);
      res.type("application/scim+json");
      if (req.method === "GET") {
        const page = rows.slice(start - 1, start - 1 + Math.min(count, 200));
        return res.json(
          id
            ? resourceFrom(kind, row.id, row)
            : {
                schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
                totalResults: rows.length,
                startIndex: start,
                itemsPerPage: page.length,
                Resources: page.map((r) => resourceFrom(kind, r.id, r)),
              },
        );
      }
      const body = req.body || {};
      let data;
      if ((req.method === "POST" && !id) || (req.method === "PUT" && id)) data = fromBody(kind, body);
      else if (req.method === "DELETE" && id) data = { ...row, active: false };
      else if (req.method === "PATCH" && id) data = patch(kind, row, body.Operations);
      else return res.sendStatus(405);
      if (typeof data[field] !== "string" || !data[field].trim() || typeof data.active !== "boolean")
        throw invalid("Missing " + field);
      if (kind === "Users" && row && row.userName.toLowerCase() !== data.userName.toLowerCase())
        throw new ScimError(409, "mutability", "userName cannot change");
      const resource = resourceFrom(kind, id || randomUUID(), data);
      if (req.method === "PATCH" && isDeepStrictEqual(resource, resourceFrom(kind, id, row)))
        return res.status(200).json(resource);
      try {
        const persist = async store => {
          await store.put(kind, resource, resource.id, data[field]);
          if (kind === "Users") await store.put("people", personFrom(resource), resource.id);
          if (kind === "Users" && !resource.active) await store.purgeSessions(resource.userName);
          const action = "scim-" + req.method.toLowerCase();
          await store.put("events", { title: action + " " + kind, action, kind, record: resource.id, actor: "SCIM" });
        };
        if (db.transaction) await db.transaction(persist);
        else await persist(db);
      } catch (e) {
        if (e.code === "23505") throw new ScimError(409, "uniqueness", "Already exists");
        throw e;
      }
      return req.method === "DELETE"
        ? res.sendStatus(204)
        : res.status(id ? 200 : 201).json(resource);
    } catch (e) {
      if (!(e instanceof ScimError)) throw e;
      res.status(e.status);
      res.type("application/scim+json");
      return res.json({ schemas: [ERROR], status: String(e.status), scimType: e.scimType, detail: e.message });
    }
  };
}

export class GroupOverage extends Error {}

function verifiedGroups(env, claims) {
  if (env.SSO_PROVIDER === "entra_id" && env.SSO_GROUPS_CLAIM === "groups" &&
      (claims.hasgroups || claims._claim_names?.groups)) throw new GroupOverage();
  const value = env.SSO_GROUPS_CLAIM && claims[env.SSO_GROUPS_CLAIM];
  if (!value) return [];
  const groups = Array.isArray(value) ? value : [value];
  if (groups.length > 200) throw new GroupOverage();
  return groups.filter((v) => typeof v === "string" && v.length <= 256);
}
// Resolution order: deactivated directory entry denies; a workspace suspension denies; then a workspace
// role assignment; then the highest mapped role from directory groups (SCIM) or token groups; then
// SSO_DEFAULT_ROLE. SSO can never produce the local operator.
export async function finishSignIn(env, db, auth, flow, request, createSession) {
  const email = await auth.finish(flow, request);
  const resolved = await roleFor(env, db, email, flow.groups);
  if (resolved && !flow.test) await createSession({email, groups:flow.groups});
  return {email, resolved};
}
export async function roleFor(env, db, email, groups = []) {
  const [user] = await db.list("Users", email);
  if (user ? !user.active : env.SSO_JIT !== "true") return null;
  const entry = assignmentFor(await readState(db), email);
  if (entry?.suspended) return null;
  if (roles.includes(entry?.role)) return entry.role;
  const mapping = groupMapping(env) ?? {};
  // Only mapped groups can grant a role, so read those by index instead of every directory group.
  const roles_ = user
    ? (await mappedGroups(db, mapping))
        .filter((g) => g.active && g.members?.some((m) => m.value === user.id))
        .map((g) => mapping[g.displayName])
    : groups.map((name) => mapping[name]);
  return highest(roles_) ?? defaultRole(env);
}
// Outside parties (auditors and NDA guests) sign in with a scoped invite link instead of SSO.
export async function inviteRole(db, id, now = Date.now()) {
  const invite = (await db.list("invites")).find((i) => i.id === id);
  if (!invite || invite.revoked || !(Date.parse(invite.expires) > now)) return null;
  if (invite.rule && !(await db.list("trust-rules")).some(r=>r.id===invite.rule && r.active)) return null;
  if (!["auditor", "guest"].includes(invite.role)) return null;
  return {role:invite.role, email:invite.email, ...(invite.audit ? {audit:invite.audit} : {}),
    ...(Array.isArray(invite.documents) && {documents:invite.documents})};
}

// Session enforcement is separate from evidence collection. Never grant access from a snapshot.
export async function reconcileGoogleSessions(db, readDirectory) {
  const shouldRevoke = await readDirectory();
  return db.transaction(async store=>{
    const revoked = new Set([...(await store.signedInAccounts())].filter(shouldRevoke));
    if (!revoked.size) return 0;
    for (const person of await store.list("people")) {
      if (!revoked.has(person.Email?.toLowerCase())) continue;
      const current = await store.lockRecord("people",person.id);
      if (current && revoked.has(current.Email?.toLowerCase()) && current.Status!=="Left")
        await store.put("people",{...current,Status:"Left"},person.id);
    }
    for (const email of revoked) await store.purgeSessions(email);
    await store.put("events",{title:"Workspace sessions revoked",action:"deactivate",kind:"people",actor:"System",count:revoked.size});
    return revoked.size;
  });
}
