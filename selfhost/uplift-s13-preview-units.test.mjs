import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { inspectPreview, decodeNames } from "./uplift/evidence-preview/preview.mjs";
import { freshnessBasis, inventoryFields, lineageIds, previewKindFor, summarizeInventory } from "./uplift/evidence-preview/inventory.mjs";
import { fileDeadlines } from "./coverage.mjs";

const DAY = 86400000;
const pdf = (...bodies) => Buffer.concat([Buffer.from("%PDF-1.7\n"),
  ...bodies.flatMap((b,i) => [Buffer.from((i+1)+" 0 obj\n"), Buffer.isBuffer(b) ? b : Buffer.from(b,"latin1"), Buffer.from("\nendobj\n")]),
  Buffer.from("trailer\n<< /Root 1 0 R >>\n%%EOF\n")]);
const stream = (dict, data) => Buffer.concat([Buffer.from(dict+"\nstream\n"), data, Buffer.from("\nendstream")]);
const page = "<< /Type /Page /MediaBox [0 0 10 10] >>";

it("detects active PDF content through name escapes, compression and nested stream dictionaries",()=>{
  expect(decodeNames("/J#61vaScript /A#41")).toBe("/JavaScript /AA");
  expect(inspectPreview(pdf(page,page))).toMatchObject({ok:true,kind:"pdf",pages:2});
  for (const body of ["<< /S /JavaScript /JS (x) >>","<< /Type /Annot /AA << >> >>","<< /S /Launch /F (calc) >>",
    "<< /EmbeddedFiles 4 0 R >>","<< /XFA 7 0 R >>","<< /S /SubmitForm >>","<< /S /J#61vaScript >>"])
    expect(inspectPreview(pdf(page,body)),body).toMatchObject({ok:false,reason:"active-content"});
  // Names that only share a prefix stay allowed.
  expect(inspectPreview(pdf(page,"<< /JSONData 1 /AAPL 2 /Launcher 3 >>")).ok).toBe(true);
  const hidden = deflateSync(Buffer.from("<< /OpenAction << /S /JavaScript >> >>"));
  expect(inspectPreview(pdf(page,stream("<< /Type /ObjStm /DecodeParms << /Columns 4 >> /Filter /FlateDecode >>",hidden))))
    .toMatchObject({ok:false,reason:"active-content"});
  expect(inspectPreview(pdf(page,stream("<< /Filter /FlateDecode >>",deflateSync(Buffer.from("BT /F1 12 Tf (Hello) Tj ET"))))).ok).toBe(true);
  expect(inspectPreview(pdf(page,stream("<< /Type /ObjStm /Filter /LZWDecode >>",Buffer.from("opaque")))))
    .toMatchObject({ok:false,reason:"uninspectable"});
  expect(inspectPreview(pdf(page,stream("<< /Type /ObjStm /Filter [/ASCIIHexDecode /FlateDecode] >>",Buffer.from("00")))))
    .toMatchObject({ok:false,reason:"uninspectable"});
  expect(inspectPreview(Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\n"))).toMatchObject({ok:false,reason:"invalid"});
});

it("reads raster dimensions and rejects decompression bombs and unknown formats",()=>{
  const png = (w,h) => { const b = Buffer.from("89504e470d0a1a0a0000000d494844520000000000000000080600000000000000","hex"); b.writeUInt32BE(w,16); b.writeUInt32BE(h,20); return b; };
  expect(inspectPreview(png(640,480))).toMatchObject({ok:true,kind:"image",mime:"image/png",width:640,height:480});
  expect(inspectPreview(png(20000,20000))).toMatchObject({ok:false,reason:"dimensions"});
  expect(inspectPreview(png(0,10))).toMatchObject({ok:false,reason:"dimensions"});
  const jpeg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffc0001108000a001403012200021101031101ffd9","hex");
  expect(inspectPreview(jpeg)).toMatchObject({ok:true,mime:"image/jpeg",width:20,height:10});
  const gif = Buffer.concat([Buffer.from("GIF89a"),Buffer.from([3,0,2,0,0,0,0])]);
  expect(inspectPreview(gif)).toMatchObject({ok:true,mime:"image/gif",width:3,height:2});
  const webp = Buffer.alloc(30);
  webp.write("RIFF",0); webp.write("WEBPVP8X",8); webp.writeUIntLE(99,24,3); webp.writeUIntLE(49,27,3);
  expect(inspectPreview(webp)).toMatchObject({ok:true,mime:"image/webp",width:100,height:50});
  for (const bytes of [Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"),Buffer.from("<html><script>1</script>"),Buffer.from("49492a00","hex"),Buffer.alloc(0)])
    expect(inspectPreview(bytes).ok).toBe(false);
});

it("derives the same validity window as coverage for every cadence source",()=>{
  const now = Date.parse("2026-12-01T00:00:00Z");
  const controls = [{id:"c1","Cadence days":"30"},{id:"c2","Cadence days":"7"},{id:"c3"}];
  const mapping = [{Evidence:"e3",Control:"c2"}];
  const evidence = [
    {id:"e1",object:"o",Control:"c1",uploadedAt:"2026-11-20T00:00:00Z"},
    {id:"e2",object:"o",Control:"c1","Cadence days":"5",uploadedAt:"2026-11-29T00:00:00Z"},
    {id:"e3",object:"o",Control:"c1",updated:"2026-11-28T00:00:00Z"},
    {id:"e4",object:"o",uploadedAt:"2026-01-01T00:00:00Z"},
    {id:"e5",object:"o",Control:"c3","Cadence days":"400",uploadedAt:"2026-11-01T00:00:00Z"},
  ];
  const dated = fileDeadlines(evidence,controls,mapping,now);
  const bases = evidence.map(file => freshnessBasis(file,controls,mapping));
  expect(bases.map(b => [b.basis,b.cadenceDays,b.control])).toEqual([
    ["control",30,"c1"],["evidence",5,undefined],["control",7,"c2"],["default",365,undefined],["control",365,"c3"]]);
  dated.forEach((file,i) => expect(Date.parse(file.expiresAt) - Date.parse(bases[i].startedAt)).toBe(bases[i].cadenceDays * DAY));
});

it("marks reviews from earlier versions as outdated and summarizes the inventory",()=>{
  const [a,b,c] = [randomUUID(),randomUUID(),randomUUID()];
  const vault = [{id:a,supersededBy:b,object:"x"},{id:b,supersedesId:a,object:"y",filename:"scan.PDF"},{id:c,object:"z",filename:"notes.txt"}];
  expect(lineageIds(vault,b)).toEqual([a,b]);
  // A broken or cyclic chain cannot loop.
  expect(lineageIds([{id:a,supersedesId:b},{id:b,supersedesId:a}],a)).toHaveLength(2);
  const fields = inventoryFields(vault,[{id:a,decision:"Adequate"}]);
  expect(fields(vault[1])).toMatchObject({reviewState:"Review outdated",previewKind:"pdf"});
  expect(fields({...vault[1],decision:"Reviewed"}).reviewState).toBe("Reviewed");
  expect(fields(vault[2])).toMatchObject({reviewState:"Unreviewed",previewKind:null});
  expect(previewKindFor({object:"o",form:"attestation",filename:"x.png"})).toBeNull();
  expect(previewKindFor({filename:"x.png"})).toBeNull();
  expect(previewKindFor({inline:"true",title:"photo.JPEG"})).toBe("image");
  const now = Date.parse("2026-12-01T00:00:00Z");
  const summary = summarizeInventory([
    {freshness:"Fresh",reviewState:"Adequate",previewKind:"pdf",expiresAt:"2026-12-10T00:00:00Z"},
    {freshness:"Stale",reviewState:"Review outdated",locked:"true"},
    {freshness:"Due soon",reviewState:"Needs changes",expiresAt:"2027-06-01T00:00:00Z"},
    {reviewState:"Unreviewed"},
  ],now);
  expect(summary).toMatchObject({total:4,needsReview:3,previewable:1,locked:1,expiringSoon:1,
    freshness:{Fresh:1,"Due soon":1,Stale:1,Missing:1}});
});

const response = (body, headers = {}, status = 200) => new Response(body, {status, headers});
const pngBytes = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000","hex");

it("validates preview responses in the browser and maps failures to safe fallbacks",async()=>{
  const {loadPreview, PreviewError, previewMessage, previewPath, stepZoom, pdfFragment} = await import("../src/selfhost/uplift/evidence-preview/preview.ts");
  let request;
  const blobs = [];
  const createUrl = blob => { blobs.push(blob); return "blob:test/" + blobs.length; };
  const fetcher = async (url, init) => { request = {url, init}; return response(pngBytes,{"Content-Type":"image/png","X-Preview-Kind":"image","X-Preview-Width":"1","X-Preview-Height":"1"}); };
  const loaded = await loadPreview("abc",{version:2,fetcher,createUrl});
  expect(request.url).toBe("/api/evidence/abc/preview?version=2");
  expect(request.init).toMatchObject({credentials:"same-origin",redirect:"error",cache:"no-store",headers:{"X-CISOKit-Preview":"1"}});
  expect(loaded).toMatchObject({kind:"image",mime:"image/png",url:"blob:test/1",width:1});
  expect(blobs[0].type).toBe("image/png");
  expect(previewPath("a/b")).toBe("/api/evidence/a%2Fb/preview");

  const fail = async (res) => {
    try { await loadPreview("x",{fetcher:async () => res,createUrl}); }
    catch (error) { return error; }
    throw Error("expected failure");
  };
  // A server that mislabels HTML or mismatched bytes never becomes a Blob.
  expect((await fail(response("<html>",{"Content-Type":"text/html","X-Preview-Kind":"image"}))).failure).toBe("unsupported");
  expect((await fail(response("<html>",{"Content-Type":"image/png","X-Preview-Kind":"image"}))).failure).toBe("unsupported");
  expect((await fail(response(pngBytes,{"Content-Type":"application/pdf","X-Preview-Kind":"pdf"}))).failure).toBe("unsupported");
  expect((await fail(response(pngBytes,{"Content-Type":"image/png","X-Preview-Kind":"pdf"}))).failure).toBe("unsupported");
  expect(blobs).toHaveLength(1);
  const blocked = await fail(response(JSON.stringify({reason:"active-content"}),{"Content-Type":"application/json"},415));
  expect(blocked).toBeInstanceOf(PreviewError);
  expect(previewMessage(blocked)).toMatchObject({download:true,message:expect.stringContaining("scripts")});
  expect(previewMessage(await fail(response("",{},409)))).toMatchObject({download:false,message:expect.stringContaining("fingerprint")});
  expect((await fail(response("",{},403))).failure).toBe("denied");
  expect((await fail(response("",{},404))).failure).toBe("missing");
  expect((await loadPreview("x",{fetcher:async () => { throw TypeError("offline"); }}).catch(e => e)).failure).toBe("network");

  expect([stepZoom(1,1),stepZoom(1,-1),stepZoom(4,1),stepZoom(0.25,-1),stepZoom(1.1,-1)]).toEqual([1.25,0.75,4,0.25,1]);
  expect([pdfFragment("fit"),pdfFragment(1.5)]).toEqual(["#view=FitH","#zoom=150"]);
});

it("revokes object URLs on close, including URLs that arrive after the viewer closed",async()=>{
  const {startPreview} = await import("../src/selfhost/uplift/evidence-preview/preview.ts");
  const revoked = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let count = 0;
  const options = (fetcher, onReady = () => {}) => ({fetcher, onReady, onError:() => {},
    createUrl:() => "blob:test/" + ++count, revokeUrl:url => revoked.push(url)});
  const ok = async () => response(pngBytes,{"Content-Type":"image/png","X-Preview-Kind":"image"});

  let ready;
  const disposeOpen = startPreview("a",options(ok,loaded => { ready = loaded; }));
  await new Promise(resolve => setTimeout(resolve,10));
  expect(ready.url).toBe("blob:test/1");
  disposeOpen();
  disposeOpen();
  expect(revoked).toEqual(["blob:test/1"]);

  // Closing during the request: the late URL is revoked and never shown.
  let shown = false;
  const disposeEarly = startPreview("b",options(async () => { await gate; return ok(); },() => { shown = true; }));
  disposeEarly();
  release();
  await new Promise(resolve => setTimeout(resolve,10));
  expect(shown).toBe(false);
  expect(revoked).toEqual(["blob:test/1","blob:test/2"]);
});

it("wires preview, lineage, summary and per-version review state into the vault",{timeout:30000},async()=>{
  const {createElement} = await import("react");
  const {renderToStaticMarkup} = await import("react-dom/server");
  const {EvidenceVault} = await import("../src/selfhost/pages/Evidence");
  const rows = [
    {id:randomUUID(),title:"Firewall export",object:"o1",filename:"rules.pdf",previewKind:"pdf",freshness:"Fresh",reviewState:"Review outdated",revision:"r1"},
    {id:randomUUID(),title:"Badge photo",object:"o2",filename:"badge.png",previewKind:"image",freshness:"Stale",reviewState:"Unreviewed",revision:"r2"},
  ];
  const render = props => renderToStaticMarkup(createElement(EvidenceVault,{rows,controls:[],versions:[],audits:[],...props}));
  const staff = render({downloadable:true,writable:true});
  expect(staff).toContain("Evidence inventory summary");
  expect(staff).toContain("Review outdated");
  expect(staff).toContain("Missing file");
  expect(render({archived:true,downloadable:true})).not.toContain("Evidence inventory summary");

  const {EvidencePreview} = await import("../src/selfhost/uplift/evidence-preview/EvidencePreview.tsx");
  const {EvidenceLineage, freshnessText} = await import("../src/selfhost/uplift/evidence-preview/Lineage.tsx");
  const {ReviewSheet} = await import("../src/selfhost/uplift/evidence-preview/ReviewSheet.tsx");
  const html = element => renderToStaticMarkup(element);
  // Bytes load only after the viewer opens, so the closed state is a single button.
  expect(html(createElement(EvidencePreview,{row:rows[0]}))).toContain("Preview PDF");
  expect(html(createElement(EvidencePreview,{row:rows[1]}))).toContain("Preview image");
  expect(html(createElement(EvidencePreview,{row:{...rows[0],previewKind:""}}))).toBe("");
  const viewer = html(createElement(EvidencePreview,{row:rows[0],defaultOpen:true}));
  for (const label of ["Zoom in","Zoom out","Fit","100%","Download","Close preview","role=\"toolbar\"","aria-live=\"polite\""])
    expect(viewer).toContain(label);
  expect(viewer).not.toContain("<iframe");
  expect(html(createElement(EvidencePreview,{row:rows[0],defaultOpen:true,version:1}))).not.toContain("Download");
  expect(html(createElement(EvidenceLineage,{row:rows[0]}))).toContain("Lineage and review history");

  const review = html(createElement(ReviewSheet,{row:{...rows[0],freshness:"Fresh",freshnessStart:"2026-11-01T00:00:00Z",
    expiresAt:"2026-12-01T00:00:00Z",cadenceDays:"30",freshnessBasis:"evidence"},close:()=>{},refresh:()=>{}}));
  expect(review).toContain("needs its own decision");
  expect(review).toContain("Zoom in");
  expect(review).toContain("Review decisions do not extend this date");
  expect(freshnessText({state:"Missing"})).toMatch(/cannot be fresh/);
});
