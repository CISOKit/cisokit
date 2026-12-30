import { it, expect, vi } from "vitest";
import { reminders, deliverReminders, mountProgram, printable } from "./program.mjs";
import { buildExecutiveSummary, executiveSummaryMarkdown } from "../src/lib/exec-summary.ts";

it("uses UTC days through day 14 and derives policy, test and acceptance dates", () => {
  const items = reminders({
    controls:[{id:"c","Cadence days":"10"},{id:"t","Last tested":"2026-01-01","Cadence days":"9"}],
    "control-tests":[{control:"c",at:"2026-01-01"}],
    policies:[{id:"p",approvals:[{at:"2025-01-11"}]},{id:"override","Review date":"2026-01-26",updated:"2024-01-01"}],
    risks:[{id:"r",Response:"Accept","Review date":"2026-01-25"}],
    vendors:[{id:"v","Review date":"2026-01-09"}],
    actions:[{id:"done",Status:"Completed","Due date":"2026-01-01"},{id:"bad","Due date":"2026-02-31"},
      {id:"a",Status:"Open","Due date":"2026-01-12"}],
  },Date.parse("2026-01-11T23:59:59Z"));
  expect(items.map(i=>[i.id,i.state])).toEqual([["v","overdue"],["t","overdue"],["c","upcoming"],
    ["p","upcoming"],["a","upcoming"],["r","upcoming"]]);
  expect(items[2]).toMatchObject({dueDate:"2026-01-11",href:"/controls#c"});
});

it("shows untested controls today and uses only valid completed test dates", () => {
  const controls = ["new","skipped","latest","bad","past-window"].map(id => ({id,"Cadence days":"14"}));
  Object.assign(controls[1], {"Test result":"Not run","Last tested":"2026-03-01"});
  controls[2]["Last tested"] = "2026-01-01";
  controls[3]["Last tested"] = "2026-02-30";
  controls[4]["Cadence days"] = "15";
  controls[4]["Last tested"] = "2026-03-01";
  const items = reminders({controls, "control-tests":[
    {control:"skipped",result:"Not run",at:"2026-03-01"},
    {control:"latest",recordedAt:"2026-03-01T00:00:00Z"},
    {control:"latest",at:"2026-03-02T00:00:00Z"},
  ], policies:[{updated:"2025-02-29T00:00:00Z"}], vendors:[{Tier:"High",reviewedAt:"2025-02-29"}],
  actions:["Done"," closed ","Completed","Resolved","Complete"].map(Status => ({Status,"Due date":"2025-01-01"}))},
  new Date("2026-03-01T23:59:59Z"));
  expect(items.map(r => [r.id,r.dueDate])).toEqual([["new","2026-03-01"],["skipped","2026-03-01"],["latest","2026-03-15"]]);
});

it("links each pending assignment to its own run even with a shared deadline", () => {
  const tests = ["a","b"].map(id => ({id,control:"c",source:"assigned",status:"Scheduled",dueDate:"2026-01-11"}));
  const items = reminders({"control-tests":tests},Date.parse("2026-01-11"));
  expect(items.map(i => i.href).sort()).toEqual(["/controls#run-a","/controls#run-b"]);
});

it("escapes both headings and lines as plain HTML text", () => {
  const html = printable([{heading:"</h2><script>",lines:["<img onerror='x'>&\""]}]);
  expect(html).toContain("<h2>&lt;/h2&gt;&lt;script&gt;</h2>");
  expect(html).toContain("<li>&lt;img onerror=&#39;x&#39;&gt;&amp;&quot;</li>");
});

it("keeps delivery explicit, omits record contents and rejects unsafe destinations",async()=>{
  const send = vi.fn();
  const item = {kind:"actions",title:"Review",dueDate:"2025-01-01",state:"overdue",owner:"private",
    Response:"private",evidence:"private",answers:["private"]};
  await deliverReminders("",[item],send);
  const db = {list:vi.fn(async()=>[]),put:vi.fn()};
  const routes = {};
  const register = (path,guard,fn) => { routes[path] = fn; };
  const env = {REMINDER_WEBHOOK_URL:"https://example.invalid"};
  mountProgram({get:register,post:register},{env,db,send,actorOf:()=>"Operator"});
  await routes["/api/reminders"]({}, {json:vi.fn()});
  expect(send).not.toHaveBeenCalled();
  await routes["/api/reminders/send"]({}, {json:vi.fn()});
  expect(send).toHaveBeenCalledTimes(1);
  send.mockClear();
  await deliverReminders(env.REMINDER_WEBHOOK_URL,[item,{...item,title:"token=private"}],send);
  const payload = send.mock.calls[0][2];
  expect(payload).not.toContain("private");
  expect(JSON.parse(payload)).toMatchObject({overdue:2,upcoming:0,items:[{title:"Review"},{title:"[redacted]"}]});
  for (const url of ["http://example.invalid","https://127.0.0.1","https://user:pass@example.invalid","https://169.254.169.254"]) // trufflehog:ignore synthetic credential fixture for redaction and URL rejection tests
    await expect(deliverReminders(url,[])).rejects.toThrow();
});

it("includes the same program sections in the Markdown and print model",()=>{
  const summary = buildExecutiveSummary({generatedAt:"2026-01-11",frameworks:[],metrics:[],fixFirst:[],attention:[],
    program:[{heading:"Active audit status",lines:["<test>"]}]});
  expect(executiveSummaryMarkdown(summary)).toContain("## Active audit status\n\n- \\<test\\>");
});
