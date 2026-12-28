// Fixed SDK operations. The task role supplies credentials. No account identifiers leave this module.
import * as iam from "@aws-sdk/client-iam";
import * as ec2 from "@aws-sdk/client-ec2";
import * as trail from "@aws-sdk/client-cloudtrail";
import * as duty from "@aws-sdk/client-guardduty";
import * as rds from "@aws-sdk/client-rds";
import * as s3 from "@aws-sdk/client-s3-control";
import * as sts from "@aws-sdk/client-sts";

export function awsReader(region) {
  const clients = new Map();
  return async (operation, input = {}) => {
    if (!/^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(region) || !/^(Get|Describe|List)/.test(operation)) throw Error("Configuration");
    const sdk = [iam, ec2, trail, duty, rds, s3, sts].find(m => m[operation + "Command"]);
    const Client = [iam.IAMClient, ec2.EC2Client, trail.CloudTrailClient, duty.GuardDutyClient,
      rds.RDSClient, s3.S3ControlClient, sts.STSClient].find(c => sdk[c.name] === c);
    if (!clients.has(Client)) clients.set(Client, new Client({ region, maxAttempts: 2, ignoreConfiguredEndpointUrls:true }));
    return clients.get(Client).send(new sdk[operation + "Command"](input), { abortSignal: AbortSignal.timeout(6000) });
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

function check(id, label, requirement, evaluate) {
  return {
    id: "aws-" + id, collector: "aws", label, requirement,
    scope:populations[id] ?? "Current account or regional policy",
    async run({ aws, now }) {
      if (!aws) return { result: "Not run", detail: "Runs on AWS deployments" };
      try {
        let total = populations[id] ? 0 : 1;
        const count = await evaluate(aws, now, () => total++);
        if (!Number.isSafeInteger(count) || count<0) throw Error("Invalid response");
        return { total, failures:count, result: count ? "Failed" : "Passed", detail: count + " exceptions" };
      } catch (e) {
        if (/^(AccessDenied(Exception)?|UnauthorizedOperation|ForbiddenException)$/.test(e.name))
          return { result: "Error", detail: "Permission missing for this check" };
        throw e;
      }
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
      item();
      const row = line.split(",");
      if (row.length !== fields.length) throw Error("Invalid row");
      const value = name => row[fields.indexOf(name)];
      const flag = name => {
        if (!["true","false"].includes(value(name))) throw Error("Invalid flag");
        return value(name) === "true";
      };
      if (value("user") === "<root_account>") {
        roots++; item();
        violations += Number(flag("access_key_1_active")) + Number(flag("access_key_2_active"));
      } else if (flag("password_enabled") && !flag("mfa_active")) violations++;
    }
    if (roots !== 1) throw Error("Incomplete report");
    return violations;
  }),
  check("cloudtrail", "A multi-region trail is recording events", "Logging and monitoring", async read => {
    for (const t of (await read("DescribeTrails")).trailList)
      if (t.IsMultiRegionTrail && (await read("GetTrailStatus", { Name: t.TrailARN })).IsLogging) return 0;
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
      const input = { UserName: user.UserName };
      try {
        if (!(await read("GetLoginProfile", input)).LoginProfile) throw Error("Incomplete profile");
      } catch (error) {
        if (error.name === "NoSuchEntityException") continue;
        throw error;
      }
      item();
      let enrolled = false;
      for await (const device of pages(read, "ListMFADevices", "MFADevices", "Marker", input)) {
        if (device.SerialNumber) enrolled = true;
      }
      if (!enrolled) missing++;
    }
    return missing;
  }),
  check("access-key-age", "Active user access keys are at most 90 days old", "Key management", async (read, now, item) => {
    let count = 0;
    for await (const user of pages(read, "ListUsers", "Users", "Marker"))
      for await (const k of pages(read, "ListAccessKeys", "AccessKeyMetadata", "Marker", { UserName: user.UserName }))
        if (k.Status === "Active") {
          item();
          if (!(k.CreateDate >= now - 90 * 86400000)) count++;
        } else if (k.Status !== "Inactive" && k.Status !== "Expired") throw Error("Incomplete key");
    return count;
  }),
  check("s3-account-block", "Account storage blocks public access", "Data protection", async (read,now,item) => {
    for (let i=0;i<4;i++) item();
    const AccountId = (await read("GetCallerIdentity")).Account;
    if (!/^\d{12}$/.test(AccountId)) throw Error("Invalid account");
    try {
      const b = (await read("GetPublicAccessBlock", { AccountId })).PublicAccessBlockConfiguration;
      return ["BlockPublicAcls","IgnorePublicAcls","BlockPublicPolicy","RestrictPublicBuckets"].filter(k => !b[k]).length;
    } catch (e) { if (e.name === "NoSuchPublicAccessBlockConfiguration") return 4; throw e; }
  }),
  check("ebs-default-encryption", "New block volumes use encryption by default", "Data protection",
    async read => Number(!(await read("GetEbsEncryptionByDefault")).EbsEncryptionByDefault)),
  check("guardduty", "Threat detection is enabled in this region", "Logging and monitoring", async read => {
    let enabled = false;
    for await (const DetectorId of pages(read,"ListDetectors","DetectorIds","NextToken"))
      if ((await read("GetDetector", { DetectorId })).Status === "ENABLED") enabled = true;
    return Number(!enabled);
  }),
  check("admin-ports", "Security groups restrict remote administration ports", "Secure configuration", async (read,now,item) => {
    let count = 0;
    for await (const group of pages(read,"DescribeSecurityGroups","SecurityGroups","NextToken")) {
      item();
      if (group.IpPermissions.some(exposed)) count++;
    }
    return count;
  }),
  check("rds-encrypted", "Database instances use encrypted storage", "Data protection", async (read,now,item) => {
    let count = 0;
    for await (const db of pages(read,"DescribeDBInstances","DBInstances","Marker")) {
      item();
      if (!db.StorageEncrypted) count++;
    }
    return count;
  }),
];
export const awsControls = awsChecks.map(c => ({
  key: c.id, title: c.label, requirements: [c.requirement], cadenceDays: 1, check: c.id, procedure: c.label,
}));
