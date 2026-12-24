// Pure helpers for the Framework Picker, kept free of browser and API imports so they test in Node.

export const FRAMEWORK_CATEGORIES = ["Core Security", "Privacy & AI", "Financial & Payments", "Healthcare",
  "Federal & Defense", "Cloud & AppSec", "European & Regulatory", "Starter"] as const;
export type FrameworkCategory = typeof FRAMEWORK_CATEGORIES[number];

export interface FrameworkSummary {
  id: string;
  name: string;
  shortName: string;
  version: string;
  category: FrameworkCategory;
  description: string;
  requirementCount: number;
  controlCount: number;
  domains: { name: string; requirementCount: number }[];
  recommended: boolean;
  loaded: boolean;
}

/** Lower case text a search query is matched against. */
export function frameworkSearchText(f: FrameworkSummary) {
  return [f.name, f.shortName, f.version, f.category, f.description, f.id.replace(/_/g, " "), ...f.domains.map((d) => d.name)]
    .join(" ").toLowerCase();
}

/** Frameworks that match a search query and category, recommended first, then catalog order. */
export function filterFrameworks(catalog: FrameworkSummary[], query: string, category: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return catalog
    .map((f, index) => ({ f, index }))
    .filter(({ f }) => (!category || f.category === category) && words.every((w) => frameworkSearchText(f).includes(w)))
    .sort((a, b) => Number(b.f.recommended) - Number(a.f.recommended) || a.index - b.index)
    .map(({ f }) => f);
}
