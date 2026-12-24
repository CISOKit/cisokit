import { expect, it } from "vitest";
import { requestIndex, indexMarker, recordIndex, searchable, recordTerms, queryTerms } from "./search.mjs";
import { routes, sections } from "./model.mjs";

it("indexes approved choices and ignores arbitrary status text", () => {
  const key = Buffer.alloc(32);
  const terms = recordTerms(key, "vendors", {Tier:"Critical", Status:"private"});
  expect(terms).toEqual(expect.arrayContaining([...indexMarker(key), ...queryTerms(key, ["critical", "vendors"])]));
  expect(terms).not.toContain(queryTerms(key, ["private"])[0]);
  expect(requestIndex([{id:"a", title:"Review", Response:"private"}], "private")).toEqual([]);
});

it("indexes every staff section except incoming access requests", async () => {
  const key = Buffer.alloc(32);
  for (const kind of Object.keys(sections).filter(k => k !== "trust-requests")) {
    const data = {title:"Quarterly check", Statement:"private", Response:"private"};
    const terms = recordTerms(key,kind,data);
    expect(terms).toContain(queryTerms(key,["quart"])[0]);
    expect(terms).not.toContain(queryTerms(key,["private"])[0]);
    expect(await recordIndex({search:async()=>[{kind,id:"a",data}]},"quart"))
      .toEqual([{title:data.title,section:sections[kind][0],href:"/"+kind+"#a"}]);
  }
});

it("projects only titles and destinations from the current repository", async () => {
  const results = await recordIndex({ search: async () => [
    { kind: "controls", id: "a", data: { title: "Account review", Owner: "restricted" } },
    { kind: "controls", id: "b", data: { title: "Unrelated" } },
  ]}, "acc rev");
  expect(results).toEqual([{ title: "Account review", section: "Controls", href: "/controls#a" }]);
  expect(searchable.every(k => routes.includes(k))).toBe(true);
  for (const k of ["invites", "Users", "events", "history", "trust-requests", "Groups"])
    expect(searchable).not.toContain(k);
});

it("isolates search prefixes by key and excludes body and contact fields", () => {
  const key = Buffer.alloc(32);
  const terms = recordTerms(key, "vendors", { title: "Backup", Owner: "Ops", "Contact email": "private", Questionnaire: "details" });
  expect(terms).toEqual(expect.arrayContaining(queryTerms(key, ["back", "ops"])));
  for (const word of ["private", "details", "former"])
    expect(terms).not.toContain(queryTerms(key, [word])[0]);
  expect(terms).not.toContain("backup");
  expect(terms).not.toContain(queryTerms(Buffer.alloc(32, 1), ["back"])[0]);
  expect(recordTerms(key, "events", { title: "Backup" })).toEqual([]);
});

it("rechecks long prefixes and drops the old title after an edit", async () => {
  const data = { title: "Quarterly review", Owner: "Operations" };
  const db = { search: async () => [{ kind: "controls", id: "a", data }] };
  expect(await recordIndex(db, "QUART oper")).toHaveLength(1);
  data.title = "Authorization review";
  expect(await recordIndex(db, "quart")).toEqual([]);
  expect(await recordIndex(db, "authorization")).toHaveLength(1);
  expect(await recordIndex(db, "authorizations")).toEqual([]);
  const terms = recordTerms(Buffer.alloc(32), "controls", data);
  expect(terms).not.toContain(queryTerms(Buffer.alloc(32), ["quart"])[0]);
});

it("skips empty queries and returns at most five navigation links", async () => {
  const db = { search: async () => Array.from({ length: 8 }, (_, i) => ({
    kind: "risks", id: String(i), data: { title: "Review " + i },
  })) };
  expect(await recordIndex(db, "  ! ")).toEqual([]);
  expect(await recordIndex(db, "review")).toHaveLength(5);
});
