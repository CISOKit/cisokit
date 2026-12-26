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
  expect(result).toMatchObject({gap:true,reply:"Gap: no matching control or evidence found.",state:"Drafted"});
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
  for (const url of [undefined,"","  ","file:///private","https://user:password@host"])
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
  expect(JSON.parse(JSON.parse(request.body).messages[1].content)).toEqual({question:"mfa",controls:[{topic:"mfa",status:"Active"}]});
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
