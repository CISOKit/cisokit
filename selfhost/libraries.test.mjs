import { it, expect } from "vitest";
import { libraries, validateLibrary } from "./libraries.mjs";

it("validates every reference and rejects duplicates and unknown requirements", () => {
  for (const library of libraries) {
    expect(() => validateLibrary(library)).not.toThrow();
    expect(library.links.length).toBeGreaterThan(1);
    for (const extra of [library.links[0], {ref:"new", baseline:["unknown"]}])
      expect(() => validateLibrary({...library, links:[...library.links,extra]})).toThrow();
  }
});
