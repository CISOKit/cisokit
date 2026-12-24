import {
  GetBucketEncryptionCommand,
  GetBucketVersioningCommand,
  GetPublicAccessBlockCommand,
} from "@aws-sdk/client-s3";

export async function inspectBucket(client, Bucket, expectedKey) {
  const [encryption, versioning, access] = await Promise.all([
    client.send(new GetBucketEncryptionCommand({ Bucket })),
    client.send(new GetBucketVersioningCommand({ Bucket })),
    client.send(new GetPublicAccessBlockCommand({ Bucket })),
  ]);
  const rule =
    encryption.ServerSideEncryptionConfiguration?.Rules?.[0]?.ApplyServerSideEncryptionByDefault;
  return {
    encrypted:
      !!expectedKey && rule?.SSEAlgorithm === "aws:kms" && rule.KMSMasterKeyID === expectedKey,
    versioned: versioning.Status === "Enabled",
    privateAccess: [
      "BlockPublicAcls",
      "IgnorePublicAcls",
      "BlockPublicPolicy",
      "RestrictPublicBuckets",
    ].every((k) => access.PublicAccessBlockConfiguration?.[k] === true),
  };
}
