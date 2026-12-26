import { requirementTitles, essentialsPack } from "./essentials.mjs";
import { sharedControls, sharedControlKeys } from "./controls.mjs";
import { soc2 } from "./soc2.mjs";
import { nistCsf } from "./nist-csf.mjs";
import { iso27001 } from "./iso27001.mjs";
import { pciDss } from "./pci-dss.mjs";
import { hipaa } from "./hipaa.mjs";
import { nist80053 } from "./nist-800-53.mjs";
import { cisV8 } from "./cis-v8.mjs";
import { csaCcm } from "./csa-ccm.mjs";
import { owaspAsvs } from "./owasp-asvs.mjs";
import { glba } from "./glba.mjs";
import { nydfs500 } from "./nydfs-500.mjs";
import { dora } from "./dora.mjs";
import { nis2 } from "./nis2.mjs";
import { gdpr } from "./gdpr.mjs";
import { ccpaCpra } from "./ccpa-cpra.mjs";
import { iso27701 } from "./iso27701.mjs";
import { iso42001 } from "./iso42001.mjs";
import { euAiAct } from "./eu-ai-act.mjs";
import { nist800171 } from "./nist-800-171.mjs";
import { cmmc2 } from "./cmmc-2.mjs";
import { fedrampModerate } from "./fedramp-moderate.mjs";
import { govramp } from "./govramp.mjs";

// Framework packs. Each requirement links to shared canonical controls, so loading several
// frameworks reuses one control wherever their requirements overlap. To add a framework,
// write one pack module (id, name, shortName, version, category, description, recommended,
// groups) and add it to the `sources` list below.

// Picker categories, in display order.
export const frameworkCategories = ["Core Security", "Privacy & AI", "Financial & Payments", "Healthcare",
  "Federal & Defense", "Cloud & AppSec", "European & Regulatory", "Starter"];
export { sharedControls, additionalControls } from "./controls.mjs";

const controlsByKey = new Map(sharedControls.map(control => [control.key, control]));
for (const control of sharedControls) {
  if (new Set(control.requirements).size !== control.requirements.length) throw Error("Duplicate baseline mapping for " + control.key);
  for (const title of control.requirements) {
    if (!requirementTitles.includes(title)) throw Error("Unknown baseline mapping for " + control.key);
  }
}

// Turns the compact source rows into requirement records and checks every link.
export function normalizePack(source) {
  const requirements = [];
  const seen = new Set();
  for (const [domain, rows] of source.groups) {
    for (const [code, title, summary, links] of rows) {
      if (!code || seen.has(code)) throw Error("Duplicate requirement " + source.id + " " + code);
      seen.add(code);
      const controls = links.split(/\s+/).filter(Boolean).map((k) => "CTL-" + k);
      if (new Set(controls).size !== controls.length) throw Error("Duplicate control link " + source.id + " " + code);
      if (!title || !summary || !controls.length) throw Error("Incomplete requirement " + source.id + " " + code);
      for (const key of controls) if (!sharedControlKeys.has(key)) throw Error("Unknown control " + key);
      const guidance = controls.map(key => {
        const { evidencePrompt, procedure, cadenceDays } = controlsByKey.get(key);
        return { key, evidencePrompt, procedure, cadenceDays };
      });
      requirements.push({ frameworkId: source.id, code, title, summary, domain, controls, guidance });
    }
  }
  const controlKeys = sharedControls.map((c) => c.key).filter((key) => requirements.some((r) => r.controls.includes(key)));
  if (!frameworkCategories.includes(source.category)) throw Error("Unknown category " + source.id + " " + source.category);
  const { groups, ...meta } = source;
  return {
    ...meta,
    domains: groups.map(([domain, rows]) => ({ name: domain, requirementCount: rows.length })),
    requirements,
    controlKeys,
    requirementCount: requirements.length,
    controlCount: controlKeys.length,
  };
}

const sources = [
  essentialsPack, soc2, nistCsf, iso27001, cisV8, pciDss, glba, nydfs500, hipaa, gdpr, ccpaCpra, iso27701, iso42001,
  euAiAct, nist80053, nist800171, cmmc2, fedrampModerate, govramp, csaCcm, owaspAsvs, dora, nis2,
];
export const frameworkPacks = /* @__PURE__ */ sources.map(normalizePack);
export const frameworkIds = /* @__PURE__ */ frameworkPacks.map((p) => p.id);
export const frameworkById = (id) => frameworkPacks.find((p) => p.id === id);

// Public summary of a pack without its requirement rows.
export function frameworkSummary(pack, loaded = false) {
  const { id, name, shortName, version, category, description, recommended, requirementCount, controlCount, domains } = pack;
  return { id, name, shortName, version, category, description, requirementCount, controlCount, domains, recommended, loaded };
}

// Every framework requirement a shared control satisfies, across the given packs.
export function controlMappings(key, packs = frameworkPacks) {
  return packs.flatMap((pack) => pack.requirements.filter((r) => r.controls.includes(key)).map((r) => ({
    frameworkId: pack.id,
    frameworkName: pack.shortName,
    requirementCode: r.code,
    requirementTitle: r.title,
  })));
}

// Union of the shared controls and requirements for a set of frameworks. Controls are
// counted once however many frameworks point at them.
export function frameworkUnion(ids) {
  const packs = ids.map(frameworkById).filter(Boolean);
  const keys = new Set(packs.flatMap((p) => p.controlKeys));
  return {
    packs,
    controls: sharedControls.filter((c) => keys.has(c.key)),
    requirements: packs.flatMap((p) => p.requirements),
    linkCount: packs.reduce((total, p) => total + p.controlKeys.length, 0),
  };
}
