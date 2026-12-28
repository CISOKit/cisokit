import { runChecks } from "./collectors.mjs";
import { idpReader } from "./idp-checks.mjs";

// Only canned responses. No cloud client, credentials or workspace records.
export const awsFixture = (now, ok) => async (op, input) => ({
  GetCredentialReport:{GeneratedTime:new Date(now),Content:Buffer.from(
    "user,password_enabled,mfa_active,access_key_1_active,access_key_2_active\n<root_account>,true,true,"+!ok+",false\nsynthetic,true,"+ok+",false,false")},
  DescribeTrails: {trailList:[{IsMultiRegionTrail:true,TrailARN:"arn:example"}]},
  GetTrailStatus: {IsLogging:ok},
  GetAccountSummary: {SummaryMap:{AccountMFAEnabled:Number(ok),AccountAccessKeysPresent:Number(!ok)}},
  GetAccountPasswordPolicy: {PasswordPolicy:{MinimumPasswordLength:ok?14:13}},
  ListUsers: {Users:[{UserName:"synthetic"}]},
  GetLoginProfile: {LoginProfile:{UserName:"synthetic"}},
  ListMFADevices: {MFADevices:ok?[{SerialNumber:"synthetic"}]:[]},
  ListAccessKeys: {AccessKeyMetadata:[{AccessKeyId:"synthetic-key-1",Status:"Active",CreateDate:new Date(now-(ok?90:91)*86400000)}]},
  GetCallerIdentity: {Account:"111111111111"},
  GetPublicAccessBlock: {PublicAccessBlockConfiguration:{
    BlockPublicAcls:true,IgnorePublicAcls:true,BlockPublicPolicy:true,RestrictPublicBuckets:ok}},
  GetEbsEncryptionByDefault: {EbsEncryptionByDefault:ok},
  ListDetectors: {DetectorIds:["synthetic"]},
  GetDetector: {Status:ok?"ENABLED":"DISABLED"},
  DescribeSecurityGroups: input?.NextToken ? {SecurityGroups:[{GroupId:"sg-0synthetic",IpPermissions:[
    {IpProtocol:"tcp",FromPort:20,ToPort:23,Ipv6Ranges:[{CidrIpv6:ok?"::1/128":"::/0"}]}
  ]}]} : {SecurityGroups:[],NextToken:"page2"},
  DescribeDBInstances: {DBInstances:[{DBInstanceIdentifier:"synthetic-db",StorageEncrypted:ok}]},
})[op];

export async function replayChecks(now, rows) {
  const identity = "operator" + "@" + "example.test";
  const directory = { Users:[{active:true,userName:identity}], people:[{Status:"Left",Email:identity}],
    assets:[{Owner:"Operations", Location:"Office"}], events:[{action:"export",updated:new Date(now).toISOString()}] };
  const idp = idpReader({SSO_PROVIDER:"okta", OKTA_ISSUER:"https://directory.example.test",
    SSO_DOMAIN:"example.test", OKTA_CHECKS_TOKEN:"sample"}, async url => {
    const path = new URL(url).pathname;
    if (path === "/api/v1/users") return Response.json([{id:"sample",status:"ACTIVE",profile:{email:identity},lastLogin:new Date(now).toISOString()}]);
    if (path.endsWith("/roles")) return Response.json([{status:"ACTIVE"}]);
    if (path.endsWith("/factors")) return Response.json([]);
    throw Error("Missing directory fixture");
  });
  return runChecks({now, idp, aws:awsFixture(now,true), github:async key=>[true,key!=="review"],
    list:async kind=>directory[kind] ?? rows[kind] ?? [], inspect:async()=>({privateAccess:true,versioned:true}),
    keyCreated:new Date(now-86400000).toISOString(),keyVersion:1});
}
