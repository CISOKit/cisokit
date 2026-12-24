import { expect, it } from "vitest";
import { frictionFor } from "../src/selfhost/friction.ts";
import { routes } from "./model.mjs";

it("selects a single hosting prompt for staff", () => {
  const state = {staff:true,route:"system",failing:false,exportAgeDays:8,keyProvider:"Local file"};
  expect(frictionFor({...state,failing:true})).toBe("health");
  expect(frictionFor({...state,route:"setup",signInFailed:true})).toBe("sso");
  expect(frictionFor({...state,route:"help/glossary"})).toBeNull();
  expect(frictionFor(state)).toBe("backups");
  expect(frictionFor({...state,exportAgeDays:1})).toBe("keys");
  expect(frictionFor({...state,exportAgeDays:0,keyProvider:"AWS KMS"})).toBe("upgrade");
  for (const route of [...routes,"invite","help/upgrade","help/backup","help/identity","help/hardening","help/runbook"]) {
    const prompts = {system:"backups",setup:"sso",hosting:"export","help/upgrade":"upgrade","help/backup":"backups","help/identity":null,"help/hardening":"keys","help/runbook":"health"};
    expect(frictionFor({...state,route})).toBe(prompts[route] ?? null);
    expect(frictionFor({...state,route,staff:false})).toBeNull();
  }
});
