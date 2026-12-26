// CMMC 2.0 Level 2. The 110 practices align one to one with NIST SP 800-171 Rev. 2, so this
// pack reuses those rows and adds the CMMC practice codes. The 17 practices that also form
// Level 1 (basic safeguarding under FAR 52.204-21) carry an L1 code.
// Each row: [code, title, summary, shared control keys].
import { cuiFamilies } from "./nist-800-171.mjs";

export const levelOnePractices = new Set([
  "3.1.1", "3.1.2", "3.1.20", "3.1.22", "3.5.1", "3.5.2", "3.8.3", "3.10.1", "3.10.3",
  "3.10.4", "3.10.5", "3.13.1", "3.13.5", "3.14.1", "3.14.2", "3.14.4", "3.14.5",
]);

export const cmmc2 = {
  id: "cmmc_2",
  name: "Cybersecurity Maturity Model Certification 2.0 Level 2",
  shortName: "CMMC 2.0",
  version: "Level 2 (32 CFR Part 170)",
  description: "Scope the systems that handle controlled unclassified information and review 110 practices in 14 domains. The codes distinguish the 17 practices shared with Level 1.",
  category: "Federal & Defense",
  recommended: false,
  groups: cuiFamilies.map(([abbr, name, rows]) => [
    name + " (" + abbr + ")",
    rows.map(([id, title, summary, links]) => [
      abbr + ".L" + (levelOnePractices.has(id) ? 1 : 2) + "-" + id, title, summary, links,
    ]),
  ]),
};
