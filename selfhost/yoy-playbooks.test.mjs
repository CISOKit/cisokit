import { describe, it, expect } from "vitest";
import { validPriorAudit, yearOverYear } from "./audit-period.mjs";

describe("audit comparison", () => {
  it("validates tenant-scoped links and rejects cycles", () => {
    const audits = [{id:"old"}, {id:"middle",prior_audit_id:"old"}];
    expect(validPriorAudit("new", "middle", audits)).toBe(true);
    expect(validPriorAudit("new", "new", audits)).toBe(false);
    expect(validPriorAudit("old", "middle", audits)).toBe(false);
    expect(validPriorAudit("new", "other-tenant", audits)).toBe(false);
  });
  it("compares all five deltas and includes only accepted pinned evidence", () => {
    const current = {id:"current"}, prior = {id:"prior"};
    const requests = [
      {Audit:"prior",Control:"a",Status:"Open"}, {Audit:"current",Control:"a",Status:"Accepted"},
      {Audit:"prior",Control:"b",Status:"Accepted"}, {Audit:"current",Control:"b",Status:"Open"},
      {Audit:"prior",Control:"c",Status:"Open"}, {Audit:"current",Control:"c",Status:"Open"},
      {Audit:"current",Control:"d",Status:"Open"}, {Audit:"prior",Control:"e",Status:"Open"},
      {Audit:"prior",Control:"b",Status:"Accepted",evidenceId:"good",objectId:"obj",evidenceDigest:"hash"},
      {Audit:"prior",Control:"b",Status:"Submitted",evidenceId:"bad",objectId:"badobj"},
    ];
    const result = yearOverYear(current,prior,[],requests,[{id:"good",object:"obj",title:"Report",Owner:"Team"},{id:"bad",object:"badobj",title:"Draft"}]);
    expect(result.summary).toEqual({improved:1,regressed:1,unchanged:1,new:1,removed:1});
    expect(result.rows.find(r => r.controlId === "b").priorAcceptedEvidence.map(e => e.filename)).toEqual(["Report"]);
  });
});
