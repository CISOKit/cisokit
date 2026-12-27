import { expect, it, vi } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { cloudMigration, migrationDownload } from "./cloud-migration.mjs";
import { unlockZip } from "./uplift/cloud-export/envelope.mjs";
import { readZip } from "./audit-pack.mjs";

const sha = data => createHash("sha256").update(data).digest("hex");
const source = sha("synthetic workspace");
function workspace(rows) {
  return {migrationSourceId:() => source, list:async kind => rows[kind] ?? []};
}
const zipOptions = {mode:"zip", confirmUnencrypted:true};

it("reconciles current, historical and audit-pinned bytes without rewriting source records", async () => {
  const current = Buffer.alloc(32769, 7), prior = Buffer.from("earlier upload");
  const rows = {
    "evidence-vault":[{id:"file", object:"new", digest:sha(current), version:2}],
    history:[{id:"h",kind:"evidence-vault",previous:{id:"file",object:"old",digest:sha(prior),version:1}}],
    controls:[{id:"c"}], risks:[{id:"r","Mitigating controls":"c, missing",treatmentAction:"a"}],
    actions:[{id:"a",risk:"r"}], policies:[{id:"p",version:3,"Policy text":"Synthetic draft"}],
    acknowledgements:[{id:"ack",policy:"p",version:2}],
    "evidence-mapping":[{id:"map",Control:"c",Evidence:"file"}],
    audits:[{id:"audit",Control:"c"}],
    auditor:[{id:"request",Audit:"audit",objectId:"old",evidenceDigest:sha(prior),evidenceId:"file"}],
    Users:[{userName:"person@example.test",passwordHash:"omit-me"}],
    invites:[{id:"omit-me"}],
  };
  const original = structuredClone(rows);
  const get = vi.fn(async id => id === "new" ? current : prior);
  const result = await migrationDownload(workspace(rows),get,zipOptions);
  expect(rows).toEqual(original);
  expect(get).toHaveBeenCalledTimes(2);
  expect(result.bytes.includes("omit-me")).toBe(false);
  const entries = readZip(result.bytes);
  expect(entries["evidence/old"]).toEqual(prior);
  expect(sha(entries["evidence/new"])).toBe(sha(current));
  for (const kind of Object.keys(rows).filter(k => !["Users","invites"].includes(k)))
    expect(JSON.parse(entries[`data/${kind}.json`])).toEqual(rows[kind]);
  const manifest = JSON.parse(entries["manifest.json"]);
  expect(manifest).toMatchObject({formatVersion:2,encrypted:false,source:{instanceId:source}});
  const {relationships,attachments,items,totals} = manifest.reconciliation;
  expect(totals).toMatchObject({records:10,roster:1,attachments:2,bytes:prior.length+current.length,unresolved:1,overInlineLimit:1});
  expect(relationships.filter(r => !r.resolved)).toMatchObject([{kind:"risks",targetId:"missing"}]);
  expect(relationships).toEqual(expect.arrayContaining(["policy","risk","treatmentAction","Audit","Evidence","previous.id"].map(field => expect.objectContaining({field,resolved:true}))));
  expect(attachments.find(f => f.id === "old").references).toHaveLength(2);
  expect(items.find(i => i.kind === "actions").sha256).toBe(sha('{"id":"a","risk":"r"}'));
});

it("defaults to no download without valid protection choices and authenticates the encrypted ZIP", async () => {
  const db = workspace({risks:[{id:"r",title:"Synthetic risk description"}]});
  for (const options of [{},{mode:"zip"},{mode:"encrypted",passphrase:"short"},{...zipOptions,passphrase:randomUUID()}])
    await expect(migrationDownload(db,vi.fn(),options)).rejects.toThrow("Invalid export options");
  const passphrase = randomUUID();
  const result = await migrationDownload(db,vi.fn(),{mode:"encrypted",passphrase});
  expect(result.bytes.includes("Synthetic risk description")).toBe(false);
  expect(sha(result.bytes)).toBe(result.sha256);
  const zip = Buffer.from(await unlockZip(result.bytes,passphrase));
  expect(sha(zip)).toBe(result.zipSha256);
  expect(JSON.parse(readZip(zip)["data/risks.json"])[0].id).toBe("r");
  await expect(unlockZip(result.bytes,randomUUID())).rejects.toThrow();
  result.bytes[50] ^= 1;
  await expect(unlockZip(result.bytes,passphrase)).rejects.toThrow();
});

it("rejects unsafe paths before reading storage and fails closed for inconsistent inventories", async () => {
  const get = vi.fn(async () => Buffer.from("x"));
  await expect(cloudMigration(workspace({history:[{previous:{object:"../outside"}}]}),get)).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
  for (const rows of [
    {risks:[{id:"same"},{id:"SAME"}]},
    {history:[{previous:{private_key:"excluded"}}]},
    {"evidence-vault":[{object:"obj",fileSize:2}]},
    {auditor:[{objectId:"obj",evidenceDigest:sha("different")}]},
  ]) await expect(cloudMigration(workspace(rows),get)).rejects.toThrow();
  const rows = {controls:[{id:"c"}],"evidence-vault":[{id:"file",object:"obj"}]};
  await expect(cloudMigration(workspace(rows),async () => {
    rows.controls[0].title = "Concurrent edit";
    return Buffer.from("x");
  })).rejects.toThrow("Workspace changed");
});

