/** Shared staff framework state. Server permissions govern imports and mappings. */
// Loaded framework packs, shared by the picker, Overview, Controls and Crosswalk. One fetch
// serves every component on the page, and a load refreshes them all in place.
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, sample } from "../api";

import type { FrameworkSummary } from "./framework-filter";
export { FRAMEWORK_CATEGORIES, type FrameworkCategory, type FrameworkSummary } from "./framework-filter";
export type RequirementStatus = "Covered" | "Partial" | "Gap";
export interface FrameworkRequirement {
  id?: string;
  code: string;
  title: string;
  summary?: string;
  domain: string;
  status: RequirementStatus;
  /** Control record ids that satisfy this requirement. */
  controls: string[];
}
export interface LoadedFramework extends Omit<FrameworkSummary, "category"> {
  category: FrameworkSummary["category"] | "Custom";
  custom?: boolean;
  mappedRequirements: number;
  readyControls: number;
  totals: Record<RequirementStatus, number>;
  readiness: number;
  requirements: FrameworkRequirement[];
}
export interface ControlMapping {
  frameworkId: string;
  frameworkName: string;
  requirementCode: string;
  requirementTitle: string;
}
export interface FrameworkControl {
  id: string;
  key: string | null;
  title: string;
  domain: string | null;
  status: string;
  testResult: string;
  ready: boolean;
  reason: string;
  frameworks: string[];
  requirements: ControlMapping[];
}
export interface FrameworkState {
  loadedFrameworks: LoadedFramework[];
  frameworkCatalog: FrameworkSummary[];
  controls: FrameworkControl[];
  totals: { controls: number; requirements: number };
}
export interface LoadResult {
  loadedFrameworks: string[];
  addedControls: number;
  addedRequirements: number;
  totalControls: number;
  totalRequirements: number;
  sharedControlLinks: number;
}

type Snapshot = { state: FrameworkState | null; error: boolean; loading: boolean };
let snapshot: Snapshot = { state: null, error: false, loading: false };
let started = false;
const listeners = new Set<() => void>();
const publish = (next: Partial<Snapshot>) => {
  snapshot = { ...snapshot, ...next };
  listeners.forEach((fn) => fn());
};

/** Reads framework state again. The sample workspace has no framework packs. */
export async function refreshFrameworks() {
  if (sample) return publish({ error: true });
  publish({ loading: true });
  try {
    publish({ state: await api<FrameworkState>("frameworks/state"), error: false, loading: false });
  } catch {
    publish({ error: true, loading: false });
  }
}

/** Framework state for the signed in staff member, or null while loading or when it cannot be read. */
export function useFrameworkState(enabled = true) {
  const current = useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => snapshot,
    () => snapshot,
  );
  useEffect(() => {
    if (enabled && !started) {
      started = true;
      void refreshFrameworks();
    }
  }, [enabled]);
  return current;
}

/** Loads frameworks on the server, then refreshes framework state and the lists on the page. */
export async function loadFrameworks(ids: string[]) {
  const result = await api<LoadResult>("frameworks/load", { frameworks: ids });
  await refreshFrameworks();
  window.dispatchEvent(new CustomEvent("cisokit:records-changed"));
  return result;
}

/** Standard frameworks only. Essentials is the starter set, not a framework to filter by. */
export const formalFrameworks = (state: FrameworkState | null) =>
  (state?.loadedFrameworks ?? []).filter((f) => f.category !== "Starter");

/** Framework short names mapped to each control record id. */
export function frameworksByControl(state: FrameworkState | null) {
  const names = new Map((state?.loadedFrameworks ?? []).map((f) => [f.id, f.shortName]));
  const map = new Map<string, string[]>();
  for (const c of state?.controls ?? []) map.set(c.id, c.frameworks.map((id) => names.get(id) ?? id));
  return map;
}

/** Selected framework from `#pack=<id>` or `?pack=<id>`. Hash links keep the route plain for link checks. */
export function packFromLocation(): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.hash.slice(1)).get("pack") || new URLSearchParams(window.location.search).get("pack") || "";
}
export const packHref = (base: string, id: string) => base + (id ? "#pack=" + encodeURIComponent(id) : "");

/** Selected framework kept in the URL hash, so Back, refresh and sharing keep the view. */
export function usePackParam(): [string, (id: string) => void] {
  const [value, setValue] = useState(packFromLocation);
  useEffect(() => {
    const sync = () => setValue(packFromLocation());
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);
  const change = (id: string) => {
    const url = new URL(window.location.href);
    url.searchParams.delete("pack");
    const hash = new URLSearchParams(url.hash.slice(1));
    if (id) hash.set("pack", id);
    else hash.delete("pack");
    url.hash = hash.toString();
    history.replaceState(history.state, "", url);
    setValue(id);
  };
  return [value, change];
}

export const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);
