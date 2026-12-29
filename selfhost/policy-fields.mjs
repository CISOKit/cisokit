import { open, seal } from "./crypto.mjs";
import { assertKeyUsable } from "./keyring.mjs";

// Audit rows cannot be re-encrypted in place. Retain the writing key version,
// as for sealed objects. Fields copied into lifecycle events retain their AAD.
export function policyFields(tenant, ring) {
  // Checked at each key use so a lock that lands while a write waits cannot seal under a zeroed key.
  function encode(id, field, value) {
    assertKeyUsable();
    const {key,version} = ring;
    return version + ":" + seal(key,[tenant,"policy",id,field,version],value);
  }
  function decode(id,field,value) {
    if (value == null) return value;
    assertKeyUsable();
    const [v,box] = value.split(":");
    const version = Number(v);
    return open(ring.keys.get(version),[tenant,"policy",id,field,version],box).toString();
  }
  function exception(row) {
    for (const name of ["owner","compensating_controls","rationale","revocation_reason"])
      row[name] = decode(row.id,name,row[name]);
    for (const name of ["approver","revoked_by"]) row[name] = decode(row.id,"actor",row[name]);
    return row;
  }
  function event(row) {
    const id = row.exception_id;
    const check = row.event_type.startsWith("check_");
    if (row.event_type !== "exception_auto_expired") {
      row.actor_label = decode(check ? null : id,"actor",row.actor_label);
      if (id) row.reason = decode(id,row.event_type === "exception_revoked" ? "revocation_reason" : "rationale",row.reason);
    }
    if (!check) for (const name of ["owner","compensating_controls"])
      row.metadata[name] = decode(id,name,row.metadata[name]);
    return row;
  }
  return {encode,exception,event};
}
