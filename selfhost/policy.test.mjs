import { it, expect } from "vitest";
import { can } from "./policy.mjs";
import { sections, derived } from "./model.mjs";
const restricted = ["audits","auditor","trust","trust-requests","integrations"];
for (const [role, staff, edit, admin, external] of [
  ["admin",true,true,true,false], ["editor",true,true,false,false],
  ["viewer",true,false,false,false], ["auditor",false,false,false,true],
  ["guest",false,false,false,true], [null,false,false,false,false],
  ["unknown",false,false,false,false],
]) it("enforces all data and endpoint permissions for " + role, () => {
  expect(can(role,"admin")).toBe(admin);
  expect(can(role,"staff")).toBe(staff);
  for (const kind of [...Object.keys(sections),...derived,"invites","audit-samples"]) {
    const read = ["events","invites"].includes(kind) ? admin : staff || (external && kind === "trust") || (role === "auditor" && kind === "auditor");
    expect(can(role,"read",kind),kind).toBe(read);
    expect(can(role,"write",kind),kind).toBe(Object.hasOwn(sections,kind) && (restricted.includes(kind)?admin:edit));
  }
  for (const kind of ["__proto__","Users","Groups","sessions","tenant_keys"]) {
    expect(can(role,"read",kind)).toBe(false);
    expect(can(role,"write",kind)).toBe(false);
  }
  expect(can(role,"unknown")).toBe(false);
});
