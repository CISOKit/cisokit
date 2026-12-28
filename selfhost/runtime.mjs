import { providerReaders } from "./collectors-connections.mjs";
import { inspect, canary } from "./storage.mjs";
import { rotationEnabled } from "./crypto.mjs";

// Builds the read-only context the collectors use. Shared by the API (on demand) and the worker (schedule).
export function collectorContext(ring, env = process.env) {
  return {
    ...providerReaders(env),
    actor: "System",
    inspect,
    canary: () => canary(ring),
    keyVersion: ring.version,
    keyCreated: ring.created,
    kmsRotation: env.KMS_KEY_ID ? () => rotationEnabled(env.KMS_KEY_ID) : null,
  };
}
