import { useSyncExternalStore } from "react";

const key = "cisokit.selfhost.theme";
type Preference = "system" | "light" | "dark";

export function preference(value: string | null): Preference {
  return value === "light" || value === "dark" ? value : "system";
}

export function createTheme(host: Window) {
  const media = host.matchMedia("(prefers-color-scheme: dark)");
  const subscribers = new Set<() => void>();
  let current: Preference = "system";
  try { current = preference(host.localStorage.getItem(key)); } catch { /* Private browsing. */ }

  function apply() {
    const root = host.document.documentElement;
    const dark = current === "dark" || (current === "system" && media.matches);
    root.dataset.theme = dark ? "dark" : "light";
    root.classList.toggle("dark", dark);
    subscribers.forEach(listener => listener());
  }
  function sync(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return;
    current = preference(event.newValue);
    apply();
  }
  media.addEventListener("change", apply);
  host.addEventListener("storage", sync);
  apply();
  return {
    get: () => current,
    subscribe(listener: () => void) {
      subscribers.add(listener);
      return () => { subscribers.delete(listener); };
    },
    set(value: string) {
      current = preference(value);
      try { host.localStorage.setItem(key, current); } catch { /* Keep the in-memory choice. */ }
      apply();
    },
    dispose() {
      media.removeEventListener("change", apply);
      host.removeEventListener("storage", sync);
    },
  };
}

export function Appearance({ theme }: { theme: ReturnType<typeof createTheme> }) {
  const value = useSyncExternalStore(theme.subscribe, theme.get);
  return <label className="appearance">
    <span>Theme</span>
    <select value={value} onChange={event => theme.set(event.target.value)}>
      <option value="system">System</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  </label>;
}
