/** Draft provenance, CSV boundaries and optional model privacy checks. */
import { afterEach, expect, it, vi } from "vitest";
import { packs, packMetadata, importQuestions } from "./questionnaire-templates.mjs";
import { draftQuestions, exportApproved, polishDraft } from "./questionnaire-drafter.mjs";

const now = Date.parse("2026-04-20");
const questions = importQuestions("Question\nDo you require MFA?");
const control = {title:"MFA",Status:"Active",id:"a"};
const file = {title:"Settings",id:"f",object:"blob",updated:"2026-04-19"};
const draft = workspace => draftQuestions(questions,workspace,now)[0];

it("publishes complete packs with unique codes and drafts every question", () => {
  expect(packMetadata.map(p => [p.id,p.count])).toEqual([
    ["core-saas",20],["access-identity",12],["data-cloud-security",12],["incident-continuity",10],
  ]);
  const all = packs.flatMap(p => p.questions);
  expect(new Set(all.map(q => q.code)).size).toBe(54);
  expect(all.every(q => q.domain && q.question && q.keywords.length && q.expectedEvidence)).toBe(true);
  expect(draftQuestions(all,{},now).every(row => row.state === "Drafted" && !row.reviewer)).toBe(true);
});

it("breaks ties by id and cites only current records including mapped evidence", () => {
  const controls = [{...control,id:"b"}, control, {...control,id:"c",Status:"Planned"}];
  const workspace = {controls, mappings:[{Control:"a",Evidence:"f"}],
    policies:[{id:"p",title:"MFA policy","Review state":"Approved"},
      {id:"q",title:"MFA proposal","Review state":"Draft"},
      {id:"r",title:"MFA retired","Review state":"Approved","Review date":"2026-04-19"}],
    evidence:[file, {...file,id:"d",Control:"b",title:"Direct"},
      {...file,id:"e",title:"MFA",updated:"2020-02-01"}, {...file,id:"x",title:"MFA",supersededBy:"f"},
      {...file,id:"y",title:"MFA",expiresAt:"2026-04-01"}]};
  const result = draft(workspace);
  expect(result).toEqual(draft({...workspace,controls:[...controls].reverse()}));
  expect(result.controls.map(c => c.id)).toEqual(["a","b"]);
  expect(result.evidence.map(e => e.id)).toEqual(["d","f"]);
  expect(result.policies.map(p => p.id)).toEqual(["p"]);
  for (const value of ["Active","MFA policy","Settings","Direct"]) expect(result.reply).toContain(value);
  expect(result.reply).not.toContain("in place");
});

it("does not infer implementation from plans, practice files or unrelated records", () => {
  const result = draft({controls:[{...control,Status:"Open"},{...control,title:"Backups"}],
    evidence:[{...file,title:"MFA",practice:true}]});
  expect(result).toMatchObject({gap:true,reply:"Gap: no matching control or evidence found",state:"Drafted"});
});

it("uses domains to rank topic matches without mistaking unrelated controls for support", () => {
  const [q] = importQuestions("Domain,Question\nIdentity,Is multi-factor required?");
  const controls = [control,{...control,id:"b",Domain:"Identity"},{...control,id:"c",title:"Identity inventory"}];
  expect(draftQuestions([q],{controls},now)[0].controls.map(c => c.id)).toEqual(["b","a"]);
});

it("rejects invalid CSV and neutralizes customer cells", () => {
  for (const text of ["","Question","Title\nA","Question\n\"open","Question\nA,B","Question,Code\n,1"])
    expect(() => importQuestions(text)).toThrow();
  expect(() => importQuestions("Question\n"+"é".repeat(524288))).toThrow("1 MiB");
  expect(importQuestions('\ufeffDomain,Code,Question\r\n @test,+1,"=a, ""b"""\r\n')[0])
    .toMatchObject({domain:"'@test",code:"'+1",question:"'=a, \"b\""});
});

it("guards all approved cells and excludes unreviewed replies in both formats", () => {
  const rows = [{state:"Approved",code:"=a",domain:"+b",question:"-c",reply:" @d",reviewer:"=e",approvedAt:"+f"},
    {...draft({}),reply:"private draft"}];
  const csv = exportApproved(rows,"csv");
  for (const value of ["=a","+b","-c"," @d","=e","+f"]) expect(csv).toContain('"\''+value+'"');
  for (const format of ["csv","md"]) expect(exportApproved(rows,format)).not.toContain("private draft");
});

afterEach(() => vi.unstubAllGlobals());
it("makes no request without an explicit HTTP endpoint", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch",fetch);
  const row = draft({controls:[control]});
  for (const url of [undefined,"","  ","file:///private","https://user:password@host"]) // trufflehog:ignore synthetic credential fixture for redaction and URL rejection tests
    expect(await polishDraft(row,{QUESTIONNAIRE_LLM_URL:url})).toBe(row.reply);
  expect(fetch).not.toHaveBeenCalled();
});

it("sends only redacted topics and status, keeps drafts on errors and skips gaps", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
    choices:[{message:{content:"The register shows {0} as Active."}}],
  }))).mockRejectedValueOnce(Error("timeout"));
  vi.stubGlobal("fetch",fetch);
  const env = {QUESTIONNAIRE_LLM_URL:"http://localhost:8000/chat"};
  const row = draft({controls:[{...control,title:"MFA for Pat Jones token=123456"}],evidence:[{...file,Control:"a",title:"Private file"}]});
  row.question = "MFA user@example.invalid key=abcdef Bearer xyz789";
  expect(await polishDraft(row,env)).toContain("register shows");
  const request = fetch.mock.calls[0][1];
  expect(request.body).not.toMatch(/Pat|Jones|123456|example.invalid|abcdef|xyz789|Private file|blob/i);
  expect(JSON.parse(JSON.parse(request.body).messages[1].content)).toMatchObject({question:"mfa",controls:[{topic:"mfa",status:"Active"}],layers:{"Layer 1 - Policy":[],"Layer 2 - Control and Procedure":[{cite:"[Control: {0}]",topic:"mfa",status:"Active"}],"Layer 3 - Evidence":[],"Layer 4 - Compensating or Mitigating Controls":[]}});
  expect(request.signal).toBeInstanceOf(AbortSignal);
  expect(await polishDraft(row,env)).toBe(row.reply);
  fetch.mockResolvedValueOnce(new Response(JSON.stringify({
    choices:[{message:{content:"We guarantee that {0} protects every user."}}],
  })));
  expect(await polishDraft(row,env)).toBe(row.reply);
  await polishDraft(draft({}),env);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(row.state).toBe("Drafted");
});

const gap = "Gap: no matching control or evidence found";
it("keeps policy-only and expired matches out of gap text", () => {
  expect(draft({policies:[{id:"p",title:"MFA","Review state":"Approved"}]}).reply).toBe(gap);
  for (const Status of ["Retired","Not implemented","Planned","Inactive"])
    expect(draft({controls:[{...control,Status}]}).reply).toBe(gap);
  expect(draft({evidence:[{...file,title:"MFA",updated:"2025-04-20"}]}).reply).toBe(gap);
});

it("does not substitute broad or partial matches for a specific topic", () => {
  const questions = importQuestions("qUeStIoN\nIs MFA required for admin access?!\nIs encryption required at rest?");
  const controls = [{...control,title:"Admin access required"},{...control,id:"b",title:"Encryption in transit"}];
  for (const row of draftQuestions(questions,{controls},now)) expect(row.reply).toBe(gap);
  expect(draftQuestions([packs[0].questions[7]],{controls:[{...control,title:"HTTP"}]},now)[0].reply).toBe(gap);
  const unrelated = [{...control,title:"Storage inventory"},{...control,id:"b",title:"Encryption in transit"}];
  expect(draftQuestions([packs[0].questions[6]],{controls:unrelated},now)[0].reply).toBe(gap);
  expect(draftQuestions([packs[0].questions[2]],{controls:[{...control,title:"Password authentication"}]},now)[0].reply).toBe(gap);
  expect(draftQuestions(importQuestions("Question\nIs MuLtI.FaCtOr required?!"),{controls:[control]},now)[0].controls).toHaveLength(1);
});

it("escapes whitespace triggers before trimming and quotes multiline text", () => {
  for (const prefix of ["=","+","-","@","\t","\r","\n"]) {
    const reply = "  "+prefix+'odd, "quote"\nline';
    const [q] = importQuestions('Question\n"'+reply.replaceAll('"','""')+'"');
    expect(q.question.startsWith("'")).toBe(true);
    const csv = exportApproved([{...q,reply,state:"Approved",reviewer:"a",approvedAt:"now"}],"csv");
    expect(csv).toContain('"\'  '+prefix.replace("\r","\n")+'odd, ""quote""\nline"');
  }
});
it("bounds CSV by bytes, columns and records and ignores untrusted property names", () => {
  expect(() => importQuestions(" ".repeat(1048577))).toThrow("1 MiB");
  expect(() => importQuestions("Question\n"+"a\n".repeat(5001))).toThrow();
  expect(() => importQuestions("Question,"+Array.from({length:32},(_,i)=>i).join(",")+"\na"+",a".repeat(32))).toThrow();
  const [q] = importQuestions("Question,__proto__,constructor,state,reviewer\nMFA?,x,y,Approved,spoof");
  expect(Object.keys(q)).toEqual(["code","domain","question","keywords","expectedEvidence"]);
  expect(draftQuestions([{...q,state:"Approved",reviewer:"spoof",approvedAt:"now"}],{},now)[0].reviewer).toBeUndefined();
});
it("never sends credentials composed of recognized topic words", async () => {
  const fetch = vi.fn().mockRejectedValue(Error("offline"));
  vi.stubGlobal("fetch",fetch);
  const row = draft({controls:[{...control,title:"MFA api_key = 'backup restore'"}]});
  row.question = "MFA Authorization: Bearer logging monitoring password: \"tenant isolation\"";
  await polishDraft(row,{QUESTIONNAIRE_LLM_URL:"https://example.invalid"});
  expect(fetch.mock.calls[0][1].body).not.toMatch(/backup|restore|logging|monitoring|tenant|isolation/);
});

it("bounds the model response before parsing and sets a strict deadline",async()=>{
  const row = draft({controls:[control]});
  const timeout = vi.spyOn(AbortSignal,"timeout");
  const fetch = vi.fn(async()=>Response.json({extra:"x".repeat(70000),
    choices:[{message:{content:"We record {0} as Active."}}]}));
  vi.stubGlobal("fetch",fetch);
  try {
    expect(await polishDraft(row,{QUESTIONNAIRE_LLM_URL:"https://example.invalid"})).toBe(row.reply);
    expect(timeout).toHaveBeenCalledWith(20000);
  } finally {
    timeout.mockRestore();
  }
});
