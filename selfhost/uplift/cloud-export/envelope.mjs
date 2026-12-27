// CSKM1: authenticated magic, 16-byte salt, 12-byte nonce, ciphertext, 16-byte tag.
// Fixed parameters keep untrusted files from specifying their own work factor.
const magic = new TextEncoder().encode("CSKM1");
export const maxArchiveBytes = 32 * 1024 * 1024 + 49;

export function validPhrase(value) {
  return typeof value === "string" && value.trim().length >= 24 && value.length <= 512;
}

async function keyFor(phrase, salt, usage) {
  if (!validPhrase(phrase)) throw Error("Invalid migration passphrase");
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(phrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {name:"PBKDF2", salt, iterations:600000, hash:"SHA-256"}, material,
    {name:"AES-GCM", length:256}, false, [usage],
  );
}

export async function protectZip(zip, phrase) {
  if (zip.length + 49 > maxArchiveBytes) throw Error("Migration bundle size limit");
  const header = crypto.getRandomValues(new Uint8Array(33));
  header.set(magic);
  const key = await keyFor(phrase, header.slice(5,21), "encrypt");
  const box = await crypto.subtle.encrypt({name:"AES-GCM", iv:header.slice(21), additionalData:header}, key, zip);
  const result = new Uint8Array(header.length + box.byteLength);
  result.set(header);
  result.set(new Uint8Array(box), header.length);
  return result;
}

export async function unlockZip(bytes, phrase) {
  if (bytes.length > maxArchiveBytes || bytes.length < 71 || !magic.every((b,i) => bytes[i] === b))
    throw Error("Invalid migration archive");
  const key = await keyFor(phrase, bytes.subarray(5,21), "decrypt");
  const zip = await crypto.subtle.decrypt({
    name:"AES-GCM", iv:bytes.subarray(21,33), additionalData:bytes.subarray(0,33),
  }, key, bytes.subarray(33));
  if (new DataView(zip).getUint32(0,true) !== 0x04034b50) throw Error("Invalid ZIP");
  return zip;
}
