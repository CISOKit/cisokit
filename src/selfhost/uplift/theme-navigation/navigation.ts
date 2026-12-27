import { useLayoutEffect, type RefObject } from "react";

const positionKey = "cisokit.selfhost.sidebar";

export function useNavigation(button: RefObject<HTMLButtonElement | null>, ready: boolean, open: boolean, close: (value: boolean) => void) {
  useLayoutEffect(() => {
    const sidebar = button.current?.closest("aside");
    if (!sidebar) return;
    const mobile = window.matchMedia("(max-width: 720px)");
    const current = sidebar.querySelector<HTMLElement>('[aria-current="page"]');
    function restore() {
      if (!ready || !sidebar || mobile.matches) return;
      try { sidebar.scrollTop = Number(sessionStorage.getItem(positionKey)) || 0; } catch { /* Storage disabled. */ }
      if (current) {
        const bounds = current.getBoundingClientRect();
        if (bounds.top < 0 || bounds.bottom > sidebar.clientHeight)
          sidebar.scrollTop += bounds.top - sidebar.clientHeight / 2;
      }
    }
    function save() {
      if (mobile.matches || !sidebar) return;
      try { sessionStorage.setItem(positionKey, String(sidebar.scrollTop)); } catch { /* Storage disabled. */ }
    }
    function resume() { close(false); restore(); }
    function outside(event: Event) {
      if (open && !sidebar?.contains(event.target as Node)) close(false);
    }
    restore();
    if (open && mobile.matches) {
      const nav = sidebar.querySelector("nav");
      if (nav) nav.scrollTop = 0;
    }
    mobile.addEventListener("change", resume);
    window.addEventListener("pagehide", save);
    window.addEventListener("pageshow", resume);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      mobile.removeEventListener("change", resume);
      window.removeEventListener("pagehide", save);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [button, ready, open, close]);
}
