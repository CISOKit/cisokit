// Fixed SDK operations. The task role supplies credentials, or short-lived assumed-role
// sessions when AWS_CHECK_ACCOUNTS declares a multi-account scope. Resource names
// stay in sealed items. Admin run diagnostics identify unavailable accounts.
import * as iam from "@aws-sdk/client-iam";
import * as ec2 from "@aws-sdk/client-ec2";
import * as trail from "@aws-sdk/client-cloudtrail";
import * as duty from "@aws-sdk/client-guardduty";
import * as rds from "@aws-sdk/client-rds";
import * as s3 from "@aws-sdk/client-s3-control";
import * as sts from "@aws-sdk/client-sts";
import { withPopulation, AWS_SCOPE, MAX_POPULATION } from "./collectors-receipts.mjs";

const regionPattern = /^[a-z]{2}(?:-[a-z]+)+-\d+$/;
// Supported regional endpoints from the installed SDK partition catalog.
const supportedRegions = new Set([
  "us-east-1", "us-east-2", "us-west-1", "us-west-2", "af-south-1",
  "ap-east-1", "ap-east-2", "ap-south-1", "ap-south-2", "ap-northeast-1",
  "ap-northeast-2", "ap-northeast-3", "ap-southeast-1", "ap-southeast-2", "ap-southeast-3",
  "ap-southeast-4", "ap-southeast-5", "ap-southeast-6", "ap-southeast-7", "ca-central-1",
  "ca-west-1", "cn-north-1", "cn-northwest-1", "eu-central-1", "eu-central-2",
  "eu-west-1", "eu-west-2", "eu-west-3", "eu-north-1", "eu-south-1",
  "eu-south-2", "il-central-1", "me-central-1", "me-west-1", "me-south-1",
  "mx-central-1", "sa-east-1", "sa-west-1", "us-gov-east-1", "us-gov-west-1",
]);
const partitionOf = r => r.startsWith("cn-") ? "aws-cn" : r.startsWith("us-gov-") ? "aws-us-gov" : "aws";
export function awsReader(region, credentials) {
  const clients = new Map();
  const read = async (operation, input = {}) => {
    if (!regionPattern.test(region) || !/^(Get|Describe|List)/.test(operation)) throw Error("Configuration");
    const sdk = [iam, ec2, trail, duty, rds, s3, sts].find(m => m[operation + "Command"]);
    const Client = [iam.IAMClient, ec2.EC2Client, trail.CloudTrailClient, duty.GuardDutyClient,
      rds.RDSClient, s3.S3ControlClient, sts.STSClient].find(c => sdk[c.name] === c);
    if (!clients.has(Client)) clients.set(Client, new Client({ region, maxAttempts: 2, ignoreConfiguredEndpointUrls:true,
      ...(credentials ? {credentials} : {}) }));
    return clients.get(Client).send(new sdk[operation + "Command"](input), { abortSignal: AbortSignal.timeout(6000) });
  };
  read.region = region;
  return read;
}

// Multi-account scope. Every entry is "<account id>=<role ARN in that account>".
// Validation happens before any network call; an invalid declaration never falls
// back to the deployment account.
const roleArnPattern = /^arn:(aws|aws-us-gov|aws-cn):iam::(\d{12}):role\/((?:[\w+=,.@-]{1,64}\/){0,8})([\w+=,.@-]{1,64})$/;
export function awsScope(env) {
  const declared = String(env.AWS_CHECK_ACCOUNTS ?? "").trim();
  if (!declared) return env.AWS_CHECK_ACCOUNTS || env.AWS_CHECK_REGIONS || env.AWS_CHECK_EXTERNAL_ID ? {invalid:true} : null;
  const entries = declared.split(",").map(s => s.trim());
  const accounts = [], seen = new Set(), partitions = new Set();
  for (const entry of entries) {
    const match = /^(\d{12})=(.{1,700})$/.exec(entry);
    const arn = match && roleArnPattern.exec(match[2]);
    if (!arn || arn[2] !== match[1] || seen.has(match[1]) || match[2].length > 2048) return {invalid:true};
    seen.add(match[1]);
    partitions.add(arn[1]);
    accounts.push({account:match[1], roleArn:match[2], partition:arn[1], roleName:arn[4]});
  }
  const regions = [...new Set(String(env.AWS_CHECK_REGIONS || env.AWS_REGION || "").split(",").map(s => s.trim()))];
  const externalId = env.AWS_CHECK_EXTERNAL_ID;
  if (!accounts.length || accounts.length > 50 || partitions.size !== 1 || !regions.length || regions.length > 10 ||
      ![...regions,env.AWS_REGION].every(r => supportedRegions.has(r) && partitions.has(partitionOf(r))) ||
      typeof externalId !== "string" || !/^[\w+=,.@:/-]{2,1224}$/.test(externalId)) return {invalid:true};
  return {accounts, regions, stsRegion:env.AWS_REGION, externalId};
}

export const sessionName = "cisokit-evidence";
// Assume the declared role, then prove the session belongs to the declared account and
// role before any check reads with it. Credentials live only in this closure.
export async function assumeAccount(scope, entry, {send = defaultSend} = {}) {
  const {Credentials:c} = await send({region:scope.stsRegion}, "AssumeRole", {
    RoleArn:entry.roleArn, RoleSessionName:sessionName, ExternalId:scope.externalId, DurationSeconds:900,
  });
  const expiration = c?.Expiration instanceof Date ? c.Expiration : new Date(c?.Expiration);
  if (!c || ![c.AccessKeyId, c.SecretAccessKey, c.SessionToken].every(v => typeof v === "string" && v) ||
      !(expiration.getTime() > Date.now())) throw Error("Invalid session");
  const credentials = {accessKeyId:c.AccessKeyId, secretAccessKey:c.SecretAccessKey, sessionToken:c.SessionToken, expiration};
  const identity = await send({region:scope.stsRegion, credentials}, "GetCallerIdentity", {});
  if (identity?.Account !== entry.account || identity?.Arn !==
      "arn:" + entry.partition + ":sts::" + entry.account + ":assumed-role/" + entry.roleName + "/" + sessionName)
    throw Object.assign(Error("Identity mismatch"), {name:"IdentityMismatch"});
  return credentials;
}
async function defaultSend({region, credentials}, operation, input) {
  const client = new sts.STSClient({region, maxAttempts:2, ignoreConfiguredEndpointUrls:true, ...(credentials ? {credentials} : {})});
  try { return await client.send(new sts[operation + "Command"](input), {abortSignal:AbortSignal.timeout(6000)}); }
  finally { client.destroy(); }
}

// The collector context for a declared scope. Sessions are memoized per collection run
// by runChecks and discarded afterwards.
export function awsAccounts(env, {assume = assumeAccount, reader = awsReader} = {}) {
  const scope = awsScope(env);
  if (!scope) return null;
  if (scope.invalid) return {invalid:true, accounts:[], regions:[]};
  return {
    accounts:scope.accounts.map(({account}) => ({account})),
    regions:scope.regions,
    async session(account) {
      const entry = scope.accounts.find(a => a.account === account);
      if (!entry) throw Error("Undeclared account");
      const credentials = await assume(scope, entry);
      return region => reader(region, credentials);
    },
  };
}

async function* pages(read, op, field, token, input = {}) {
  const seen = new Set();
  let next;
  do {
    const response = await read(op, next ? { ...input, [token]: next } : input);
    next = response[token];
    if (!Array.isArray(response[field]) || (response.IsTruncated && !next) ||
        (next != null && (typeof next !== "string" || !next || seen.has(next) || seen.size >= 29))) throw Error("Incomplete page");
    if (next) seen.add(next);
    yield* response[field];
  } while (next);
}

const populations = {
  "credential-report":"Root key slots and non-root report rows",
  "console-mfa":"Users with console profiles",
  "access-key-age":"Active user access keys",
  "s3-account-block":"Account public access settings",
  "admin-ports":"Regional security groups",
  "rds-encrypted":"Regional database instances",
};
const regional = new Set(["ebs-default-encryption","guardduty","admin-ports","rds-encrypted"]);
const denial = e => /^(AccessDenied(Exception)?|UnauthorizedOperation|ForbiddenException)$/.test(e?.name);
const name = value => {
  if (typeof value !== "string" || !value || value.length > 256 || /[\x00-\x1f]/.test(value)) throw Error("Invalid identifier");
  return value;
};

// Runs one evaluation against one reader. Item ids are relative to the reader's scope.
async function evaluateOne(id, evaluate, read, now, prefix) {
  const items = [];
  const item = (key, ok) => items.push({id:prefix + key, result:ok ? "Pass" : "Fail"});
  const count = await evaluate(read, now, item);
  if (!Number.isSafeInteger(count) || count < 0) throw Error("Invalid response");
  if (!populations[id]) {
    if (items.length || count > 1) throw Error("Invalid response");
    items.push({id:prefix + id, result:count ? "Fail" : "Pass"});
  } else if (items.filter(i => i.result === "Fail").length !== count) throw Error("Invalid response");
  return items;
}

function check(id, label, requirement, evaluate) {
  return {
    id: "aws-" + id, collector: "aws", label, requirement,
    scope:populations[id] ?? "Current account or regional policy",
    async run({ aws, now }) {
      if (!aws) return { result: "Not run", detail: "Runs on AWS deployments" };
      if (typeof aws === "function") {
        try {
          const region = regional.has(id) ? (aws.region || "region") + "/" : "";
          const items = await evaluateOne(id, evaluate, aws, now, region);
          if (!items.length) return {result:"Not run",detail:"No records reported"};
          const failures = items.filter(i => i.result === "Fail").length;
          return withPopulation({ total:items.length, failures, result: failures ? "Failed" : "Passed", detail: failures + " exceptions" }, items);
        } catch (e) {
          if (denial(e)) return { result: "Error", detail: "Permission missing for this check" };
          throw e;
        }
      }
      if (aws.invalid || !aws.accounts?.length) throw Error("Configuration");
      // Every declared account is evaluated. One unavailable account makes the
      // aggregate an Error so it can never be hidden behind the others passing.
      const items = [], unavailable = [], failed = [];
      let denied = false;
      for (const {account} of aws.accounts) {
        try {
          const session = await aws.session(account);
          const regions = regional.has(id) ? aws.regions : aws.regions.slice(0,1);
          for (const region of regions) {
            const prefix = account + "/" + (regional.has(id) ? region + "/" : "");
            const batch = await evaluateOne(id, evaluate, session(region), now, prefix);
            if (batch.some(i=>i.result === "Fail") && !failed.includes(account)) failed.push(account);
            if (items.length + batch.length > MAX_POPULATION) throw Error("Population limit");
            items.push(...batch);
          }
        } catch (e) {
          denied ||= denial(e);
          unavailable.push(account);
        }
      }
      const accounts = {declared:aws.accounts.length, unavailable, ...(unavailable.length && failed.length ? {failed} : {})};
      if (unavailable.length)
        return {result:"Error", accounts, detail:denied ? "Permission missing for this check" : "Check could not complete"};
      if (!items.length) return {result:"Not run",accounts,detail:"No records reported"};
      const failures = items.filter(i => i.result === "Fail").length;
      const coverage = {accounts:aws.accounts.map(a=>a.account).sort(), regions:regional.has(id) ? [...aws.regions].sort() : []};
      return withPopulation({[AWS_SCOPE]:coverage,total:items.length, failures, accounts, result:failures ? "Failed" : "Passed",
        detail:failures + " exceptions across " + aws.accounts.length + (aws.accounts.length === 1 ? " account" : " accounts")}, items);
    },
  };
}

const exposed = p => (p.IpProtocol === "-1" || (["tcp","6","udp","17"].includes(p.IpProtocol)
  && [22,3389].some(port => p.FromPort <= port && port <= p.ToPort)))
  && (p.IpRanges?.some(r => r.CidrIp === "0.0.0.0/0") || p.Ipv6Ranges?.some(r => r.CidrIpv6 === "::/0"));

export const awsChecks = [
  check("credential-report", "Recent credential report has no active root keys or console users without MFA", "Privileged access", async (read, now, item) => {
    // Read only. The operator schedules report generation.
    const { Content, GeneratedTime } = await read("GetCredentialReport");
    const age = now - Number(GeneratedTime);
    if (!Number.isFinite(age) || age < 0 || age > 86400000 || !Content) throw Error("Unavailable report");
    const [header,...lines] = new TextDecoder().decode(Content).trim().split(/\r?\n/);
    const fields = header.split(",");
    let roots = 0, violations = 0;
    for (const line of lines) {
      const row = line.split(",");
      if (row.length !== fields.length) throw Error("Invalid row");
      const value = name => row[fields.indexOf(name)];
      const flag = name => {
        if (!["true","false"].includes(value(name))) throw Error("Invalid flag");
        return value(name) === "true";
      };
      if (value("user") === "<root_account>") {
        roots++;
        for (const slot of ["access_key_1_active","access_key_2_active"]) {
          const active = flag(slot);
          violations += Number(active);
          item("root/" + slot.slice(0,12), !active);
        }
      } else {
        const missing = flag("password_enabled") && !flag("mfa_active");
        violations += Number(missing);
        item("user/" + name(value("user")), !missing);
      }
    }
    if (roots !== 1) throw Error("Incomplete report");
    return violations;
  }),
  check("cloudtrail", "A multi-region trail is recording events", "Logging and monitoring", async read => {
    for (const t of (await read("DescribeTrails")).trailList)
      if (t.IsMultiRegionTrail === true && (await read("GetTrailStatus", { Name: name(t.TrailARN) })).IsLogging === true) return 0;
    return 1;
  }),
  check("root-mfa", "Root sign-in requires a second factor", "Privileged access",
    async read => Number((await read("GetAccountSummary")).SummaryMap.AccountMFAEnabled !== 1)),
  check("root-access-keys", "Root has no access keys", "Privileged access", async read => {
    const count = (await read("GetAccountSummary")).SummaryMap.AccountAccessKeysPresent;
    if (count !== 0 && count !== 1) throw Error("Missing root key status");
    return count;
  }),
  check("password-policy", "Account passwords require at least 14 characters", "Privileged access", async read => {
    try { return Number(!((await read("GetAccountPasswordPolicy")).PasswordPolicy.MinimumPasswordLength >= 14)); }
    catch (e) { if (e.name === "NoSuchEntityException") return 1; throw e; }
  }),
  check("console-mfa", "IAM console users have an MFA device", "Privileged access", async (read,now,item) => {
    let missing = 0;
    for await (const user of pages(read, "ListUsers", "Users", "Marker")) {
      const input = { UserName: name(user.UserName) };
      try {
        if (!(await read("GetLoginProfile", input)).LoginProfile) throw Error("Incomplete profile");
      } catch (error) {
        if (error.name === "NoSuchEntityException") continue;
        throw error;
      }
      let enrolled = false;
      for await (const device of pages(read, "ListMFADevices", "MFADevices", "Marker", input)) {
        if (device.SerialNumber) enrolled = true;
      }
      item("user/" + name(user.UserName), enrolled);
      if (!enrolled) missing++;
    }
    return missing;
  }),
  check("access-key-age", "Active user access keys are at most 90 days old", "Key management", async (read, now, item) => {
    let count = 0;
    for await (const user of pages(read, "ListUsers", "Users", "Marker"))
      for await (const k of pages(read, "ListAccessKeys", "AccessKeyMetadata", "Marker", { UserName: name(user.UserName) }))
        if (k.Status === "Active") {
          if (!Number.isFinite(Number(k.CreateDate)) || Number(k.CreateDate) > now) throw Error("Invalid key date");
          const current = k.CreateDate >= now - 90 * 86400000;
          item("key/" + name(user.UserName) + "/" + name(k.AccessKeyId), current);
          if (!current) count++;
        } else if (k.Status !== "Inactive" && k.Status !== "Expired") throw Error("Incomplete key");
    return count;
  }),
  check("s3-account-block", "Account storage blocks public access", "Data protection", async (read,now,item) => {
    const AccountId = (await read("GetCallerIdentity")).Account;
    if (!/^\d{12}$/.test(AccountId)) throw Error("Invalid account");
    const settings = ["BlockPublicAcls","IgnorePublicAcls","BlockPublicPolicy","RestrictPublicBuckets"];
    let b;
    try { b = (await read("GetPublicAccessBlock", { AccountId })).PublicAccessBlockConfiguration; }
    catch (e) { if (e.name !== "NoSuchPublicAccessBlockConfiguration") throw e; b = {}; }
    if (settings.some(k => b[k] !== undefined && typeof b[k] !== "boolean")) throw Error("Invalid setting");
    for (const k of settings) item("public-access-block/" + k, !!b[k]);
    return settings.filter(k => !b[k]).length;
  }),
  check("ebs-default-encryption", "New block volumes use encryption by default", "Data protection",
    async read => {
      const enabled = (await read("GetEbsEncryptionByDefault")).EbsEncryptionByDefault;
      if (typeof enabled !== "boolean") throw Error("Incomplete encryption status");
      return Number(!enabled);
    }),
  check("guardduty", "Threat detection is enabled in this region", "Logging and monitoring", async read => {
    let enabled = false;
    for await (const DetectorId of pages(read,"ListDetectors","DetectorIds","NextToken"))
      if ((await read("GetDetector", { DetectorId })).Status === "ENABLED") enabled = true;
    return Number(!enabled);
  }),
  check("admin-ports", "Security groups restrict remote administration ports", "Secure configuration", async (read,now,item) => {
    let count = 0;
    for await (const group of pages(read,"DescribeSecurityGroups","SecurityGroups","NextToken")) {
      const open = group.IpPermissions.some(exposed);
      item("security-group/" + name(group.GroupId), !open);
      if (open) count++;
    }
    return count;
  }),
  check("rds-encrypted", "Database instances use encrypted storage", "Data protection", async (read,now,item) => {
    let count = 0;
    for await (const db of pages(read,"DescribeDBInstances","DBInstances","Marker")) {
      if (typeof db.StorageEncrypted !== "boolean") throw Error("Incomplete instance");
      item("db-instance/" + name(db.DBInstanceIdentifier), !!db.StorageEncrypted);
      if (!db.StorageEncrypted) count++;
    }
    return count;
  }),
];
export const awsControls = awsChecks.map(c => ({
  key: c.id, title: c.label, requirements: [c.requirement], cadenceDays: 1, check: c.id, procedure: c.label,
}));
