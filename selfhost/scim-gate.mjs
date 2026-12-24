
import { BlockList, isIP } from "node:net";

export function sourceNetworks(cidrs) {
  if (!cidrs) return null;
  const allowed = new BlockList();
  for (const entry of cidrs.split(",")) {
    const [ip, bits, ...extra] = entry.trim().split("/");
    const family = isIP(ip);
    if (!family || extra.length || !/^[0-9]{1,3}$/.test(bits) || Number(bits) === 0 || Number(bits) > (family === 4 ? 32 : 128))
      throw Error("Invalid SCIM_SOURCE_CIDRS");
    allowed.addSubnet(ip, Number(bits), family === 4 ? "ipv4" : "ipv6");
  }
  return allowed;
}

export function scimGate(cidrs, db) {
  const allowed = sourceNetworks(cidrs);
  return async (ip, res, authenticate) => {
    const family = isIP(ip);
    if (!allowed || !family || !allowed.check(ip, family === 4 ? "ipv4" : "ipv6")) {
      res.sendStatus(403);
      return false;
    }
    // Normalize alternate IPv6 spellings before deriving the blind index.
    const source = family === 6 ? new URL("http://[" + ip + "]").hostname : ip;
    const count = await db.reserveScim(source);
    if (count <= 60) {
      if (!authenticate || authenticate()) return true;
      res.sendStatus(401);
      return false;
    }
    if (count === 61) await db.put("events", {title:"SCIM rate limit", action:"rate-limit", actor:"SCIM"});
    res.sendStatus(429);
    return false;
  };
}
