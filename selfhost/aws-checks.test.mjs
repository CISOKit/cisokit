import { describe, expect, it } from "vitest";
import { awsChecks, awsControls } from "./aws-checks.mjs";
import { runChecks } from "./collectors.mjs";
import { requirements } from "./model.mjs";

const now = Date.UTC(2026,11,23);
import { awsFixture } from "./sample-replay.mjs";
const fixture = ok => awsFixture(now,ok);

describe("AWS read-only evidence", () => {
  it("binds each check to a starter control and requirement", () => {
    expect(awsControls).toHaveLength(12);
    for (const c of awsControls) expect(requirements).toContain(c.requirements[0]);
  });
  for (const check of awsChecks) it(check.id, async () => {
    const denied = async () => { throw Object.assign(Error("arn:example"),{name:"AccessDeniedException"}); };
    for (const [aws, expected] of [[undefined,"Not run"],[fixture(true),"Passed"],[fixture(false),"Failed"],[denied,"Error"]]) {
      const [r] = await runChecks({aws,now},[check]);
      expect(r.result).toBe(expected);
      expect(r.detail).not.toMatch(/arn:|\d{12}|synthetic/);
      if (aws === denied) expect(r.detail).toBe("Permission missing for this check");
    }
  });
});
it("checks every console profile and follows device pagination without reporting identities", async () => {
  const aws = async (op, input) => {
    if (op === "ListUsers") return {Users:[{UserName:"programmatic"},{UserName:"console"}]};
    if (op === "GetLoginProfile") {
      if (input.UserName === "programmatic") throw Object.assign(Error(),{name:"NoSuchEntityException"});
      return {LoginProfile:input};
    }
    expect(op).toBe("ListMFADevices");
    expect(input.UserName).toBe("console");
    return input.Marker ? {MFADevices:[{SerialNumber:"synthetic"}]} : {MFADevices:[],Marker:"next",IsTruncated:true};
  };
  const [r] = await runChecks({aws,now},awsChecks.filter(c => c.id === "aws-console-mfa"));
  expect(r).toMatchObject({result:"Passed",detail:"0 exceptions"});
});
