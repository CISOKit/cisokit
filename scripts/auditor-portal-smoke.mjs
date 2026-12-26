/**
 * Run with node scripts/auditor-portal-smoke.mjs after building the workspace.
 * Chromium reads the local bundle and intercepted fixtures without a server.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
  const page = await browser.newPage({serviceWorkers:"block"});
  page.setDefaultTimeout(4000);
  const writes = [], errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const file = {Audit:"one",file:true,canAccept:true,Status:"Responded",evidenceDigest:"a".repeat(64),Response:"Private response"};
  const rows = [{...file,id:"a",title:"Alpha"},{...file,id:"b",title:"Beta"},
    {Audit:"one",id:"c",title:"=Gamma",Status:"Open"},{...file,Audit:"two",id:"d",title:"Other period"}];
  let failRefresh = false;
  await page.route("**/*", async route => {
    const request = route.request();
    const {pathname,origin} = new URL(request.url());
    if (origin !== "https://portal.invalid") return route.abort();
    if (pathname === "/auditor") return route.fulfill({path:"dist-selfhost/index.html"});
    if (pathname.startsWith("/assets/")) return route.fulfill({path:"dist-selfhost"+pathname});
    if (pathname === "/api/config") return route.fulfill({json:{role:"auditor",setup:true}});
    if (pathname === "/api/engagements") return route.fulfill({json:[{id:"one",title:"Payroll",scope:"X".repeat(100),samples:[]}]});
    if (pathname === "/api/data/auditor") return route.fulfill(failRefresh ? {status:503} : {json:rows});
    if (pathname === "/api/auditor/a/file") return route.fulfill({body:"<script>throw Error()</script>"});
    const match = pathname.match(/^\/api\/auditor\/([ab])\/(return|accept|comment)$/);
    if (!match) return route.abort();
    const [,id,action] = match;
    writes.push([id,action,request.postDataJSON()]);
    const [row] = rows.splice(rows.findIndex(r => r.id === id),1);
    if (action !== "comment") row.Status = action === "return" ? "Returned" : "Accepted";
    rows.unshift(row);
    return route.fulfill({json:{ok:true}});
  });
  await page.goto("https://portal.invalid/auditor");
  const button = name => page.getByRole("button",{name,exact:true});
  const heading = page.locator("main h2");
  const editor = page.locator("textarea");
  await button("Next").waitFor();
  for (const width of [1280,320]) {
    await page.setViewportSize({width,height:800});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  }
  await button("Preview as text").click();
  await page.getByText("<script>throw Error()</script>",{exact:true}).waitFor();
  await button("Next").click();
  assert.equal(await heading.textContent(),"Beta");
  assert.ok(await heading.evaluate(el=>el===document.activeElement));
  await editor.fill("Check the period");
  await button("Add comment").click();
  await page.getByText("Comment added.").waitFor();
  assert.deepEqual(writes.shift(),["b","comment",{message:"Check the period"}]);
  assert.equal(await heading.textContent(),"Beta");
  assert.equal(await button("Next").isDisabled(),true);
  await editor.fill("Need dates");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await heading.textContent(),"Beta");
  await button("Previous").click();
  await page.keyboard.press("Shift+ArrowRight");
  assert.equal(await heading.textContent(),"Alpha");
  await page.keyboard.press("ArrowRight");
  assert.equal(await editor.inputValue(),"Need dates");
  await button("Return with reason").click();
  await page.getByRole("heading",{name:"Alpha"}).waitFor();
  assert.deepEqual(writes,[["b","return",{reason:"Need dates"}]]);
  await button("Return with reason").click();
  await page.getByRole("alert").waitFor();
  assert.equal(writes.length,1);
  assert.ok(await editor.evaluate(el=>el===document.activeElement));
  await button("Accept evidence").click();
  await page.getByText("No requests need your review.").waitFor();
  assert.equal(writes[1][0],"a");
  await button("Show all requests").click();
  await button("Returned 1").click();
  assert.equal(await button("Returned 1").getAttribute("aria-pressed"),"true");
  assert.equal(await heading.textContent(),"Beta");
  await button("All 3").click();
  await page.getByRole("searchbox").fill("Beta");
  assert.equal(await heading.textContent(),"Beta");
  const download = page.waitForEvent("download");
  await button("Download PBC CSV").click();
  const csv = await readFile(await (await download).path(),"utf8");
  assert.match(csv,/Alpha,Accepted/);
  assert.match(csv,/Beta,Returned/);
  assert.ok(csv.includes("'=Gamma"));
  assert.doesNotMatch(csv,/Other period|Private response|Need dates/);
  await page.emulateMedia({media:"print"});
  const print = await page.locator("body").innerText();
  assert.match(print,/Alpha/);
  assert.match(print,/Gamma/);
  assert.doesNotMatch(print,/Other period|Private response|Discussion/);
  await page.emulateMedia({media:"screen"});
  await editor.fill("Follow up");
  failRefresh = true;
  await button("Add comment").click();
  await page.getByText(/Review saved\. Reload/).waitFor();
  assert.equal(await editor.count(),0);
  assert.deepEqual(errors,[]);
  console.log("Auditor browser checks passed");
} finally {
  await browser.close();
}
