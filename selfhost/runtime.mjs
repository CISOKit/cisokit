import { idpReader } from "./idp-checks.mjs";
import { githubReader } from "./github-checks.mjs";
import { awsReader } from "./aws-checks.mjs";
import { inspect, canary } from "./storage.mjs";
import { rotationEnabled } from "./crypto.mjs";

// Builds the read-only context the collectors use. Shared by the API (on demand) and the worker (schedule).
export function collectorContext(ring, env = process.env) {
  return {
    github: githubReader(env),
    idp: idpReader(env),
    aws: env.AWS_REGION && env.KMS_KEY_ID ? awsReader(env.AWS_REGION) : null,
    inspect,
    canary: () => canary(ring),
    keyVersion: ring.version,
    keyCreated: ring.created,
    kmsRotation: env.KMS_KEY_ID ? () => rotationEnabled(env.KMS_KEY_ID) : null,
  };
}
