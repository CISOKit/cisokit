/**
 * Prove the harness validator, not the model, decides what reaches the user.
 * Uses synthetic records and a mocked transport only.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiStatus, askAI, projectFacts, redactText } from "./ai-advisor.mjs";
import { citationCatalog, resolveCitation, roleSteps, validateAdvice, workspaceGaps } from "./ai-grounding.mjs";
import { mountAI } from "./ai-routes.mjs";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const mfaId = "11111111-2222-4333-8444-555555555555";
const logId = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const policyId = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
const reviewPayload = {
  control:{title:"MFA enrollment"}, linkedCount:1,
  evidence:[{cite:"[Evidence: Access enrollment log]", id:logId, title:"Access enrollment log", freshness:"Stale", locked:false}],
  layers:{
    "Layer 1 - Policy":[{cite:"[Policy: Access control policy]", id:policyId, title:"Access control policy",
      excerpt:"Require MFA enrollment for all staff accounts."}],
    "Layer 2 - Control and Procedure":[{cite:"[Control: MFA enrollment]", id:mfaId, title:"MFA enrollment",
      "Test procedure":"Check enrollment", "Latest test outcome":"Failed"}],
    "Layer 3 - Evidence":[{cite:"[Evidence: Access enrollment log]", id:logId, title:"Access enrollment log", freshness:"Stale"}],
    "Layer 4 - Compensating or Mitigating Controls":[],
  },
};
const review = text => validateAdvice(text, reviewPayload, {role:"editor", mode:"review"});

describe("citation enforcement", () => {
  it("keeps a supplied title citation and a supplied id citation", () => {
    const catalog = citationCatalog(reviewPayload);
    expect(resolveCitation({kind:"Control", title:"mfa enrollment", id:null}, catalog)?.id).toBe(mfaId);
    expect(resolveCitation({kind:"Control", title:"", id:mfaId}, catalog)?.title).toBe("MFA enrollment");
    const result = review([
      "Facts",
      "- The control test procedure is to check enrollment [Control: MFA enrollment].",
      "- An enrollment log is linked [Evidence: Access enrollment log | id: " + logId + "].",
    ].join("\n"));
    expect(result.facts).toHaveLength(2);
    expect(result.facts[0]).toMatchObject({citations:[{kind:"Control", title:"MFA enrollment", id:mfaId}]});
    expect(result.facts[0].text).toContain("[Control: MFA enrollment | id: " + mfaId + "]");
    expect(result.facts[1].citations[0].id).toBe(logId);
    expect(result.validation).toMatchObject({stripped:0, flagged:0});
  });

  it("strips statements whose only citation was invented, by title, id, kind or mismatched title", () => {
    const result = review([
      "Quarterly access reviews are complete [Control: Quarterly access review].",
      "The backup log shows success [Evidence: Backup log | id: " + randomUUID() + "].",
      "The access policy is enforced [Control: Access control policy].",
      "MFA is fully rolled out [Control: Something else | id: " + mfaId + "].",
      "The vendor was assessed [Vendor: Example vendor].",
    ].join("\n"));
    expect(result.facts).toEqual([]);
    expect(result.validation.stripped).toBe(5);
    expect(result.validation.issues.every(issue => issue.reason === "unverified citation")).toBe(true);
    for (const invented of ["Quarterly access review", "Backup log", "Something else", "Example vendor"])
      expect(result.answer).not.toContain(invented);
  });

  it("removes an invented citation but keeps the statement when a supplied citation remains", () => {
    const result = review("MFA enrollment is tested by checking enrollment [Control: MFA enrollment] [Evidence: Invented export].");
    expect(result.facts).toHaveLength(1);
    expect(result.facts[0].text).not.toContain("Invented export");
    expect(result.validation).toMatchObject({stripped:0, flagged:1});
  });

  it("strips a cited statement that contradicts the supplied test outcome", () => {
    const result = review("MFA enrollment passed its latest test [Control: MFA enrollment].");
    expect(result.facts).toEqual([]);
    expect(result.validation.issues).toContainEqual({action:"stripped", reason:"contradicts cited record"});
  });
});

describe("uncited assertions", () => {
  it("strips uncited factual sentences, even next to cited ones on the same line", () => {
    const result = review("All staff use hardware keys. The procedure is to check enrollment [Control: MFA enrollment]. The organization is audited yearly.");
    expect(result.facts.map(item => item.text)).toEqual(["The procedure is to check enrollment [Control: MFA enrollment | id: " + mfaId + "]."]);
    expect(result.validation.stripped).toBe(2);
    expect(result.answer).not.toMatch(/hardware keys|audited yearly/);
    expect(result.answer).toContain("2 uncited or unverified statements were removed.");
  });

  it("treats a trailing citation after the period as part of the sentence", () => {
    const result = review("The procedure is to check enrollment. [Control: MFA enrollment]");
    expect(result.facts).toHaveLength(1);
    expect(result.validation.stripped).toBe(0);
  });

  it("does not split sentences on periods inside a citation", () => {
    const payload = {layers:{"Layer 1 - Policy":[{cite:"[Policy: Access policy v1.2]", title:"Access policy v1.2"}]}};
    const result = validateAdvice("The policy requires MFA [Policy: Access policy v1.2].", payload);
    expect(result.facts).toHaveLength(1);
  });

  it("relabels unlabeled recommendations as Inference instead of presenting them as fact", () => {
    const result = review("Check retention.");
    expect(result.facts).toEqual([]);
    expect(result.nextSteps).toContainEqual(expect.objectContaining({text:"Check retention.", label:"Inference", source:"model"}));
    expect(result.validation.flagged).toBe(1);
  });

  it("moves cited but judgmental statements to Inference", () => {
    const result = review("The procedure is adequate for MFA enrollment [Control: MFA enrollment].");
    expect(result.facts).toEqual([]);
    expect(result.inferences[0]).toMatchObject({label:"Inference", citations:[{id:mfaId}]});
  });
});

describe("inference labeling and separation", () => {
  it("separates [Inference] lines, Inference sections and mid-line inference from facts", () => {
    const result = review([
      "Facts",
      "- The procedure is to check enrollment [Control: MFA enrollment]. [Inference] Enrollment gaps likely exist for contractors.",
      "[Inference] The stale log suggests collection stopped.",
      "Inference",
      "- Service accounts may be excluded [Control: Invented control].",
    ].join("\n"));
    expect(result.facts.map(item => item.text)).toEqual(["The procedure is to check enrollment [Control: MFA enrollment | id: " + mfaId + "]."]);
    expect(result.inferences.map(item => item.text)).toEqual([
      "Enrollment gaps likely exist for contractors.",
      "The stale log suggests collection stopped.",
      "Service accounts may be excluded.",
    ]);
    expect(result.inferences.every(item => item.label === "Inference")).toBe(true);
    expect(result.facts.some(item => /\[inference\]/i.test(item.text))).toBe(false);
    expect(result.validation.flagged).toBe(1);
    const answer = result.answer;
    expect(answer.indexOf("Facts (cited workspace records)")).toBeLessThan(answer.indexOf("Inference (model judgment"));
    expect(answer).toContain("- [Inference] Enrollment gaps likely exist for contractors.");
    expect(answer).not.toContain("Invented control");
  });

  it("marks next steps as Inference unless they quote a cited record word for word", () => {
    const result = review([
      "Next steps",
      "- [Inference] Rerun the enrollment check.",
      "- Follow the policy: \"Require MFA enrollment for all staff accounts\" [Policy: Access control policy].",
      "- Follow \"Rotate every key monthly\" [Policy: Access control policy].",
    ].join("\n"));
    const model = result.nextSteps.filter(step => step.source === "model");
    expect(model.map(step => step.label)).toEqual(["Inference", "Quoted from record", "Inference"]);
  });
});

describe("structured gaps and next steps", () => {
  it("derives workspace gaps from supplied records and role specific next steps", () => {
    const result = review("Gaps\n- Gap: no supporting record found for contractor accounts.");
    const types = workspaceGaps(reviewPayload, citationCatalog(reviewPayload), "review").map(gap => gap.type);
    expect(types).toEqual(expect.arrayContaining(["failing", "no-compensating", "stale", "unaccepted"]));
    expect(result.gaps).toContainEqual(expect.objectContaining({source:"workspace", label:"Workspace record",
      text:"[Control: MFA enrollment | id: " + mfaId + "] has a latest test outcome of Failed."}));
    expect(result.gaps).toContainEqual(expect.objectContaining({source:"model", label:"Inference",
      text:"no supporting record found for contractor accounts."}));
    expect(result.nextSteps.length).toBeGreaterThan(0);
    expect(result.nextSteps.every(step => ["Inference", "Quoted from record"].includes(step.label))).toBe(true);
    const editor = result.nextSteps.map(step => step.text).join("\n");
    const admin = validateAdvice("", reviewPayload, {role:"admin", mode:"review"}).nextSteps.map(step => step.text).join("\n");
    expect(editor).toContain("Record the remediation and rerun the test procedure");
    expect(admin).toContain("Assign an owner and due date to remediate");
    expect(admin).not.toEqual(editor);
    expect(result.answer).toMatch(/Gaps\n- \[Control: MFA enrollment/);
    expect(result.answer).toContain("Next steps\n- [Inference] ");
  });

  it("reports missing evidence and policy for an unsupported control", () => {
    const payload = {control:{title:"Logging"}, linkedCount:0, evidence:[], layers:{
      "Layer 1 - Policy":[], "Layer 2 - Control and Procedure":[{cite:"[Control: Logging]", id:mfaId, title:"Logging"}],
      "Layer 3 - Evidence":[], "Layer 4 - Compensating or Mitigating Controls":[]}};
    const gaps = workspaceGaps(payload, citationCatalog(payload), "review");
    expect(gaps.map(gap => gap.type)).toEqual(["no-evidence", "untested", "no-policy", "no-compensating"]);
    expect(roleSteps(gaps, "editor").map(step => step.text)).toContain("Link or upload current evidence for [Control: Logging | id: " + mfaId + "] in Evidence Vault.");
  });

  it("cites the program summary for counted gaps on advisor requests", () => {
    const payload = {question:"q", facts:{cite:"[Workspace: Program summary]", failing:2, untested:0, staleEvidence:1,
      overdueReminders:0, layers:{"Layer 1 - Policy":[{cite:"[Policy: P]", title:"P"}]}}};
    const result = validateAdvice("2 controls are failing [Workspace: Program summary].", payload, {role:"admin"});
    expect(result.facts).toHaveLength(1);
    expect(result.gaps.map(gap => gap.text)).toEqual([
      "2 controls have a failing or error test result [Workspace: Program summary].",
      "1 evidence records are past their review cadence [Workspace: Program summary].",
    ]);
    expect(result.nextSteps.map(step => step.text)).toContain("Assign owners for the failing controls listed in the program summary.");
  });

  it("returns a safe answer even when every model statement is removed", () => {
    const result = review("Everything is compliant. Auditors approved all evidence.");
    expect(result.facts).toEqual([]);
    expect(result.validation.stripped).toBe(2);
    expect(result.answer).toContain("No cited workspace facts were returned.");
    expect(result.answer).not.toMatch(/compliant|approved all/);
  });
});

describe("routes", () => {
  async function serve(env, role = "editor") {
    const store = new Map();
    const bucket = kind => store.get(kind) ?? store.set(kind, new Map()).get(kind);
    const db = {
      list: vi.fn(async kind => [...bucket(kind).values()]),
      put: async (kind, data, id = randomUUID()) => { bucket(kind).set(id, {...data, id}); return id; },
    };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = {role, email:role + "@example.invalid"}; next(); });
    mountAI(app, {db, env, actorOf:user => user.email});
    const server = createServer(app).listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    const post = async (path, body) => {
      const res = await localFetch(base + path, {method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(body)});
      return {status:res.status, body:await res.json()};
    };
    return {db, post, base, close:() => new Promise(resolve => server.close(resolve))};
  }
  const localFetch = globalThis.fetch;
  const stub = outbound => vi.stubGlobal("fetch", (url, options) =>
    String(url).startsWith("http://127.0.0.1:") ? localFetch(url, options) : outbound(url, options));

  it("handles a missing enterprise API key without throwing, reading records or calling a provider", async () => {
    const outbound = vi.fn();
    stub(outbound);
    for (const env of [{}, {AI_PROVIDER:"openai", AI_MODEL:"sample"}, {AI_PROVIDER:"anthropic", AI_MODEL:"sample", AI_API_KEY:" "}]) {
      expect(aiStatus(env)).toEqual({enabled:false, provider:null, model:null});
      expect(await askAI(env, "Review", {})).toBeUndefined();
      const app = await serve(env, "admin");
      try {
        for (const [path, body] of [["/api/ai/advisor", {question:"What is missing?"}], ["/api/ai/review-evidence", {controlId:mfaId}]]) {
          const res = await app.post(path, body);
          expect(res.status).toBe(503);
          expect(res.body).toMatchObject({configured:false, message:"BYO AI is disabled.",
            detail:expect.stringContaining("BYO AI is not configured"), advisory:"Advisory only: human review required"});
        }
        const status = await (await localFetch(app.base + "/api/ai/status")).json();
        expect(status.enabled).toBe(false);
        expect(app.db.list.mock.calls.every(([kind]) => kind === "events")).toBe(true);
      } finally { await app.close(); }
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("validates the provider reply before returning a structured payload", async () => {
    const env = {AI_PROVIDER:"openai", AI_MODEL:"sample", AI_API_KEY:"test-only-key"};
    const app = await serve(env, "editor");
    const control = await app.db.put("controls", {title:"MFA enrollment", Status:"Active", "Test procedure":"Check enrollment",
      "Test result":"Failed"});
    const replies = [];
    const outbound = vi.fn(async (_url, options) => {
      const facts = JSON.parse(JSON.parse(options.body).messages.at(-1).content);
      replies.push(facts);
      return Response.json({choices:[{message:{content:[
        "Facts",
        "- The test procedure is to check enrollment [Control: MFA enrollment | id: " + control + "].",
        "- Backups are tested quarterly [Evidence: Backup report].",
        "- Encryption is enabled everywhere.",
        "Inference",
        "- [Inference] Enrollment may lag for new hires.",
        "Next steps",
        "- [Inference] Rerun the enrollment check after remediation.",
      ].join("\n")}}]});
    });
    stub(outbound);
    try {
      const res = await app.post("/api/ai/review-evidence", {controlId:control});
      expect(res.status).toBe(200);
      const sent = replies[0].layers["Layer 2 - Control and Procedure"][0];
      expect(sent).toMatchObject({cite:"[Control: MFA enrollment]", id:control});
      const system = JSON.parse(outbound.mock.calls[0][1].body).messages[0].content;
      expect(system).toContain("Facts, Gaps, Inference, Next steps");
      expect(system).toContain("workspace editor");
      expect(res.body.advisory).toBe("Advisory only: human review required");
      expect(res.body.facts).toEqual([{text:"The test procedure is to check enrollment [Control: MFA enrollment | id: " + control + "].",
        citations:[{kind:"Control", title:"MFA enrollment", id:control}]}]);
      expect(res.body.inferences).toEqual([expect.objectContaining({text:"Enrollment may lag for new hires.", label:"Inference"})]);
      expect(res.body.gaps.map(gap => gap.source)).toContain("workspace");
      expect(res.body.nextSteps.length).toBeGreaterThan(1);
      expect(res.body.validation).toMatchObject({stripped:2});
      expect(typeof res.body.answer).toBe("string");
      expect(res.body.answer).not.toMatch(/Backup report|Encryption is enabled/);
      expect(res.body.answer).toContain("2 uncited or unverified statements were removed.");
      expect(JSON.stringify(res.body)).not.toContain("test-only-key");
    } finally { await app.close(); }
  });
});

describe("existing safety still holds", () => {
  it("passes only server record ids through the projection and still redacts everything else", () => {
    const secret = "test-only-key";
    const projected = JSON.parse(projectFacts({id:mfaId, title:"Owner a@example.invalid", note:"password: abc",
      other:mfaId, nested:{id:"not-a-uuid-AKIA-sample"}, ids:[mfaId], raw:Buffer.from("hidden")}, secret));
    expect(projected).toEqual({id:mfaId, title:"Owner [redacted]", note:"[redacted]", other:"[redacted]",
      nested:{id:"[redacted]"}, ids:["[redacted]"], raw:"[redacted]"});
    expect(redactText("token=hidden")).toBe("[redacted]");
  });

  it("cannot cite a record whose title was redacted before it reached the provider", () => {
    const supplied = JSON.parse(projectFacts({layers:{"Layer 2 - Control and Procedure":[
      {cite:"[Control: Rotate sk-abcdef]", id:mfaId, title:"Rotate sk-abcdef"}]}}));
    const result = validateAdvice("Key rotation is scheduled [Control: Rotate sk-abcdef].", supplied);
    expect(result.facts).toEqual([]);
    expect(result.answer).not.toContain("sk-abcdef");
  });

  it("keeps blocked destinations and secret-bearing replies out of the validated path", async () => {
    const outbound = vi.fn().mockResolvedValue(Response.json({choices:[{message:{content:"test-only-key"}}]}));
    vi.stubGlobal("fetch", outbound);
    for (const AI_BASE_URL of ["http://169.254.169.254", "http://metadata.google.internal", "http://[fe80::1]"])
      expect(aiStatus({AI_PROVIDER:"openai-compatible", AI_MODEL:"m", AI_BASE_URL}).enabled).toBe(false);
    expect(aiStatus({AI_PROVIDER:"openai", AI_MODEL:"m", AI_API_KEY:"k", AI_BASE_URL:"https://client.invalid"}).enabled).toBe(false);
    expect(await askAI({AI_PROVIDER:"openai", AI_MODEL:"m", AI_API_KEY:"test-only-key"}, "Review", {})).toBeUndefined();
    expect(outbound).toHaveBeenCalledTimes(1);
    expect(outbound.mock.calls[0][0].href).toBe("https://api.openai.com/v1/chat/completions");
  });
});
