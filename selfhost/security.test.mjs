import { testAddress } from "./test-address.mjs";
import { it, expect, vi, describe } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { pack, unpack, verifyAttachments } from "./archive.mjs";
import { seal, open, index, wrapper, log, redact } from "./crypto.mjs";
import { adapter, scim, digest, hosting, hostingLink, presets, roleFor, inviteRole } from "./auth.mjs";
import { encode, verify } from "./operator.mjs";
import { inspectBucket, policyEnforcesSse } from "./bucket-checks.mjs";
import { frictions, release } from "./model.mjs";

// In-memory stand-in for the repository: kind-aware, with blind-index style lookups.
function memoryDb() {
  const store = new Map();
  const bucket = (k) => store.get(k) ?? store.set(k, new Map()).get(k);
  return {
    store,
    bucket,
    list: async (kind, lookup = null) =>
      [...bucket(kind).values()].filter(
        (r) =>
          !lookup ||
          [r.userName, r.displayName, r.email, r.Email].some(
            (v) => typeof v === "string" && v.toLowerCase() === lookup.toLowerCase(),
          ),
      ),
    reserveScim: async () => 1,
    purgeSessions: vi.fn(),
    put: async (kind, data, id = randomUUID()) => {
      bucket(kind).set(id, { ...data, id, updated: new Date().toISOString() });
      return id;
    },
  };
}
function response() {
  const res = { sendStatus: vi.fn(), type: vi.fn(), json: vi.fn() };
  res.status = vi.fn(() => res);
  return res;
}

it("rejects short, malformed and truncated sealed values", () => {
  const key = randomBytes(32), aad = ["tenant", "kind", "id", 1];
  const valid = seal(key, aad, "record");
  for (const box of ["", "AA==", valid + "!", valid.slice(0, -4)])
    expect(() => open(key, aad, box)).toThrow();
});

it("encrypts migration records under an independent passphrase", () => {
  const pass = randomUUID(),
    records = { controls: [{ title: "synthetic control" }] };
  const archive = pack(pass, records, {});
  expect(archive).not.toContain("synthetic control");
  expect(unpack(pass, archive).records).toEqual(records);
  expect(() => unpack(randomUUID(), archive)).toThrow();
  expect(() => pack("short", records, {})).toThrow();
});
it("checks current and historical attachments before restore and accepts older exports", () => {
  const pass = randomUUID(), id = randomUUID();
  const records = {history:[{previous:{object:id}}], "evidence-vault":[{object:id}]};
  const files = {[id]:Buffer.from("sample").toString("base64")};
  const archive = unpack(pass, pack(pass, records, files));
  expect(archive.manifestVerified).toBe(true);
  expect(verifyAttachments({records,files})).toBe(false);
  for (const changed of [{}, {...files,extra:""}, {[id]:"YWJj"}])
    expect(() => verifyAttachments({...archive,files:changed})).toThrow();
  expect(() => verifyAttachments({...archive,manifest:{}})).toThrow();
});
it("binds the box to the tenant, table, row and key version", () => {
  const key = randomBytes(32),
    ctx = ["a", "files", "row", 1],
    box = seal(key, ctx, "synthetic");
  expect(open(key, ctx, box).toString()).toBe("synthetic");
  for (let i = 0; i < 4; i++)
    expect(() =>
      open(
        key,
        ctx.map((v, j) => (i === j ? "changed" : v)),
        box,
      ),
    ).toThrow();
  const bad = Buffer.from(box, "base64");
  bad[15] ^= 1;
  expect(() => open(key, ctx, bad.toString("base64"))).toThrow();
  expect(index(key, " A ")).toBe(index(key, "a"));
  expect(index(key, "a")).not.toBe(index(randomBytes(32), "a"));
});
it("rewraps a DEK without decrypting any records", async () => {
  const key = randomBytes(32),
    old = wrapper("a", 1, randomBytes(32)),
    next = wrapper("a", 1, randomBytes(32));
  const first = await old.wrap(key),
    second = await next.wrap(await old.unwrap(first));
  expect(await next.unwrap(second)).toEqual(key);
  expect(() => old.unwrap(second)).toThrow();
});
it("refuses a local wrapping key of the wrong length", () => {
  expect(() => wrapper("a", 1, randomBytes(16))).toThrow();
});
it("passes a fixed KMS context on both operations", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce({ CiphertextBlob: randomBytes(48) })
    .mockResolvedValueOnce({ Plaintext: randomBytes(32) });
  const kms = wrapper("a", 1, null, "alias/review", { send });
  await kms.unwrap(await kms.wrap(randomBytes(32)));
  expect(send.mock.calls.map(([cmd]) => cmd.input.EncryptionContext)).toEqual(
    Array(2).fill({ tenant: "a", version: "1", purpose: "cisokit-data" }),
  );
});

describe("logging", () => {
  it("drops arbitrary event names and their arguments", () => {
    const write = vi.fn();
    const value = randomUUID();
    log({ password: value, evidence: value, dek: value, token: value }, write);
    expect(write.mock.calls[0][0]).not.toContain(value);
    expect(JSON.parse(write.mock.calls[0][0]).event).toBe("unknown");
  });
  it("redacts sensitive fields and credential shaped values", () => {
    const write = vi.fn();
    const value = randomBytes(24).toString("hex");
    log("write", write, {
      password: value,
      sessionToken: value,
      SAMLResponse: value,
      nested: { authorization: "Bearer " + value, list: [value] },
      contact: testAddress("person"),
      pem: "-----" + "BEGIN PRIVATE KEY-----",
      jwt: "eyJhbGciOi",
      query: "private search",
      displayName: "private name",
      count: 3,
      ok: true,
      kind: "controls",
    });
    const line = write.mock.calls[0][0];
    expect(line).not.toMatch(/private search|private name/);
    expect(line).not.toContain(value);
    expect(line).not.toContain(testAddress("person"));
    expect(line).not.toContain("BEGIN PRIVATE");
    const parsed = JSON.parse(line);
    expect(parsed.event).toBe("write");
    expect(parsed.fields).toMatchObject({ count: 3, ok: true, kind: "controls", password: "[redacted]" });
  });
  it("bounds depth, length and unsupported types", () => {
    expect(redact({ a: { b: { c: { d: { e: { f: 1 } } } } } }).a.b.c.d.e).toBe("[nested]");
    expect(redact({tenantId:"short", nonce:"short", state:"short", message:"prefix " + "x".repeat(32)}))
      .toEqual({tenantId:"[redacted]", nonce:"[redacted]", state:"[redacted]", message:"[redacted]"});
    expect(redact("x".repeat(300))).toBe("[long text]");
    expect(redact(() => 1)).toBe("[unsupported]");
    expect(redact(Array(50).fill(1))).toHaveLength(20);
  });
});

describe("managed hosting links", () => {
  it("keeps hosting links local unless a clean HTTPS link is configured", () => {
    for (const value of [
      undefined,
      "",
      "javascript:void(0)",
      "http://example.test",
      "https://"+testAddress("user","example.test")+"",
      "https://example.test/?a=1",
      "https://example.test/#x",
    ])
      expect(hosting(value)).toBe("/hosting");
    expect(hosting("https://example.test/start")).toBe("https://example.test/start");
  });
  it("adds only the friction point and release to the configured link", () => {
    const base = hosting("https://example.test/start");
    for (const from of frictions) {
      const u = new URL(hostingLink(base, from, release));
      expect([...u.searchParams.keys()].sort()).toEqual(["from", "v"]);
      expect(u.searchParams.get("from")).toBe(from);
      expect(u.origin + u.pathname).toBe("https://example.test/start");
    }
    expect(hostingLink("/hosting", "backups", release)).toBe("/hosting");
    expect(new URL(hostingLink(base, "Bad Value!", release)).searchParams.has("from")).toBe(false);
  });
  it("lists every friction point from the design", () => {
    expect(frictions).toEqual(["backups", "keys", "sso", "upgrade", "health", "support", "export"]);
  });
});

for (const provider of Object.keys(presets))
  describe(provider, () => {
    const token = randomUUID();
    const env = {
      SSO_PROVIDER: provider,
      SSO_PROTOCOL: "oidc",
      PUBLIC_ORIGIN: "https://review.invalid",
      SSO_DOMAIN: "example.test",
      OKTA_ISSUER: "https://id.invalid",
      ENTRA_TENANT_ID: randomUUID(),
      OIDC_CLIENT_ID: "test",
      OIDC_CLIENT_SECRET: randomUUID(),
      SCIM_SOURCE_CIDRS: "192.0.2.0/24", SCIM_TOKEN_HASH: digest(token).toString("hex"),
      SSO_GROUPS_CLAIM: "groups",
    };
    const email = testAddress("review");
    const client = (claims) => ({
      discovery: vi.fn(),
      enableNonRepudiationChecks: vi.fn(),
      ClientSecretPost: vi.fn(),
      randomPKCECodeVerifier: randomUUID,
      randomNonce: randomUUID,
      calculatePKCECodeChallenge: vi.fn(),
      buildAuthorizationUrl: vi.fn(() => new URL("https://id.invalid")),
      authorizationCodeGrant: vi.fn(async () => ({ claims: () => claims })),
    });
    const claimsFor = () => ({
      email,
      sub: "1",
      email_verified: true,
      hd: env.SSO_DOMAIN,
      tid: env.ENTRA_TENANT_ID,
      groups: ["Review"],
    });
    it("counts only public signing keys in the provider check", async () => {
      const mock = client(claimsFor());
      mock.discovery.mockImplementation(async issuer => ({
        serverMetadata: () => ({issuer:issuer.href.replace(/\/$/,""),jwks_uri:"https://keys.example.test/keys"}),
      }));
      const auth = await adapter(env, mock);
      const inspected = await auth.inspect(async () => Response.json({keys:[
        {kty:"RSA",use:"sig"}, {kty:"EC",use:"enc"}, {kty:"oct"},
      ]}));
      expect(inspected).toMatchObject({signingKeys:1,valid:true,discovery:"ok"});
      await expect(auth.inspect(async () => new Response("",{status:503}))).rejects.toThrow();
    });
    it("pins issuer and requests state, nonce and PKCE verification", async () => {
      const claims = claimsFor();
      const mock = client(claims);
      const auth = await adapter(env, mock),
        flow = { state: randomUUID() };
      await auth.start(flow);
      expect(mock.enableNonRepudiationChecks).toHaveBeenCalledOnce();
      expect(mock.discovery.mock.calls[0][0].hostname).toBe(
        {
          okta: "id.invalid",
          entra_id: "login.microsoftonline.com",
          google_workspace: "accounts.google.com",
        }[provider],
      );
      expect(mock.buildAuthorizationUrl.mock.calls[0][1]).toMatchObject({
        state: flow.state,
        nonce: flow.nonce,
        code_challenge_method: "S256",
      });
      expect(await auth.finish(flow, { originalUrl: "/sso/callback" })).toBe(email);
      expect(flow.groups).toEqual(["Review"]);
      expect(mock.authorizationCodeGrant.mock.calls[0][2]).toMatchObject({
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        pkceCodeVerifier: flow.verifier,
        idTokenExpected: true,
      });
      claims.email = testAddress("review", "other.test");
      await expect(auth.finish(flow, { originalUrl: "/sso/callback" })).rejects.toThrow();
    });
    it("applies the preset identity rules", async () => {
      const claims = { ...claimsFor(), email_verified: false };
      const flow = { state: randomUUID() };
      const auth = await adapter(env, client(claims));
      await auth.start(flow);
      await expect(auth.finish(flow, { originalUrl: "/sso/callback" })).rejects.toThrow();
      if (provider === "google_workspace") {
        const noDomain = { ...claimsFor(), hd: undefined };
        const g = await adapter(env, client(noDomain));
        await g.start(flow);
        await expect(g.finish(flow, { originalUrl: "/sso/callback" })).rejects.toThrow();
      }
      if (provider === "entra_id") {
        const otherTenant = { ...claimsFor(), tid: randomUUID() };
        const e = await adapter(env, client(otherTenant));
        await e.start(flow);
        await expect(e.finish(flow, { originalUrl: "/sso/callback" })).rejects.toThrow();
        await expect(adapter({ ...env, ENTRA_TENANT_ID: "common" }, client(claimsFor()))).rejects.toThrow();
      }
    });
    it("refuses plain HTTP origins and unknown protocols", async () => {
      await expect(adapter({ ...env, PUBLIC_ORIGIN: "http://review.invalid" }, client(claimsFor()))).rejects.toThrow();
      await expect(adapter({ ...env, SSO_PROTOCOL: "ws-fed" }, client(claimsFor()))).rejects.toThrow();
    });
    it("requires signed SAML and matching RelayState and request ID", async () => {
      let opts;
      let inResponseTo;
      class Mock {
        constructor(o) {
          opts = o;
        }
        getAuthorizeUrlAsync() {
          return "https://id.invalid";
        }
        validatePostResponseAsync() {
          return {
            profile: {
              email,
              nameID: "1",
              issuer: "source",
              inResponseTo: inResponseTo ?? opts.generateUniqueId(),
            },
          };
        }
      }
      const auth = await adapter(
        {
          ...env,
          SSO_PROTOCOL: "saml",
          SAML_ISSUER: "source",
          SAML_ENTRY_POINT: "https://id.invalid",
          SAML_CERT: "test",
        },
        null,
        Mock,
      );
      const flow = { state: randomUUID() };
      await auth.start(flow);
      expect(opts).toMatchObject({
        wantAssertionsSigned: true,
        wantAuthnResponseSigned: true,
        validateInResponseTo: "always",
        maxAssertionAgeMs: 300000,
        audience: "https://review.invalid/sso",
      });
      await expect(auth.finish(flow, { body: { RelayState: "bad" } })).rejects.toThrow();
      expect(await auth.finish(flow, { body: { RelayState: flow.state } })).toBe(email);
      inResponseTo = "_replayed";
      await expect(auth.finish(flow, { body: { RelayState: flow.state } })).rejects.toThrow();
    });
    it("gates SCIM, provisions, updates and deactivates supported users", async () => {
      const db = memoryDb();
      const handler = scim(env, db);
      const res = response();
      const req = {
        ip: "192.0.2.1", method: "POST",
        params: { kind: "Users" },
        query: {},
        get: () => null,
        body: { userName: email, emails: [{ value: email, type: "work", primary: true }] },
      };
      await handler(req, res);
      expect(res.sendStatus).toHaveBeenCalledWith(401);
      req.get = () => "Bearer " + randomUUID();
      await handler(req, res);
      expect(res.sendStatus).toHaveBeenLastCalledWith(401);
      req.get = () => "Bearer " + token;
      await handler(req, res);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(db.bucket("Users").size).toBe(1);
      req.params.id = [...db.bucket("Users").keys()][0];
      expect(db.bucket("people").get(req.params.id)).toMatchObject({ Email: email, Status: "Active" });
      req.method = "PATCH";
      req.body = {
        Operations: [
          { op: "Replace", path: "name.givenName", value: "Reviewer" },
          { op: "Replace", value: { displayName: "Reviewer" } },
        ],
      };
      await handler(req, res);
      expect(db.bucket("Users").get(req.params.id).name.givenName).toBe("Reviewer");
      req.body = { Operations: [{ op: "Replace", path: "active", value: false }] };
      await handler(req, res);
      expect(db.bucket("Users").get(req.params.id).active).toBe(false);
      expect(db.bucket("people").get(req.params.id).Status).toBe("Left");
    });
    it("restricts group provisioning to supported directories and keeps role input out", async () => {
      const db = { reserveScim: async () => 1, list: vi.fn(async () => []), put: vi.fn() };
      const res = response();
      const member = { value: randomUUID() };
      await scim(env, db)(
        {
          method: "POST",
          ip: "192.0.2.1", params: { kind: "Groups" },
          query: {},
          get: () => "Bearer " + token,
          body: { displayName: "Reviewers", members: [member], role: "admin" },
        },
        res,
      );
      {
        expect(res.status).toHaveBeenCalledWith(201);
        const group = db.put.mock.calls[0][1];
        expect(group.members).toEqual([member]);
        expect(group).not.toHaveProperty("role");
      }
    });
    it(provider + " checks role membership again after revocation", async () => {
      const roleEnv = {
        SSO_PROVIDER: provider,
        SSO_JIT: "true",
        SSO_DEFAULT_ROLE: "viewer",
        SSO_GROUP_ROLES: JSON.stringify({ Review: "editor", Audit: "auditor" }),
      };
      expect(await roleFor(roleEnv, { list: async () => [] }, testAddress("member"), ["Review"])).toBe(
        "editor",
      );
      expect(await roleFor(roleEnv, { list: async () => [] }, testAddress("member"), ["Audit", "Review"])).toBe(
        "editor",
      );
      const user = { id: randomUUID(), active: true },
        group = { active: true, displayName: "Review", members: [{ value: user.id }] };
      const db = { list: async (k) => (k === "Users" ? [user] : [group]) };
      expect(await roleFor(roleEnv, db, testAddress("member"))).toBe("editor");
      group.members = [];
      expect(await roleFor(roleEnv, db, testAddress("member"), ["Review"])).toBe("viewer");
      user.active = false;
      expect(await roleFor(roleEnv, db, testAddress("member"))).toBeNull();
    });
  });

describe("role defaults", () => {
  const empty = { list: async () => [] };
  it("needs just-in-time sign-in or a directory entry", async () => {
    expect(await roleFor({ SSO_JIT: "false" }, empty, testAddress("a"))).toBeNull();
  });
  it("uses the least privileged default unless viewer or none is chosen", async () => {
    expect(await roleFor({ SSO_JIT: "true" }, empty, testAddress("a"))).toBe("guest");
    expect(await roleFor({ SSO_JIT: "true", SSO_DEFAULT_ROLE: "admin" }, empty, testAddress("a"))).toBe("guest");
    expect(await roleFor({ SSO_JIT: "true", SSO_DEFAULT_ROLE: "viewer" }, empty, testAddress("a"))).toBe("viewer");
    expect(await roleFor({ SSO_JIT: "true", SSO_DEFAULT_ROLE: "none" }, empty, testAddress("a"))).toBeNull();
  });
  it("ignores malformed mapping configuration", async () => {
    expect(await roleFor({ SSO_JIT: "true", SSO_GROUP_ROLES: "{" }, empty, testAddress("a"), ["x"])).toBe("guest");
  });
  it("never maps a group to an unknown role", async () => {
    const env = { SSO_JIT: "true", SSO_GROUP_ROLES: JSON.stringify({ Root: "owner" }) };
    expect(await roleFor(env, empty, testAddress("a"), ["Root"])).toBe("guest");
  });
});

describe("invites for outside parties", () => {
  it("resolves only live, unrevoked auditor and guest invites", async () => {
    const db = memoryDb();
    const live = await db.put("invites", { role: "auditor", email: testAddress("audit"), expires: new Date(Date.now() + 60000).toISOString() });
    const expired = await db.put("invites", { role: "auditor", email: testAddress("audit"), expires: new Date(Date.now() - 1).toISOString() });
    const revoked = await db.put("invites", { role: "guest", email: testAddress("g"), revoked: true, expires: new Date(Date.now() + 60000).toISOString() });
    const elevated = await db.put("invites", { role: "admin", email: testAddress("x"), expires: new Date(Date.now() + 60000).toISOString() });
    expect(await inviteRole(db, live)).toEqual({ role: "auditor", email: testAddress("audit") });
    for (const id of [expired, revoked, elevated, randomUUID()]) expect(await inviteRole(db, id)).toBeNull();
  });
});

it("uses independent salts and rejects old operator digests", async () => {
  const pass = randomUUID(),
    hash = await encode(pass);
  expect(hash).not.toEqual(await encode(pass));
  expect(await verify(pass, hash)).toBe(true);
  expect(await verify(randomUUID(), hash)).toBe(false);
  expect(await verify(pass, digest(pass).toString("hex"))).toBe(false);
  await expect(encode("too short")).rejects.toThrow();
});

it("checks the configured key, versioning and all public access blocks", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce({
      ServerSideEncryptionConfiguration: {
        Rules: [
          {
            ApplyServerSideEncryptionByDefault: {
              SSEAlgorithm: "aws:kms",
              KMSMasterKeyID: "different",
            },
          },
        ],
      },
    })
    .mockResolvedValueOnce({ Status: "Enabled" })
    .mockResolvedValueOnce({ PublicAccessBlockConfiguration: { BlockPublicPolicy: true } })
    .mockResolvedValueOnce({});
  expect(await inspectBucket({ send }, "synthetic", "selected")).toEqual({
    encrypted: false,
    sseEnforced: false,
    versioned: true,
    privateAccess: false,
  });
  expect(send.mock.calls.every(([cmd]) => cmd.input.Bucket === "synthetic")).toBe(true);
});

it("redacts embedded credentials, URL parameters and identifying field names", () => {
  const fields = redact({message:"failed Bearer synthetic", detail:"/callback?code=synthetic", [testAddress("user")]:42});
  expect(JSON.stringify(fields)).not.toMatch(/synthetic|example.test/);
});

it("requires both unqualified bucket encryption denies", () => {
  const statement = (field, value) => ({ Effect: "Deny", Principal: "*", Action: "s3:PutObject", Resource: "arn:aws:s3:::synthetic/*", Condition: { StringNotEquals: { [field]: value } } });
  const a = statement("s3:x-amz-server-side-encryption", "aws:kms");
  const b = statement("s3:x-amz-server-side-encryption-aws-kms-key-id", "key");
  expect(policyEnforcesSse(JSON.stringify({Statement:[a,b]}), "synthetic", "key")).toBe(true);
  expect(policyEnforcesSse(JSON.stringify({Statement:[a]}), "synthetic", "key")).toBe(false);
  b.Condition.Null = { "example": "false" };
  expect(policyEnforcesSse(JSON.stringify({Statement:[a,b]}), "synthetic", "key")).toBe(false);
});
