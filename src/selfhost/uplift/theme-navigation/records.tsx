import { useEffect, useState } from "react";
import { readTableState, tableSearch } from "@/lib/table-state";

export function fragmentId(hash: string) {
  if (!hash.startsWith("#") || hash.includes("=")) return "";
  try { return decodeURIComponent(hash.slice(1)); } catch { return ""; }
}

export function recordUrl(href: string, id: string, previous = "") {
  const url = new URL(href);
  if (previous && fragmentId(url.hash) === previous) url.hash = "";
  if (id) url.searchParams.set("record", id);
  else url.searchParams.delete("record");
  return url;
}

export function linkedRecord(search: string) {
  return new URLSearchParams(search).get("record") || "";
}

// Search, status, column filters, selections and saved views can hide a linked
// record. Sorting never hides one, so it is kept.
export function hasTableFilters(search: string) {
  const { q, status, filters, ids, view } = readTableState(search);
  return !!(q || status || view || ids.length || Object.keys(filters).length);
}

export function clearTableFilters(href: string) {
  const url = new URL(href);
  const { sort, dir } = readTableState(url.search);
  url.search = tableSearch({ ...readTableState(""), sort, dir }, url.search);
  return url;
}

/** A rendered record row as seen by the link controller. */
export interface LinkedRow { open: boolean; toggle(): void; reveal(): void }
export interface LinkHost {
  location: { href: string; search: string; hash: string };
  history: { state: unknown; pushState(state: unknown, unused: string, url: URL): void; replaceState(state: unknown, unused: string, url: URL): void };
}
export interface LinkState { target: string; missing: boolean; filtered: boolean }

/**
 * Keeps ?record=<id> in step with the expanded row of the primary record list.
 * Opening a row adds a history entry, closing it replaces the entry, and Back
 * or Forward reopens the row the URL names. Route, filters, sort and any
 * drawer parameters are preserved because only the record parameter changes.
 */
export function createRecordLinks(host: LinkHost, find: (id: string) => LinkedRow | undefined, notify: (state: LinkState) => void) {
  let target = linkedRecord(host.location.search);
  let applied = "";
  let ready = false;
  let internal = false;
  let last = "";

  function report(missing: boolean) {
    const state = { target, missing, filtered: missing && hasTableFilters(host.location.search) };
    const key = JSON.stringify(state);
    if (key !== last) { last = key; notify(state); }
  }
  function press(row: LinkedRow) {
    internal = true;
    try { row.toggle(); } finally { internal = false; }
  }
  function sync(isReady = ready) {
    ready = isReady;
    if (!target) return report(false);
    const row = find(target);
    if (!row) return report(ready);
    if (applied !== target) {
      if (!row.open) press(row);
      row.reveal();
      applied = target;
    }
    report(false);
  }
  function navigated() {
    const previous = target;
    target = linkedRecord(host.location.search);
    if (previous && previous !== target) {
      const row = find(previous);
      if (row?.open) press(row);
    }
    applied = "";
    sync();
  }
  function clicked(id: string, wasOpen: boolean) {
    if (internal || !id) return;
    const { href } = host.location;
    if (!wasOpen) {
      host.history.pushState(host.history.state, "", recordUrl(href, id, target));
      target = applied = id;
    } else if (id === target) {
      host.history.replaceState(host.history.state, "", recordUrl(href, "", id));
      target = applied = "";
    } else if (fragmentId(host.location.hash) === id) {
      host.history.replaceState(host.history.state, "", recordUrl(href, target, id));
    }
    report(false);
  }
  return { sync, navigated, clicked, get target() { return target; } };
}

function primaryList(root: ParentNode) {
  return root.querySelector<HTMLElement>("[data-record-list]");
}

function domRow(list: HTMLElement | null, id: string): LinkedRow | undefined {
  const body = Array.from(list?.querySelectorAll<HTMLElement>("tbody[data-record]") ?? []).find(item => item.dataset.record === id);
  const button = body?.querySelector<HTMLButtonElement>("button[aria-expanded]");
  if (!body || !button) return undefined;
  return {
    open: button.getAttribute("aria-expanded") === "true",
    toggle: () => button.click(),
    reveal: () => requestAnimationFrame(() => body.querySelector("tr")?.scrollIntoView?.({ block: "nearest", inline: "nearest" })),
  };
}

/** Wires record links into the workspace page and shows a notice for unavailable links. */
export function RecordLinks({ ready, rootId = "workspace-content" }: { ready: boolean; rootId?: string }) {
  const [state, setState] = useState<LinkState>({ target: "", missing: false, filtered: false });
  const [links, setLinks] = useState<ReturnType<typeof createRecordLinks>>();
  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root) return;
    const controller = createRecordLinks(window, id => domRow(primaryList(root), id), setState);
    setLinks(controller);
    function click(event: MouseEvent) {
      const button = (event.target as Element | null)?.closest?.("button[aria-expanded]");
      const body = button?.closest<HTMLElement>("tbody[data-record]");
      if (!button || !body || body.closest("[data-record-list]") !== primaryList(root!)) return;
      controller.clicked(body.dataset.record || "", button.getAttribute("aria-expanded") === "true");
    }
    const observer = new MutationObserver(() => controller.sync());
    observer.observe(root, { childList: true, subtree: true });
    const navigated = () => controller.navigated();
    // Capture runs before the table toggles, so the pre-click state is read.
    root.addEventListener("click", click, true);
    window.addEventListener("popstate", navigated);
    return () => {
      observer.disconnect();
      root.removeEventListener("click", click, true);
      window.removeEventListener("popstate", navigated);
    };
  }, [rootId]);
  useEffect(() => { links?.sync(ready); }, [links, ready]);
  if (!state.missing) return null;
  return <p role="status" className="record-link-notice">The linked record is unavailable in this view.
    {state.filtered && <> <button type="button" onClick={() => {
      history.replaceState(history.state, "", clearTableFilters(location.href));
      // Tables restore their filters from the URL on popstate.
      window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
    }}>Clear filters</button></>}
  </p>;
}
