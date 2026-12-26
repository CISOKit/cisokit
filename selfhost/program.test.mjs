import { it, expect, vi } from "vitest";
import { reminders, deliverReminders, mountProgram } from "./program.mjs";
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
  for (const url of ["http://example.invalid","https://127.0.0.1","https://user:pass@example.invalid","https://169.254.169.254"])
    await expect(deliverReminders(url,[])).rejects.toThrow();
});

it("includes the same program sections in the Markdown and print model",()=>{
  const summary = buildExecutiveSummary({generatedAt:"2026-01-11",frameworks:[],metrics:[],fixFirst:[],attention:[],
    program:[{heading:"Active audit status",lines:["<test>"]}]});
  expect(executiveSummaryMarkdown(summary)).toContain("## Active audit status\n\n- \\<test\\>");
});
