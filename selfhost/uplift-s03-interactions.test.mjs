import { beforeAll, afterAll, beforeEach, expect, test } from "vitest";
import { chromium } from "playwright";
import { build } from "esbuild";
import { resolve } from "node:path";
import { bulkChanges } from "./interactivity.mjs";

let browser, page, source;
beforeAll(async () => {
  const result = await build({
    bundle: true, write: false, jsx: "automatic", alias: { "@": resolve("src") },
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import {createRoot} from "react-dom/client";
      import {RecordTable} from "@/components/ui/empty-state";
      import {Checks, Invitations} from "@/selfhost/uplift/interactions/Operations";
      import {StatusBreakdown} from "@/selfhost/uplift/interactions/SimpleDashboardCharts";
      const rows = [{id:"a",title:"Zulu",result:"Passed"},{id:"b",title:"Alpha",result:"Failed"}];
      window.changes = [];
      createRoot(document.body.appendChild(document.createElement("main"))).render(<>
        <RecordTable label="Control" rows={rows} renderTitle={r=>r.title} status={r=>r.result}
          selectable savedViews bulkActions={[{label:"Set cadence",edit:"Cadence days",
          run:(ids,clear,value)=>{ if(window.fail) throw Error(); window.changes.push({ids,value}); }}]}/>
        <Checks checks={rows.map(r=>({...r,label:r.title,detail:r.title+" detail"}))}/>
        <Invitations rows={[{id:"one",email:"review@example.test",expires:"2099-01-01"}]}
          audit={()=>"Spring review"} revoke={async id=>window.changes.push(id)}/>
        <StatusBreakdown title="Outcomes" counts={{Passed:1,Failed:1}} hrefFor={name=>"?status="+name}/>
      </>);
    ` },
  });
  source = result.outputFiles[0].text;
  browser = await chromium.launch({headless:true});
}, 30000);
afterAll(async () => browser?.close());
beforeEach(async () => {
  page = await browser.newPage();
  page.setDefaultTimeout(3000);
  await page.route("**/*", route => route.fulfill({contentType:"text/html",body:"<body></body>"}));
  await page.goto("http://localhost/");
  await page.addScriptTag({content:source});
  return async () => page.close();
});
const button = name => page.getByRole("button",{name,exact:true});
const dialog = () => page.getByRole("dialog");
const changes = () => page.evaluate(()=>window.changes);
const focused = locator => locator.evaluate(el=>el===document.activeElement);

test("bulk changes validate, retain selection on failure and submit only visible records", async () => {
  await page.getByLabel("Select all visible records").check();
  await page.getByLabel("Search Control",{exact:true}).fill("Alpha");
  await button("Set cadence").click();
  const input = dialog().getByRole("textbox");
  expect(await focused(input)).toBe(true);
  await input.fill("0");
  await button("Apply changes").click();
  expect(await dialog().getByRole("alert").innerText()).toContain("9999");
  expect(await changes()).toEqual([]);
  await page.evaluate(()=>window.fail=true);
  await input.fill("14");
  await button("Apply changes").click();
  expect(await dialog().getByRole("alert").innerText()).toContain("Could not apply");
  await page.evaluate(()=>window.fail=false);
  await button("Apply changes").click();
  await dialog().waitFor({state:"hidden"});
  expect(await changes()).toEqual([{ids:["b"],value:"14"}]);
  expect(bulkChanges("controls",{"Cadence days":(await changes())[0].value})).toEqual({"Cadence days":"14"});
});

test("saved views trap focus, restore the opener and require confirmation to delete", async () => {
  await button("Save view").click();
  await button("Close").focus();
  await page.keyboard.press("Shift+Tab");
  expect(await focused(dialog().getByRole("button",{name:"Save view"}))).toBe(true);
  await page.keyboard.press("Tab");
  expect(await focused(button("Close"))).toBe(true);
  await page.keyboard.press("Escape");
  await dialog().waitFor({state:"hidden"});
  expect(await focused(button("Save view"))).toBe(true);
  await page.getByLabel("Search Control",{exact:true}).fill("Zulu");
  await button("Save view").click();
  await dialog().getByRole("textbox").fill("  Weekly  ");
  await page.keyboard.press("Enter");
  await button("Delete view").click();
  await button("Cancel").click();
  expect(await page.getByLabel("Saved views").inputValue()).toBe("Weekly");
  expect(await page.evaluate(()=>localStorage.getItem("cisokit.views.home.v1"))).toContain("q=Zulu");
  await button("Delete view").click();
  await dialog().getByRole("button",{name:"Delete view"}).click();
  expect(await page.getByLabel("Saved views").inputValue()).toBe("");
});

test("secondary tables sort, filter, change density and open a keyboard-accessible drawer", async () => {
  const table = page.getByRole("table",{name:"Check results"});
  await table.getByRole("button",{name:"Check",exact:true}).click();
  expect(await table.locator("tbody tr").first().innerText()).toContain("Alpha");
  await page.getByLabel("Filter by Result").selectOption("Passed");
  expect(await table.locator("tbody tr").count()).toBe(1);
  await button("Compact rows").nth(1).click();
  expect(await table.getAttribute("class")).toContain("!p-1");
  await button("Program: Zulu").press("Enter");
  expect(await dialog().innerText()).toContain("Zulu detail");
  await page.keyboard.press("Escape");
  await dialog().waitFor({state:"hidden"});
  expect(await focused(button("Program: Zulu"))).toBe(true);
  await button("Show data table").click();
  expect(await page.getByRole("table",{name:"Outcomes details"}).innerText()).toContain("50.0%");
});

test("invitation revocation runs only after confirmation", async () => {
  const trigger = page.getByRole("button",{name:/Revoke access for/});
  await trigger.click();
  await button("Cancel").click();
  expect(await changes()).toEqual([]);
  await trigger.click();
  await dialog().getByRole("button",{name:"Revoke access"}).click();
  expect(await changes()).toEqual(["one"]);
});
