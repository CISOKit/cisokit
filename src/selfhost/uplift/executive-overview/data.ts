/**
 * Loads the executive overview. Signed-in staff read the server computed payload,
 * which also records today's trend observation. The read-only sample workspace has
 * no server store, so it runs the same builder over its synthetic lists and shows
 * an honest empty trend instead of a made-up history.
 */
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { deepLink } from "@/components/overview/widgets";
import { buildExecutiveOverview, type ExecutiveOverview, type RecordRef } from "../../../../selfhost/uplift/executive-overview/metrics.mjs";

export type LoadState =
  | { status: "loading" }
  | { status: "error"; retry: () => void }
  | { status: "ready"; data: ExecutiveOverview; refreshing: boolean };

type Row = Record<string, unknown>;

/** Sample workspace inputs, read from the public sample endpoints. */
export async function sampleOverview(read: <T>(path: string) => Promise<T> = api, now = Date.now()): Promise<ExecutiveOverview> {
  const list = (kind: string) => read<Row[]>("data/" + kind).catch(() => undefined);
  const [controls, tests, risks, actions, evidence, mapping, audits, snapshot, state, baseline] = await Promise.all([
    list("controls"), list("control-tests"), list("risks"), list("actions"), list("evidence-vault"),
    list("evidence-mapping"), list("audits"), list("snapshot"),
    read<{ loadedFrameworks?: Row[] }>("frameworks/state").catch(() => undefined),
    read<{ rows: { requirement: string; status: string; controls: { id: string }[] }[] }>("coverage").catch(() => undefined),
  ]);
  const frameworks = (state?.loadedFrameworks ?? []).filter((f) => f.category !== "Starter");
  return buildExecutiveOverview({
    now, controls, tests, risks, actions, evidence, mapping, audits, requests: [],
    snapshot: snapshot?.[0] ?? null, frameworks, baseline: frameworks.length ? null : baseline ?? null, history: [],
  });
}

export function useExecutiveOverview(enabled: boolean, sample: boolean): LoadState {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = (background: boolean) => {
      if (!background) setState({ status: "loading" });
      else setState((prev) => (prev.status === "ready" ? { ...prev, refreshing: true } : prev));
      (sample ? sampleOverview() : api<ExecutiveOverview>("executive-overview"))
        .then((data) => { if (active) setState({ status: "ready", data, refreshing: false }); })
        .catch(() => {
          if (!active) return;
          // A failed background refresh keeps the last good reading on screen.
          setState((prev) => (background && prev.status === "ready" ? { ...prev, refreshing: false } : { status: "error", retry }));
        });
    };
    load(false);
    const refresh = () => load(true);
    window.addEventListener("cisokit:records-changed", refresh);
    return () => {
      active = false;
      window.removeEventListener("cisokit:records-changed", refresh);
    };
  }, [enabled, sample, attempt, retry]);
  return state;
}

/** Page link for a record in a drilldown. */
export function recordHref(record: RecordRef, href: (key: string) => string, opts: { admin: boolean; sample: boolean }): string {
  switch (record.kind) {
    case "requirements":
      return deepLink(href("control-crosswalk"), record.framework && record.framework !== "baseline" ? { framework: record.framework } : {}, record.framework === "baseline" ? "baseline" : undefined);
    case "checks":
      return opts.admin && !opts.sample ? "/system" : href("controls");
    case "auditor":
      return opts.sample ? href("audits") : deepLink("/auditor", {}, record.id);
    default:
      return deepLink(href(record.kind), {}, record.id);
  }
}

/** Days from today, in words. */
export function relativeDays(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? "in " + days + " days" : Math.abs(days) + " days ago";
}

export function formatDate(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  return new Date(day + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
