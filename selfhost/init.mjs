import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
function ensure(name, data = randomBytes(32).toString("hex")) {
  const file = "/run/" + name;
  if (!existsSync(file)) writeFileSync(file, data, { flag: "wx" });
  return readFileSync(file, "utf8");
}
ensure("local/tenant", randomUUID());
ensure("local/key");
ensure("database/root");
ensure("database/db", ensure("local/db"));
const secretKey = ensure("local/storage");
ensure(
  "store/config.json",
  JSON.stringify({
    identities: [
      {
        name: "app",
        credentials: [{ accessKey: "cisokit", secretKey }],
        actions: ["Admin", "Read", "Write", "List"],
      },
    ],
  }),
);
