import { expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EvidenceVault } from "../src/selfhost/pages/Evidence";
import { seal } from "./crypto.mjs";

it("shows upload, selection and revision controls only to evidence managers", () => {
  const rows = [{id:randomUUID(),title:"Locked report",locked:true}];
  const render = writable => renderToStaticMarkup(createElement(EvidenceVault, {
    rows, controls:[], versions:[], audits:[], writable,
  }));
  const manager = render(true), reader = render(false);
  expect(reader).toContain("Locked report");
  for (const label of ["Browse files","Select all visible records","Upload new version",">Edit<",">Delete<"]) {
    expect(manager).toContain(label);
    expect(reader).not.toContain(label);
  }
  expect(manager).toContain("multiple");
});

it("locks encrypted evidence with its timestamp and scopes deletion to tenant, kind and id", async () => {
  const tenant = randomUUID(), id = randomUUID(), key = randomBytes(32), updated = new Date();
  vi.stubEnv("TENANT_ID",tenant);
  vi.stubEnv("DATABASE_URL","postgres://localhost/unused");
  try {
    const {repository} = await import("./db.mjs");
    const ciphertext = seal(key,[tenant,"evidence-vault",id,1],JSON.stringify({title:"Report"}));
    const query = vi.fn(async () => ({rows:[{version:1,ciphertext,updated}]}));
    const store = repository({key,keys:new Map([[1,key]]),version:1},fn => fn({query}));
    expect(await store.lockRecord("evidence-vault",id,true)).toEqual({id,title:"Report",updated});
    await store.removeRecord("evidence-vault",id);
    expect(query).toHaveBeenLastCalledWith("DELETE FROM records WHERE tenant=$1 AND kind=$2 AND id=$3",[tenant,"evidence-vault",id]);
  } finally {
    vi.unstubAllEnvs();
  }
});
