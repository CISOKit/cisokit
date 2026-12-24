import {
  GetBucketEncryptionCommand,
  GetBucketPolicyCommand,
  GetBucketVersioningCommand,
  GetPublicAccessBlockCommand,
} from "@aws-sdk/client-s3";

export async function inspectBucket(client, Bucket, expectedKey) {
  const [encryption, versioning, access, policy] = await Promise.all([
    client.send(new GetBucketEncryptionCommand({ Bucket })),
    client.send(new GetBucketVersioningCommand({ Bucket })),
    client.send(new GetPublicAccessBlockCommand({ Bucket })),
    client.send(new GetBucketPolicyCommand({ Bucket })).catch(() => null),
  ]);
  const rule =
    encryption.ServerSideEncryptionConfiguration?.Rules?.[0]?.ApplyServerSideEncryptionByDefault;
  return {
    encrypted:
      !!expectedKey && rule?.SSEAlgorithm === "aws:kms" && rule.KMSMasterKeyID === expectedKey,
    sseEnforced: policyEnforcesSse(policy?.Policy, Bucket, expectedKey),
    versioned: versioning.Status === "Enabled",
    privateAccess: [
      "BlockPublicAcls",
      "IgnorePublicAcls",
      "BlockPublicPolicy",
      "RestrictPublicBuckets",
    ].every((k) => access.PublicAccessBlockConfiguration?.[k] === true),
  };
}

// Accept only unconditional bucket-wide denies with the expected exact values.
export function policyEnforcesSse(raw, bucket, key) {
  try {
    const statements = JSON.parse(raw).Statement;
    return [ ["s3:x-amz-server-side-encryption", "aws:kms"],
      ["s3:x-amz-server-side-encryption-aws-kms-key-id", key] ].every(([field, value]) =>
      value && statements.some(s => s.Effect === "Deny" && s.Principal === "*" &&
        s.Action === "s3:PutObject" && s.Resource === `arn:aws:s3:::${bucket}/*` &&
        Object.keys(s.Condition || {}).length === 1 &&
        Object.keys(s.Condition.StringNotEquals || {}).length === 1 &&
        s.Condition.StringNotEquals[field] === value));
  } catch { return false; }
}

