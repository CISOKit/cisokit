import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { X } from "lucide-react";

export interface DrawerProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Optional supporting text, announced with the title. */
  description?: ReactNode;
  footer?: ReactNode;
  /** Nesting level. A drawer opened from another drawer uses depth 1, and so on. */
  depth?: number;
  size?: "md" | "lg";
  /** Extra data attributes or test hooks go on the dialog element. */
  className?: string;
}

const FOCUSABLE = [
  "a[href]", "summary", "button:not([disabled])", "input:not([disabled]):not([type=hidden])", "select:not([disabled])",
  "textarea:not([disabled])", "[tabindex]:not([tabindex='-1'])",
].join(",");

/** z-index for a drawer at the given depth. Deeper drawers always sit above shallower ones. */
export function drawerLayer(depth = 0) {
  return 50 + Math.max(0, Math.floor(depth)) * 10;
}

/** Width class for a drawer. Each nested level is slightly narrower so the parent edge stays visible. */
export function drawerWidth(size: "md" | "lg" = "md", depth = 0) {
  const base = size === "lg" ? 720 : 540;
  return Math.max(360, base - Math.max(0, Math.floor(depth)) * 40);
}

function focusables(node: HTMLElement) {
  return [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el =>
    el.closest("dialog") === node && el.tabIndex >= 0 && !el.matches(":disabled") &&
    el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible");
}

// Keep Tab and Shift+Tab inside the active dialog, even with nested drawers.
export function trapDialogFocus(event: KeyboardEvent<HTMLDialogElement>) {
  const node = event.currentTarget;
  if (event.key !== "Tab" || (event.target as Element).closest("dialog") !== node) return;
  const items = focusables(node);
  if (!items.length) {
    event.preventDefault();
    return;
  }
  const first = items[0], last = items[items.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !node.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !node.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

export function Drawer({ open, title, onClose, children, description, footer, depth = 0, size = "md", className = "" }: DrawerProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const detail = useId();
  const outside = useRef(false);
  useEffect(() => {
    const node = ref.current;
    if (!open || !node) return;
    const trigger = document.activeElement;
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    // Native modal dialogs join the top layer in open order, so nested drawers stack correctly.
    if (!node.open) node.showModal();
    const first = node.querySelector<HTMLElement>("input:not([disabled],[type=hidden]),textarea,select") ?? focusables(node)[0];
    first?.focus();
    return () => {
      if (node.open) node.close();
      document.documentElement.style.overflow = overflow;
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [open]);
  if (!open) return null;
  const width = drawerWidth(size, depth);
  return (
    <dialog ref={ref} aria-modal="true" aria-labelledby={heading} aria-describedby={description ? detail : undefined}
      data-drawer-depth={depth}
      style={{ zIndex: drawerLayer(depth), width: width + "px" }}
      className={"fixed inset-y-0 !my-0 !ml-auto !mr-0 h-dvh max-h-[100dvh] max-w-full overflow-hidden border-l border-border bg-card p-0 text-card-foreground shadow-xl backdrop:bg-foreground/40 motion-safe:animate-in motion-safe:slide-in-from-right " + className}
      onKeyDown={trapDialogFocus}
      onCancel={event => { event.preventDefault(); if (event.target === event.currentTarget) onClose(); }}
      onPointerDown={event => { outside.current = event.target === event.currentTarget; }}
      onClick={event => { if (outside.current && event.target === event.currentTarget) onClose(); }}>
      <div className="flex h-full max-h-[100dvh] flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div className="min-w-0">
            <h2 id={heading} className="text-lg font-semibold">{title}</h2>
            {description && <div id={detail} className="mt-1 text-sm text-muted-foreground">{description}</div>}
          </div>
          <button type="button" title="Close" aria-label="Close" onClick={onClose}
            className="!w-auto !rounded-lg !border-0 !bg-transparent !p-2 !text-muted-foreground hover:!bg-muted hover:!text-foreground">
            <X size={18} aria-hidden="true"/>
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6">{children}</div>
        {footer && <footer className="sticky bottom-0 flex flex-wrap justify-end gap-3 border-t border-border bg-card p-4">{footer}</footer>}
      </div>
    </dialog>
  );
}

/** Reads one query parameter from a search string such as location.search. */
export function readDrawerParam(search: string, name: string): string | null {
  const value = new URLSearchParams(search).get(name);
  return value === null || value === "" ? null : value;
}

/** Returns the URL with the parameter set, or removed when value is null. Hash and other parameters are kept. */
export function writeDrawerParam(href: string, name: string, value: string | null): string {
  const url = new URL(href);
  if (value === null || value === "") url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  return url.pathname + url.search + url.hash;
}

/**
 * Keeps a drawer in sync with a URL query parameter, for example ?record=ID.
 * Opening pushes a history entry so Back closes the drawer. Closing replaces it.
 */
export function useDrawerParam(name: string): [string | null, (value: string) => void, () => void] {
  const [value, setValue] = useState<string | null>(() =>
    typeof window === "undefined" ? null : readDrawerParam(window.location.search, name));
  useEffect(() => {
    const sync = () => setValue(readDrawerParam(window.location.search, name));
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [name]);
  const show = useCallback((next: string) => {
    window.history.pushState(window.history.state, "", writeDrawerParam(window.location.href, name, next));
    setValue(next);
  }, [name]);
  const hide = useCallback(() => {
    window.history.replaceState(window.history.state, "", writeDrawerParam(window.location.href, name, null));
    setValue(null);
  }, [name]);
  return [value, show, hide];
}
