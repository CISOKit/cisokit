/** Multi-account AWS scope with assumed roles. All accounts, roles and responses are synthetic. */
import { describe, expect, it, vi } from "vitest";
import { awsAccounts, awsChecks, awsReader, awsScope, assumeAccount, sessionName } from "./aws-checks.mjs";
import { providerReaders } from "./collectors-connections.mjs";
import { checks, runChecks, record } from "./collectors.mjs";
import { POPULATION, populationKind } from "./collectors-receipts.mjs";
import { awsFixture } from "./sample-replay.mjs";

const now = Date.UTC(2026,11,23);
const a = "111111111111", b = "222222222222", c = "333333333333";
const role = account => "arn:aws:iam::" + account + ":role/evidence/CISOKitEvidenceRead";
const env = (extra = {}) => ({AWS_REGION:"us-east-1", AWS_CHECK_EXTERNAL_ID:"synthetic-external-id",
  AWS_CHECK_ACCOUNTS:a + "=" + role(a) + "," + b + "=" + role(b), ...extra});
const byId = id => awsChecks.filter(check => check.id === id);
const denied = () => Object.assign(Error("arn:aws:iam::111111111111:denied"), {name:"AccessDenied"});

// Synthetic STS. Credentials name their account so the fake readers can route by account.
function sts({identity = account => account, refuse = new Set()} = {}) {
  const calls = [];
  const send = vi.fn(async ({credentials}, operation, input) => {
    calls.push({operation, input, credentials});
    if (operation === "AssumeRole") {
      const account = input.RoleArn.split(":")[4];
      if (refuse.has(account)) throw denied();
      return {Credentials:{AccessKeyId:"synthetic-" + account, SecretAccessKey:"synthetic-secret", SessionToken:"synthetic-session",
        Expiration:new Date(Date.now() + 900000)}};
    }
    const account = identity(credentials.accessKeyId.slice(10));
    return {Account:account, Arn:"arn:aws:sts::" + account + ":assumed-role/CISOKitEvidenceRead/" + sessionName};
  });
  return {send, calls};
}
function context(config, {fixtures = {}, refuse, identity} = {}) {
  const fake = sts({refuse, identity});
  const readers = [];
  const aws = awsAccounts(config, {
    assume:(scope, entry) => assumeAccount(scope, entry, {send:fake.send}),
    reader:(region, credentials) => {
      const account = credentials.accessKeyId.slice(10);
      readers.push({account, region});
      const read = fixtures[account] ?? awsFixture(now, true);
      const wrapped = (op, input) => read(op, input, region);
      wrapped.region = region;
      return wrapped;
    },
  });
  return {aws, fake, readers};
}

describe("declared scope validation", () => {
  it("accepts account and role pairs, regions and an external ID", () => {
    expect(awsScope(env({AWS_CHECK_REGIONS:"us-east-1, eu-west-2"}))).toMatchObject({
      accounts:[{account:a, roleArn:role(a), partition:"aws", roleName:"CISOKitEvidenceRead"}, {account:b}],
      regions:["us-east-1","eu-west-2"], stsRegion:"us-east-1", externalId:"synthetic-external-id"});
    expect(awsScope({AWS_REGION:"us-east-1"})).toBeNull();
    expect(awsScope(env()).regions).toEqual(["us-east-1"]);
  });
  it.each([
    ["blank list", {AWS_CHECK_ACCOUNTS:" "}],
    ["empty entry", {AWS_CHECK_ACCOUNTS:a+"="+role(a)+","}],
    ["unknown region", {AWS_CHECK_REGIONS:"xx-east-9"}],
    ["wrong partition", {AWS_CHECK_REGIONS:"cn-north-1"}],
    ["wrong STS partition", {AWS_REGION:"us-gov-west-1"}],
    ["short account", {AWS_CHECK_ACCOUNTS:"1111=" + role(a)}],
    ["role in another account", {AWS_CHECK_ACCOUNTS:a + "=" + role(b)}],
    ["not a role", {AWS_CHECK_ACCOUNTS:a + "=arn:aws:iam::" + a + ":user/someone"}],
    ["duplicate account", {AWS_CHECK_ACCOUNTS:a + "=" + role(a) + "," + a + "=" + role(a)}],
    ["mixed partitions", {AWS_CHECK_ACCOUNTS:a + "=" + role(a) + "," + b + "=arn:aws-cn:iam::" + b + ":role/x"}],
    ["role name too long", {AWS_CHECK_ACCOUNTS:a + "=arn:aws:iam::" + a + ":role/" + "x".repeat(65)}],
    ["query in arn", {AWS_CHECK_ACCOUNTS:a + "=" + role(a) + "?x=1"}],
    ["bad region", {AWS_CHECK_REGIONS:"us-east-1,../x"}],
    ["too many regions", {AWS_CHECK_REGIONS:Array.from({length:11},(_, i) => "us-east-" + (i + 1)).join(",")}],
    ["missing deployment region", {AWS_REGION:""}],
    ["missing external ID", {AWS_CHECK_EXTERNAL_ID:""}],
    ["external ID with spaces", {AWS_CHECK_EXTERNAL_ID:"has spaces"}],
    ["too many accounts", {AWS_CHECK_ACCOUNTS:Array.from({length:51},(_, i) => String(100000000000 + i) + "=" + role(String(100000000000 + i))).join(",")}],
  ])("rejects %s", (_name, extra) => expect(awsScope(env(extra))).toEqual({invalid:true}));
  it("fails closed on an invalid declaration instead of reading the deployment account", async () => {
    const aws = awsAccounts(env({AWS_CHECK_EXTERNAL_ID:""}));
    const rows = await runChecks({aws, now}, awsChecks);
    expect(rows.every(row => row.result === "Error")).toBe(true);
  });
  it("keeps the single deployment account reader when no accounts are declared", () => {
    expect(typeof providerReaders({AWS_REGION:"us-east-1", KMS_KEY_ID:"synthetic"}).aws).toBe("function");
    expect(providerReaders({AWS_REGION:"us-east-1"}).aws).toBeNull();
    const multi = providerReaders(env()).aws;
    expect(multi.accounts.map(x => x.account)).toEqual([a, b]);
    expect(JSON.stringify(multi)).not.toContain("synthetic-external-id");
    expect(awsReader("us-east-1").region).toBe("us-east-1");
  });
});

describe("assumed sessions", () => {
  const scope = awsScope(env());
  it("assumes the declared role with the external ID and a 15 minute session", async () => {
    const fake = sts();
    const credentials = await assumeAccount(scope, scope.accounts[0], {send:fake.send});
    expect(fake.calls[0]).toMatchObject({operation:"AssumeRole", input:{RoleArn:role(a), ExternalId:"synthetic-external-id",
      RoleSessionName:sessionName, DurationSeconds:900}});
    expect(fake.calls[1]).toMatchObject({operation:"GetCallerIdentity", credentials});
    expect(credentials.expiration.getTime()).toBeGreaterThan(Date.now());
  });
  it("rejects a session whose identity is not the declared account and role", async () => {
    await expect(assumeAccount(scope, scope.accounts[0], {send:sts({identity:() => c}).send})).rejects.toThrow("Identity mismatch");
    const wrongRole = vi.fn(async (_options, operation) => operation === "AssumeRole" ?
      {Credentials:{AccessKeyId:"k", SecretAccessKey:"s", SessionToken:"t", Expiration:new Date(Date.now() + 1000)}} :
      {Account:a, Arn:"arn:aws:sts::" + a + ":assumed-role/OtherRole/" + sessionName});
    await expect(assumeAccount(scope, scope.accounts[0], {send:wrongRole})).rejects.toThrow("Identity mismatch");
    const expired = vi.fn(async () => ({Credentials:{AccessKeyId:"k", SecretAccessKey:"s", SessionToken:"t", Expiration:new Date(0)}}));
    await expect(assumeAccount(scope, scope.accounts[0], {send:expired})).rejects.toThrow("Invalid session");
  });
});

describe("aggregated multi-account checks", () => {
  it("passes only when every declared account passes and names items by account", async () => {
    const {aws, fake} = context(env({AWS_CHECK_REGIONS:"us-east-1,eu-west-2"}));
    const rows = await runChecks({aws, now}, awsChecks);
    expect(rows.map(r => r.result)).toEqual(Array(12).fill("Passed"));
    // One assume and one identity check per account for the whole run.
    expect(fake.calls.filter(x => x.operation === "AssumeRole")).toHaveLength(2);
    const guard = rows.find(r => r.id === "aws-guardduty");
    expect(guard).toMatchObject({total:4, failures:0, accounts:{declared:2, unavailable:[]}, detail:"0 exceptions across 2 accounts"});
    expect(guard[POPULATION].map(i => i.id).sort()).toEqual([a + "/eu-west-2/guardduty", a + "/us-east-1/guardduty",
      b + "/eu-west-2/guardduty", b + "/us-east-1/guardduty"]);
    expect(rows.find(r => r.id === "aws-root-mfa")[POPULATION].map(i => i.id)).toEqual([a + "/root-mfa", b + "/root-mfa"]);
    for (const row of rows) expect(row.detail).not.toMatch(/\d{12}|arn:|synthetic/);
  });
  it("fails when one account fails and reports both accounts' items", async () => {
    const {aws} = context(env(), {fixtures:{[b]:awsFixture(now, false)}});
    const [row] = await runChecks({aws, now}, byId("aws-root-mfa"));
    expect(row).toMatchObject({result:"Failed", total:2, failures:1});
    expect(row[POPULATION]).toEqual([{id:a + "/root-mfa", result:"Pass"}, {id:b + "/root-mfa", result:"Fail"}]);
  });
  it("preserves observed failures when another account is inaccessible", async () => {
    const {aws}=context(env(),{fixtures:{[a]:awsFixture(now,false)},refuse:new Set([b])});
    const [row]=await runChecks({aws,now},byId("aws-root-mfa"));
    expect(row).toMatchObject({result:"Error",accounts:{failed:[a],unavailable:[b]}});
    expect(row[POPULATION]).toBeUndefined();
  });
  it("never hides an inaccessible account behind passing ones", async () => {
    const {aws} = context(env(), {refuse:new Set([b])});
    const rows = await runChecks({aws, now}, awsChecks);
    for (const row of rows) {
      expect(row).toMatchObject({result:"Error", detail:"Permission missing for this check", accounts:{declared:2, unavailable:[b]}});
      expect(row[POPULATION]).toBeUndefined();
    }
  });
  it("treats an identity mismatch, a missing permission and a partial page in one account as Error", async () => {
    const mismatch = context(env(), {identity:account => account === b ? c : account});
    expect((await runChecks({aws:mismatch.aws, now}, byId("aws-root-mfa")))[0]).toMatchObject({result:"Error", detail:"Check could not complete"});
    const noPermission = async op => { if (op === "DescribeSecurityGroups") throw denied(); return awsFixture(now, true)(op); };
    const permission = context(env(), {fixtures:{[a]:noPermission}});
    expect((await runChecks({aws:permission.aws, now}, byId("aws-admin-ports")))[0])
      .toMatchObject({result:"Error", detail:"Permission missing for this check", accounts:{unavailable:[a]}});
    const partial = async (op, input) => op === "ListUsers" ? {Users:[{UserName:"synthetic"}], IsTruncated:true} : awsFixture(now, true)(op, input);
    const truncated = context(env(), {fixtures:{[b]:partial}});
    expect((await runChecks({aws:truncated.aws, now}, byId("aws-access-key-age")))[0]).toMatchObject({result:"Error", accounts:{unavailable:[b]}});
  });
  it("reads regional services in every declared region and global services once", async () => {
    const {aws, readers} = context(env({AWS_CHECK_REGIONS:"us-east-1,eu-west-2"}));
    await runChecks({aws, now}, [...byId("aws-rds-encrypted"), ...byId("aws-root-mfa")]);
    expect(readers.map(r => r.account + ":" + r.region)).toEqual([a + ":us-east-1", a + ":eu-west-2", b + ":us-east-1", b + ":eu-west-2",
      a + ":us-east-1", b + ":us-east-1"]);
  });
  it("seals the aggregated population and keeps account IDs out of control results", async () => {
    const data = new Map();
    const db = {put:async (k, v, id = crypto.randomUUID()) => data.set(k + id, {...structuredClone(v), id, kind:k}),
      list:async k => [...data.values()].filter(r => r.kind === k), lockRecord:async (k, id) => {
        const row=data.get(k+id);
        if (!row) return null;
        const {kind,...record}=row;
        return record;
      }};
    await db.put("controls", {title:"Root MFA", check:"aws-root-mfa"});
    const {aws} = context(env(), {fixtures:{[b]:awsFixture(now, false)}});
    await record(db, await runChecks({aws, now}, checks.filter(c=>c.id==="aws-root-mfa")), now);
    expect((await db.list("collection-receipts"))[0].receipts[0]).toMatchObject({assertion:{result:"Fail",total:2,failures:1},populationFile:{status:"Sealed"}});
    const [population] = await db.list(populationKind);
    expect(population.awsScope).toEqual({accounts:[a,b],regions:[]});
    expect(population.items.map(i => i.id)).toEqual([a + "/root-mfa", b + "/root-mfa"]);
    for (const kind of ["control-tests", "snapshot", "observations", "collection-receipts"])
    for (const account of [a, b]) expect(JSON.stringify(await db.list(kind)), kind).not.toContain(account);
    expect((await db.list("collection-runs"))[0].history[0].checks[0].accounts).toEqual({declared:2, unavailable:[]});
  });
  it("keeps empty and malformed inventories out of passing results", async () => {
    for (const read of [async()=>({DBInstances:[]}),async()=>({DBInstances:[{DBInstanceIdentifier:"db",StorageEncrypted:"false"}]})]) {
      const multi=context(env(),{fixtures:{[a]:read,[b]:read}});
      for (const aws of [read,multi.aws]) {
        const [row]=await runChecks({aws,now},byId("aws-rds-encrypted"));
        expect(row.result).toBe((await read()).DBInstances.length ? "Error" : "Not run");
      }
    }
  });
  it("reports Not run without any AWS connection", async () => {
    expect((await runChecks({now}, awsChecks)).every(r => r.result === "Not run")).toBe(true);
  });
});
