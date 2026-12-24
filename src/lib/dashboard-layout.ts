/**
 * Overview widget layout: order and visibility of each widget, saved per person.
 *
 * The server accepts `{ version: 1, widgets: [{ id, visible }] }` under 4 KB at
 * GET and PUT /api/preferences/overview-layout. This module keeps the layout
 * valid on the client: unknown IDs are dropped, duplicates collapse to the first
 * entry and widgets added in a later release join at their default position.
 */

export const WIDGET_IDS = [
  "kpis",
  "readiness",
  "fix-first",
  "attention",
  "since-last",
  "setup",
  "freshness",
  "coverage",
  "checks",
  "next-steps",
] as const;

export type WidgetId = (typeof WIDGET_IDS)[number];

export interface LayoutEntry {
  id: WidgetId;
  visible: boolean;
}

export interface OverviewLayout {
  version: 1;
  widgets: LayoutEntry[];
}

export const LAYOUT_ENDPOINT = "/api/preferences/overview-layout";
export const LAYOUT_STORAGE_KEY = "cisokit.overview-layout";

export function isWidgetId(value: unknown): value is WidgetId {
  return typeof value === "string" && (WIDGET_IDS as readonly string[]).includes(value);
}

export function defaultLayout(): OverviewLayout {
  return { version: 1, widgets: WIDGET_IDS.map((id) => ({ id, visible: true })) };
}

/**
 * Turns any saved value into a complete, valid layout. Anything unreadable
 * returns the default layout, so a bad saved value never blanks the Overview.
 */
export function normalizeLayout(input: unknown): OverviewLayout {
  const raw =
    input && typeof input === "object" && !Array.isArray(input) && (input as { version?: unknown }).version === 1
      ? (input as { widgets?: unknown }).widgets
      : undefined;
  if (!Array.isArray(raw) || raw.length === 0) return defaultLayout();
  const seen = new Set<WidgetId>();
  const widgets: LayoutEntry[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const { id, visible } = entry as { id?: unknown; visible?: unknown };
    if (!isWidgetId(id) || seen.has(id)) continue;
    seen.add(id);
    widgets.push({ id, visible: visible !== false });
  }
  if (!widgets.length) return defaultLayout();
  // New widgets join after the nearest default neighbour that is already placed.
  WIDGET_IDS.forEach((id, index) => {
    if (seen.has(id)) return;
    const before = WIDGET_IDS.slice(0, index).reverse().find((prior) => seen.has(prior));
    const at = before ? widgets.findIndex((w) => w.id === before) + 1 : 0;
    widgets.splice(at, 0, { id, visible: true });
    seen.add(id);
  });
  return { version: 1, widgets };
}

export function isDefaultLayout(layout: OverviewLayout): boolean {
  const base = defaultLayout().widgets;
  return (
    layout.widgets.length === base.length &&
    layout.widgets.every((w, i) => w.id === base[i].id && w.visible === base[i].visible)
  );
}

export function visibleWidgets(layout: OverviewLayout): WidgetId[] {
  return layout.widgets.filter((w) => w.visible).map((w) => w.id);
}

export function setWidgetVisible(layout: OverviewLayout, id: WidgetId, visible: boolean): OverviewLayout {
  return { version: 1, widgets: layout.widgets.map((w) => (w.id === id ? { ...w, visible } : w)) };
}

/** Moves a widget one step up (-1) or down (+1). Moves past either end change nothing. */
export function moveWidget(layout: OverviewLayout, id: WidgetId, step: -1 | 1): OverviewLayout {
  const from = layout.widgets.findIndex((w) => w.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= layout.widgets.length) return layout;
  return moveWidgetTo(layout, id, to);
}

/**
 * Places a widget at a target index in the final list, for drag and drop.
 * The index is clamped to the list, so a drop past the end lands last.
 */
export function moveWidgetTo(layout: OverviewLayout, id: WidgetId, index: number): OverviewLayout {
  const from = layout.widgets.findIndex((w) => w.id === id);
  if (from < 0) return layout;
  const widgets = layout.widgets.slice();
  const [entry] = widgets.splice(from, 1);
  const to = Math.max(0, Math.min(widgets.length, Math.floor(index)));
  widgets.splice(to, 0, entry);
  return { version: 1, widgets };
}

/**
 * Converts a drop on the gap before row `slot` (0 to length) into the final
 * index for `moveWidgetTo`. Dropping a row into the gap on either side of
 * itself leaves the order unchanged.
 */
export function dropIndex(layout: OverviewLayout, id: WidgetId, slot: number): number {
  const from = layout.widgets.findIndex((w) => w.id === id);
  return from >= 0 && slot > from ? slot - 1 : slot;
}

/** Plain-language position, for the screen reader announcement after a move. */
export function positionLabel(layout: OverviewLayout, id: WidgetId): string {
  const index = layout.widgets.findIndex((w) => w.id === id);
  return "position " + (index + 1) + " of " + layout.widgets.length;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function storage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Layout saved in this browser, or null when there is none or storage is blocked. */
export function readStoredLayout(store: StorageLike | null = storage()): OverviewLayout | null {
  try {
    const text = store?.getItem(LAYOUT_STORAGE_KEY);
    return text ? normalizeLayout(JSON.parse(text)) : null;
  } catch {
    return null;
  }
}

export function writeStoredLayout(layout: OverviewLayout | null, store: StorageLike | null = storage()) {
  try {
    if (layout === null) store?.removeItem(LAYOUT_STORAGE_KEY);
    else store?.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    /* Private browsing can block storage. The layout still applies for this visit. */
  }
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "json">>;

/**
 * Loads the saved layout. The server copy wins when it holds widgets; an empty
 * server copy (nothing saved yet) or a failed request falls back to this browser.
 */
export async function fetchLayout(fetcher: Fetcher = fetch): Promise<OverviewLayout | null> {
  try {
    const response = await fetcher(LAYOUT_ENDPOINT, { credentials: "same-origin" });
    if (!response.ok) return null;
    const body = (await response.json()) as { widgets?: unknown[] } | null;
    return body && Array.isArray(body.widgets) && body.widgets.length ? normalizeLayout(body) : null;
  } catch {
    return null;
  }
}

/** Saves to the server. Returns false when the request fails, so the caller can say so. */
export async function saveLayout(layout: OverviewLayout, fetcher: Fetcher = fetch): Promise<boolean> {
  try {
    const response = await fetcher(LAYOUT_ENDPOINT, {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(normalizeLayout(layout)),
    });
    return response.ok;
  } catch {
    return false;
  }
}
