/**
 * Rotate records and rewrap tenant data keys during maintenance.
 * The caller supplies the tenant and holds the exclusive transaction for bulk updates.
 * Rotation rebuilds keyed indexes. Rewrapping keeps key bytes and versions intact
 * so existing records and evidence remain readable.
 */
import { recordTerms } from "./search.mjs";
import { seal, open, index } from "./crypto.mjs";

// Field that carries the blind index for each kind. Lookups match on HMAC digests, never plaintext.
const contactField = {
  people: "Email",
  access: "Account",
  trust: "Approved email",
  "trust-requests": "Email",
  audits: "Auditor email",
  auditor: "Auditor email",
  vendors: "Contact email",
  invites: "email",
  Users: "userName",
  Groups: "displayName",
};
export const indexedKinds = Object.keys(contactField);
export function contact(kind, row) {
  const value = row?.[contactField[kind]];
  return typeof value === "string" && value.trim() ? value : undefined;
}

// DEK rotation: opens every row with its own version and seals it under the next version.
// AAD stays [tenant, kind, id, version], so a row cannot be replayed under another version.
export function reencrypt({ tenant, rows, keys, nextVersion, nextKey }) {
  return rows.map((r) => {
    const key = keys.get(r.version);
    if (!key) throw Error("Key version unavailable");
    const plain = open(key, [tenant, r.kind, r.id, r.version], r.ciphertext);
    const data = JSON.parse(plain);
    const value = contact(r.kind, data);
    return {
      kind: r.kind,
      id: r.id,
      version: nextVersion,
      ciphertext: seal(nextKey, [tenant, r.kind, r.id, nextVersion], plain),
      terms: recordTerms(nextKey, r.kind, data),
      lookup: value ? index(nextKey, value) : null,
    };
  });
}

// Run only inside the caller's exclusive maintenance transaction. A failed
// authentication, stale version or missing update aborts the entire transaction.
export async function reencryptAllPending(c, {tenant, keys, nextVersion, nextKey}) {
  const {rows} = await c.query(
    "SELECT kind,id,version,ciphertext FROM records WHERE tenant=$1 AND version<>$2 FOR UPDATE",
    [tenant,nextVersion]);
  for (const row of rows) {
    const [r] = reencrypt({tenant,rows:[row],keys,nextVersion,nextKey});
    const result = await c.query(
      "UPDATE records SET version=$1,ciphertext=$2,lookup=$3,search_terms=$7 WHERE tenant=$4 AND kind=$5 AND id=$6 AND version=$8",
      [r.version,r.ciphertext,r.lookup,tenant,r.kind,r.id,r.terms,row.version]);
    if (result.rowCount!==1) throw Error("Incomplete record rotation");
  }
  return rows.length;
}

// KEK rotation: unwraps each DEK with the old wrapping key and wraps it with the new one.
// No record is decrypted, so this is safe to run on large tenants.
export async function rewrap(rows, from, to) {
  const out = [];
  for (const r of rows) out.push({ version: r.version, wrapped: await to(r.version).wrap(await from(r.version).unwrap(r.wrapped)) });
  return out;
}

// Crypto-shredding runs in one transaction. Records reference key rows, so they go first; the commit
// removes the wrapped DEKs and every remaining ciphertext or object becomes unreadable.
export const shredOrder = ["transient", "records", "tenant_keys"];
