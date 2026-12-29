/**
 * Sidebar sections. Keys are routes. A section renders only when at least one of its
 * routes is visible to the signed-in role, so empty sections never show a heading.
 * Server code decides access; this only arranges what the role can already open.
 */
export interface NavGroup {
  /** Visible, muted uppercase heading. */
  label: string;
  /** Stable id for aria-labelledby. */
  id: string;
  keys: string[];
}

export const NAV_GROUPS: NavGroup[] = [
  { label: "Workspace", id: "nav-workspace", keys: ["sample", "overview", "my-items", "setup"] },
  { label: "Compliance", id: "nav-compliance", keys: ["controls", "control-crosswalk", "evidence-vault", "evidence-mapping", "owner-evidence", "policies"] },
  { label: "Risk & Audits", id: "nav-risk-audits", keys: ["risks", "vendors", "actions", "tabletop", "audits", "auditor", "access"] },
  { label: "Reporting & Trust", id: "nav-reporting-trust", keys: ["board-reports", "trust"] },
  { label: "Settings & Tools", id: "nav-settings-tools", keys: ["assets", "people", "integrations", "help", "system"] },
];

/** Every route the sidebar can place. Anything else falls into the last section so a new page never drops out of the menu. */
export const NAV_KEYS = new Set(NAV_GROUPS.flatMap((g) => g.keys));

/**
 * Group the routes a role can open. `available` maps a section key to the routes to render
 * (for example the Trust Center key resolves to the staff or the public page). `extra` lists
 * visible routes that are not in any section; they join the last section.
 */
export function groupNavigation(available: (key: string) => string[], extra: string[] = []): { group: NavGroup; items: string[] }[] {
  const last = NAV_GROUPS.length - 1;
  return NAV_GROUPS.map((group, index) => {
    const items = group.keys.flatMap(available);
    if (index === last) for (const key of extra) if (!NAV_KEYS.has(key) && !items.includes(key)) items.push(key);
    return { group, items };
  }).filter((entry) => entry.items.length > 0);
}
