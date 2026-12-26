/**
 * Encode and verify local operator passphrases with salted scrypt.
 * Reject malformed s1 hashes before deriving a key from login input.
 * The caller handles attempt limits and session creation.
 */
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
const derive = (password, salt) =>
  promisify(scrypt)(password, salt, 32, { N: 65536, maxmem: 128 * 1024 * 1024 });
export async function encode(password) {
  if (typeof password !== "string" || password.length < 24 || password.length > 512)
    throw Error("Invalid length");
  const salt = randomBytes(16).toString("hex");
  return "s1:" + salt + ":" + (await derive(password, salt)).toString("hex");
}
export async function verify(password, hash) {
  if (
    typeof password !== "string" ||
    password.length < 24 ||
    password.length > 512 ||
    !/^s1:[a-f0-9]{32}:[a-f0-9]{64}$/.test(hash)
  )
    return false;
  const [, salt, expected] = hash.split(":");
  return timingSafeEqual(await derive(password, salt), Buffer.from(expected, "hex"));
}
