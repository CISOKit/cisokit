import { readTableState, tableSearch, type TableState } from "./table-state";

export interface SavedView { name: string; search: string }
const key = (route: string) => "cisokit.views." + route + ".v1";

export function loadViews(route: string): SavedView[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key(route)) || "[]");
    return Array.isArray(data) ? data.filter(item => item && typeof item.name === "string" && item.name.trim()
      && typeof item.search === "string") : [];
  } catch {
    return [];
  }
}

export function saveView(route: string, name: string, state: TableState | null): SavedView[] | null {
  const views = loadViews(route).filter(view => view.name !== name);
  if (state) views.push({ name, search: tableSearch({ ...state, view: "" }) });
  try {
    localStorage.setItem(key(route), JSON.stringify(views));
    return views;
  } catch {
    return null;
  }
}

export function resolveView(search: string, views: SavedView[]) {
  const state = readTableState(search);
  const view = views.find(item => item.name === state.view);
  if (!view) return state;
  const params = new URLSearchParams(view.search);
  for (const [key, value] of new URLSearchParams(search)) params.set(key, value);
  return readTableState(params.toString());
}
