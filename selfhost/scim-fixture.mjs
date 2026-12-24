import { vi } from "vitest";
import { randomUUID } from "node:crypto";
import { scim, digest } from "./auth.mjs";
function memoryDb() {
  const store = new Map();
  const bucket = (k) => store.get(k) ?? store.set(k, new Map()).get(k);
  return {
    bucket,
    reserveScim: async () => 1,
    purgeSessions: vi.fn(),
    list: async (kind, lookup = null) =>
      [...bucket(kind).values()].filter(
        (r) =>
          !lookup ||
          [r.userName, r.displayName].some((v) => typeof v === "string" && v.toLowerCase() === lookup.toLowerCase()),
      ),
    put: async (kind, data, id = randomUUID()) => {
      bucket(kind).set(id, { ...data, id });
      return id;
    },
  };
}
export function client(provider) {
  const token = randomUUID();
  const db = memoryDb();
  const handler = scim({ SSO_PROVIDER: provider, SCIM_SOURCE_CIDRS: "192.0.2.0/24", SCIM_TOKEN_HASH: digest(token).toString("hex") }, db);
  const call = async (method, path, body, query = {}, ip = "192.0.2.1") => {
    const [kind, id] = path.split("/");
    const res = { sendStatus: vi.fn(), type: vi.fn(), json: vi.fn(), code: 200 };
    res.type = vi.fn(() => res);
    res.status = vi.fn((code) => {
      res.code = code;
      return res;
    });
    res.sendStatus = vi.fn((code) => {
      res.code = code;
    });
    await handler({ ip, method, params: { kind, id }, query, body, get: () => "Bearer " + token }, res);
    return { status: res.code, body: res.json.mock.calls[0]?.[0] };
  };
  return { db, call };
}
