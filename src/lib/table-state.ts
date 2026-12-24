export type Direction = "asc" | "desc";
export type SortValue = string | number | boolean | null | undefined;
export interface TableState {
  q: string;
  status: string;
  filters: Record<string, string>;
  sort: string;
  dir: Direction;
  ids: string[];
  view: string;
}

export function readTableState(search = ""): TableState {
  const params = new URLSearchParams(search);
  const get = (key: string) => params.get(key) || "";
  const filters = Object.fromEntries([...params].filter(([key, value]) => key.startsWith("f.") && key.length > 2 && value)
    .map(([key, value]) => [key.slice(2), value]));
  return {
    q: get("q"), status: get("status"), filters, sort: get("sort"),
    dir: get("dir") === "desc" ? "desc" : "asc",
    ids: [...new Set(get("ids").split(",").map(id => id.trim()).filter(Boolean))],
    view: get("view"),
  };
}

export function tableSearch(state: TableState, search = "") {
  const params = new URLSearchParams(search);
  for (const key of [...params.keys()]) {
    if (key.startsWith("f.") || ["q", "status", "sort", "dir", "ids", "view"].includes(key)) params.delete(key);
  }
  const { q, status, sort, dir, ids, view, filters } = state;
  for (const [key, value] of Object.entries({ q, status, sort, dir: sort && dir, ids: ids.join(","), view })) {
    if (value) params.set(key, value);
  }
  for (const [label, value] of Object.entries(filters)) if (value) params.set("f." + label, value);
  return params.toString();
}

export function nextSort(state: Pick<TableState, "sort" | "dir">, sort: string) {
  const dir: Direction = state.sort === sort && state.dir === "asc" ? "desc" : "asc";
  return { sort, dir };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortRows<T>(rows: T[], value: ((row: T) => SortValue) | undefined, dir: Direction) {
  if (!value) return rows;
  return rows.slice().sort((a, b) => {
    const x = value(a), y = value(b);
    const missing = (v: SortValue) => v == null || v === "";
    if (missing(x) || missing(y)) return Number(missing(x)) - Number(missing(y));
    const order = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
    return dir === "asc" ? order : -order;
  });
}

export function dueBucket(date: unknown, today = new Date().toISOString().slice(0, 10)) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(date)) return "unset";
  const day = date.slice(0, 10);
  return day < today ? "overdue" : day === today ? "today" : "upcoming";
}
