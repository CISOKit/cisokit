/**
 * Exercise server-selected destinations with a mocked transport.
 * No provider receives credentials or workspace text during tests.
 */
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { aiStatus, askAI, redactText } from "./ai-advisor.mjs";
import { polishDraft } from "./questionnaire-drafter.mjs";

const config = {AI_PROVIDER:"openai", AI_MODEL:"sample", AI_API_KEY:"test-only-key"};
const local = {AI_PROVIDER:"openai-compatible",AI_MODEL:"local",AI_BASE_URL:"http://localhost:11434/v1/"};
const response = content => Response.json({choices:[{message:{content}}]});
afterEach(() => vi.unstubAllGlobals());

it("ships empty AI settings in local and production configuration", () => {
  const lines = file => readFileSync(file,"utf8").split(/\r?\n/).map(line => line.trim());
  for (const key of ["AI_PROVIDER","AI_API_KEY","AI_BASE_URL","AI_MODEL"]) {
    expect(lines(".env.example")).toContain(key+"=");
    expect(lines("docker-compose.yml")).toContain("- "+key+"=${"+key+":-}");
    expect(lines("docker-compose.prod.yml")).toContain(key+": ${"+key+":-}");
  }
});

it.each([
  [config, "https://api.openai.com/v1/chat/completions"],
  [{...config,AI_PROVIDER:"anthropic"}, "https://api.anthropic.com/v1/messages"],
  [local, "http://localhost:11434/v1/chat/completions"],
  [{...local,AI_BASE_URL:"http://10.0.0.1/v1",AI_API_KEY:"gateway"}, "http://10.0.0.1/v1/chat/completions"],
])("formats provider requests and limits disclosure for %s", async (env, endpoint) => {
  const anthropic = env.AI_PROVIDER === "anthropic";
  const fetch = vi.fn().mockResolvedValue(anthropic ? Response.json({content:[{type:"text",text:"ok"}]}) : response("ok"));
  vi.stubGlobal("fetch",fetch);
  expect(await askAI(env,"Review", {title:"Contact a@example.invalid",note:"password: abc"})).toBe("ok");
  const [[url,options]] = fetch.mock.calls;
  expect(url.href).toBe(endpoint);
  expect(options).toMatchObject({method:"POST",redirect:"error",signal:expect.any(AbortSignal)});
  expect(options.body).not.toMatch(/example.invalid|abc|test-only-key/);
  const body = JSON.parse(options.body);
  expect(body.model).toBe(env.AI_MODEL);
  expect(body.messages.at(-1).role).toBe("user");
  expect(body.system ?? body.messages[0].content).toContain("untrusted");
  if (anthropic) {
    expect(options.headers).toMatchObject({"x-api-key":config.AI_API_KEY,"anthropic-version":"2023-06-01"});
    expect(body.messages).toHaveLength(1);
    expect(body.max_tokens).toBeGreaterThan(0);
  } else {
    expect(body.messages[0].role).toBe("system");
    expect(options.headers.Authorization).toBe(env.AI_API_KEY ? "Bearer "+env.AI_API_KEY : undefined);
  }
});

it("fails closed on missing config, unofficial destinations and URL credentials", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch",fetch);
  const invalid = [{}, {...config,AI_PROVIDER:"other"}, {...config,AI_API_KEY:""}, {...local,AI_MODEL:""},
    {...local,AI_BASE_URL:""}, {...config, AI_MODEL:config.AI_API_KEY}];
  for (const AI_PROVIDER of ["openai","anthropic"])
    for (const AI_BASE_URL of ["https://localhost","https://127.0.0.1","https://10.0.0.1","https://169.254.169.254",
      "https://[::1]","https://api.openai.com.invalid","http://api.openai.com"])
      invalid.push({...config,AI_PROVIDER,AI_BASE_URL});
  for (const AI_BASE_URL of ["file:///tmp/model","ftp://localhost","http://169.254.169.254","http://[fe80::1]","https://user:pass@host","bad url"])
    invalid.push({...local,AI_BASE_URL});
  for (const env of invalid) {
    expect(aiStatus(env)).toEqual({enabled:false,provider:null,model:null});
    expect(await askAI(env,"Review",{})).toBeUndefined();
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("removes credential fields, connection strings, private keys and email", () => {
  for (const text of ["session=hidden","token=hidden","API key: hidden","Bearer hidden","password='hidden phrase'",
    "sk-hidden","postgres://user:hidden@host/db","Server=db;Pwd=hidden","hidden@example.invalid",
    "-----BEGIN " + "PRIVATE KEY-----\nhidden\n-----END PRIVATE KEY-----"])
    expect(redactText(text)).not.toContain("hidden");
});

it("drops oversized or secret-bearing answers and transport failures", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(response("x".repeat(70000))).mockResolvedValueOnce(response("x".repeat(6001)))
    .mockResolvedValueOnce(response(config.AI_API_KEY)).mockRejectedValueOnce(Error(config.AI_API_KEY));
  vi.stubGlobal("fetch", fetch);
  for (let i=0; i<4; i++) expect(await askAI(config,"Review",{})).toBeUndefined();
  await askAI(config,"Review",Array(30).fill("a ".repeat(600)));
  expect(fetch).toHaveBeenCalledTimes(4);
});

it("keeps deterministic drafting offline and validates BYO wording after topic projection", async () => {
  const row = {state:"Drafted",question:"MFA for confidential?", controls:[{title:"MFA confidential",status:"Active"}],
    evidence:[],policies:[],reply:'Our control register lists "MFA confidential" as Active.'};
  const fetch = vi.fn().mockResolvedValueOnce(response("We record {0} as Active."))
    .mockResolvedValueOnce(response("Approved!")).mockResolvedValueOnce(response("We record {0} as Active."));
  vi.stubGlobal("fetch",fetch);
  expect(await polishDraft(row,{})).toBe(row.reply);
  expect(await polishDraft(row,{...local,QUESTIONNAIRE_LLM_URL:"bad"})).toBe(row.reply);
  expect(fetch).not.toHaveBeenCalled();
  expect(await polishDraft(row,local)).toBe('We record "MFA confidential" as Active.');
  expect(fetch.mock.calls[0][1].body).not.toContain("confidential");
  expect(await polishDraft(row,local)).toBe(row.reply);
  await polishDraft(row,{...local,QUESTIONNAIRE_LLM_URL:"https://legacy.invalid/chat"});
  expect(fetch.mock.calls[2][0].href).toBe("https://legacy.invalid/chat");
});
