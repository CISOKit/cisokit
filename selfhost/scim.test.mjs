import { testAddress } from "./test-address.mjs";
import { client } from "./scim-fixture.mjs";
import { it, expect, vi, describe } from "vitest";
import { randomUUID } from "node:crypto";
import { scim, digest, patch, applyUser, personFrom, bool } from "./auth.mjs";

const ENTERPRISE = "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User";

for (const provider of ["okta", "entra_id", "google_workspace"])
  describe(provider + " directory provisioning", () => {
    it("blocks provisioning outside the source network and above the request limit", async () => {
      const { db, call } = client(provider);
      db.reserveScim = vi.fn(async () => 61);
      const user = {userName:testAddress("blocked")};
      expect((await call("POST","Users",user,{},"198.51.100.1")).status).toBe(403);
      expect(db.reserveScim).not.toHaveBeenCalled();
      expect((await call("POST","Users",user)).status).toBe(429);
      expect(await db.list("Users")).toEqual([]);
      expect(await db.list("events")).toMatchObject([{action:"rate-limit",actor:"SCIM"}]);
    });
    it("audits provisioning without storing directory details in the event", async () => {
      const { db, call } = client(provider);
      const created = await call("POST", "Users", { userName: testAddress("review"), active: true });
      expect(created.status).toBe(201);
      const events = await db.list("events");
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ actor: "SCIM", action: "scim-post", kind: "Users", record: created.body.id });
      expect(JSON.stringify(events)).not.toContain("@");
    });
    it("rejects URL credentials and audits a repeated deactivation only once", async () => {
      const { db, call } = client(provider);
      expect((await call("GET", "Users", undefined, { access_token: randomUUID() })).status).toBe(400);
      const user = await call("POST", "Users", { userName: testAddress("retry") });
      const body = { Operations: [{ op: "replace", path: "active", value: false }] };
      for (let i=0; i<2; i++)
        expect(await call("PATCH", "Users/"+user.body.id, body)).toMatchObject({status:200,body:{active:false}});
      expect((await db.list("events")).filter(e=>e.action==="scim-patch")).toHaveLength(1);
      expect(db.purgeSessions).toHaveBeenCalledTimes(1);
    });
    it("creates, filters and reads users", async () => {
      const { call } = client(provider);
      const created = await call("POST", "Users", {
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:User", ENTERPRISE],
        userName: testAddress("Person", "Example.test"),
        externalId: "ext-1",
        name: { givenName: "Pat", familyName: "Lee", middleName: "ignored" },
        emails: [{ value: testAddress("person"), type: "work", primary: true }],
        active: true,
        addresses: [{ type: "work", locality: "Synthetic" }],
        [ENTERPRISE]: { department: "Finance", employeeNumber: "7", unknown: "dropped" },
        password: "never stored",
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ userName: testAddress("Person", "Example.test"), externalId: "ext-1", enterprise: { department: "Finance", employeeNumber: "7" } });
      expect(created.body).not.toHaveProperty("password");
      expect(created.body).not.toHaveProperty("addresses");
      expect(created.body.name).toEqual({ givenName: "Pat", familyName: "Lee" });
      expect(created.body.schemas).toContain(ENTERPRISE);
      const byName = await call("GET", "Users", undefined, { filter: 'userName eq "' + testAddress("person") + '"' });
      expect(byName.body.totalResults).toBe(1);
      const byExternal = await call("GET", "Users", undefined, { filter: 'externalId eq "ext-1"' });
      expect(byExternal.body.Resources[0].id).toBe(created.body.id);
      const missing = await call("GET", "Users", undefined, { filter: 'userName eq "' + testAddress("nobody") + '"' });
      expect(missing.body.totalResults).toBe(0);
      const one = await call("GET", "Users/" + created.body.id);
      expect(one.body.userName).toBe(testAddress("Person", "Example.test"));
      expect((await call("GET", "Users/" + randomUUID())).status).toBe(404);
    });
    it("rejects unsupported filters and paths with SCIM error bodies", async () => {
      const { call } = client(provider);
      const bad = await call("GET", "Users", undefined, { filter: 'title co "x"' });
      expect(bad).toMatchObject({ status: 400, body: { scimType: "invalidFilter", status: "400" } });
      const wrongKind = await call("GET", "Groups", undefined, { filter: 'userName eq "x"' });
      expect(wrongKind.body.scimType).toBe("invalidFilter");
      const user = await call("POST", "Users", { userName: testAddress("a") });
      const path = await call("PATCH", "Users/" + user.body.id, { Operations: [{ op: "replace", path: "roles", value: "admin" }] });
      expect(path).toMatchObject({ status: 400, body: { scimType: "invalidPath" } });
      const op = await call("PATCH", "Users/" + user.body.id, { Operations: [{ op: "move", path: "title", value: "x" }] });
      expect(op.body.scimType).toBe("invalidSyntax");
      const empty = await call("PATCH", "Users/" + user.body.id, { Operations: [] });
      expect(empty.status).toBe(400);
      const paging = await call("GET", "Users", undefined, { startIndex: "0" });
      expect(paging.status).toBe(400);
    });
    it("applies attribute updates in both directory styles", async () => {
      const { call, db } = client(provider);
      const user = await call("POST", "Users", { userName: testAddress("b"), emails: [{ value: testAddress("b"), type: "work", primary: true }] });
      const id = user.body.id;
      const updated = await call("PATCH", "Users/" + id, {
        schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
        Operations: [
          { op: "Replace", path: 'emails[type eq "work"].value', value: testAddress("b.new") },
          { op: "Add", path: "title", value: "Analyst" },
          { op: "replace", path: ENTERPRISE + ":department", value: "Security" },
          { op: "replace", path: ENTERPRISE + ":manager", value: { value: "mgr-1" } },
          { op: "Add", path: 'phoneNumbers[type eq "work"].value', value: "0000" },
          { op: "replace", value: { "name.familyName": "Doe", displayName: "B Doe", active: "False" } },
        ],
      });
      expect(updated.status).toBe(200);
      expect(updated.body).toMatchObject({
        title: "Analyst",
        displayName: "B Doe",
        active: false,
        name: { familyName: "Doe" },
        enterprise: { department: "Security", manager: "mgr-1" },
      });
      expect(updated.body.emails[0]).toEqual({ value: testAddress("b.new"), type: "work", primary: true });
      expect(db.bucket("people").get(id)).toMatchObject({ Email: testAddress("b.new"), Team: "Security", Status: "Left", title: "B Doe" });
      const removed = await call("PATCH", "Users/" + id, { Operations: [{ op: "remove", path: "title" }] });
      expect(removed.body.title).toBeUndefined();
      const rename = await call("PATCH", "Users/" + id, { Operations: [{ op: "replace", path: "userName", value: testAddress("other") }] });
      expect(rename).toMatchObject({ status: 409, body: { scimType: "mutability" } });
    });
    it("manages group members and names", async () => {
      const { call } = client(provider);
      const a = randomUUID(),
        b = randomUUID();
      const group = await call("POST", "Groups", { displayName: "Editors", externalId: "g-1", members: [{ value: a, display: "A" }] });
      expect(group.body.members).toEqual([{ value: a }]);
      const id = group.body.id;
      let out = await call("PATCH", "Groups/" + id, { Operations: [{ op: "add", path: "members", value: [{ value: b }] }] });
      expect(out.body.members.map((m) => m.value)).toEqual([a, b]);
      out = await call("PATCH", "Groups/" + id, { Operations: [{ op: "remove", path: 'members[value eq "' + a + '"]' }] });
      expect(out.body.members).toEqual([{ value: b }]);
      out = await call("PATCH", "Groups/" + id, { Operations: [{ op: "replace", value: { displayName: "Reviewers" } }] });
      expect(out.body.displayName).toBe("Reviewers");
      out = await call("PATCH", "Groups/" + id, { Operations: [{ op: "remove", path: "members", value: [{ value: b }] }] });
      expect(out.body.members).toEqual([]);
      const filtered = await call("GET", "Groups", undefined, { filter: 'externalId eq "g-1"' });
      expect(filtered.body.totalResults).toBe(1);
      const bad = await call("PATCH", "Groups/" + id, { Operations: [{ op: "add", path: "members", value: [{ id: 1 }] }] });
      expect(bad.status).toBe(400);
    });
    it("deactivates on DELETE and keeps the person as left", async () => {
      const { call, db } = client(provider);
      const user = await call("POST", "Users", { userName: testAddress("c") });
      const gone = await call("DELETE", "Users/" + user.body.id);
      expect(gone.status).toBe(204);
      expect(db.bucket("Users").get(user.body.id).active).toBe(false);
      expect(db.bucket("people").get(user.body.id).Status).toBe("Left");
    });
  });

describe("SCIM discovery", () => {
  it("describes the supported resources to a validator", async () => {
    const { call, db } = client("entra_id");
    const config = await call("GET", "ServiceProviderConfig");
    expect(config.status).toBe(200);
    expect(config.body).toMatchObject({ patch: { supported: true }, bulk: { supported: false }, filter: { supported: true, maxResults: 200 } });
    const types = await call("GET", "ResourceTypes");
    expect(types.body.Resources.map((t) => t.endpoint)).toEqual(["/Users", "/Groups"]);
    expect((await call("GET", "ResourceTypes/User")).body.schemaExtensions[0].schema).toBe(ENTERPRISE);
    const schemas = await call("GET", "Schemas");
    expect(schemas.body.totalResults).toBe(3);
    const user = await call("GET", "Schemas/urn:ietf:params:scim:schemas:core:2.0:User");
    expect(user.body.attributes.map((a) => a.name)).toContain("userName");
    expect((await call("GET", "Schemas/unknown")).status).toBe(404);
    expect((await call("POST", "ServiceProviderConfig", {})).status).toBe(405);
    expect(db.bucket("Users").size).toBe(0);
  });
  it("refuses discovery without the bearer token", async () => {
    const handler = scim({ SSO_PROVIDER: "okta", SCIM_TOKEN_HASH: digest(randomUUID()).toString("hex") }, client("okta").db);
    const res = { sendStatus: vi.fn(), json: vi.fn() };
    await handler({ method: "GET", params: { kind: "ServiceProviderConfig" }, query: {}, get: () => "" }, res);
    expect(res.sendStatus).toHaveBeenCalledWith(401);
    expect(res.json).not.toHaveBeenCalled();
  });
});

describe("SCIM helpers", () => {
  it("parses directory booleans", () => {
    expect(bool("True")).toBe(true);
    expect(bool(false)).toBe(false);
    expect(() => bool("yes")).toThrow();
  });
  it("never mutates the stored row while patching", () => {
    const row = { userName: testAddress("d"), active: true, name: { givenName: "D" } };
    const next = patch("Users", row, [{ op: "replace", path: "name.givenName", value: "E" }]);
    expect(row.name.givenName).toBe("D");
    expect(next.name.givenName).toBe("E");
  });
  it("rejects oversized or non-text attribute values", () => {
    expect(() => applyUser({}, "title", "x".repeat(300))).toThrow();
    expect(() => applyUser({}, "displayName", { a: 1 })).toThrow();
  });
  it("builds a person from directory fields", () => {
    expect(personFrom({ userName: testAddress("e"), active: true, name: { givenName: "E", familyName: "F" } })).toMatchObject({
      title: "E F",
      Email: testAddress("e"),
      Status: "Active",
      source: "Directory",
    });
  });
});
