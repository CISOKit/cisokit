import { useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, History } from "lucide-react";
import Surface from "@/components/primitives/Surface";
import { formatDayShort, formatRelative } from "@/lib/format";

export type VisitKey = "passing" | "failed" | "stale" | "covered" | "openActions" | "attention";
export type VisitCounts = Partial<Record<VisitKey, number>>;

export interface VisitSnapshot {
  at: string;
  counts: VisitCounts;
}

interface StoredVisit extends VisitSnapshot {
  /** The visit before this one, kept so a reload shows the same comparison. */
  previous?: VisitSnapshot;
}

export interface VisitChange {
  key: VisitKey;
  label: string;
  before: number;
  after: number;
  delta: number;
  /** True when the change is an improvement. */
  better: boolean;
}

export const VISIT_STORAGE_KEY = "cisokit.overview-visit";
/** Reloads within this window count as the same visit. */
export const SAME_VISIT_MS = 30 * 60 * 1000;

/** Label and the direction that counts as better, in display order. */
export const VISIT_MEASURES: { key: VisitKey; label: string; higherIsBetter: boolean }[] = [
  { key: "passing", label: "Controls passing", higherIsBetter: true },
  { key: "failed", label: "Failed controls", higherIsBetter: false },
  { key: "covered", label: "Requirements covered", higherIsBetter: true },
  { key: "stale", label: "Stale evidence files", higherIsBetter: false },
  { key: "openActions", label: "Open actions", higherIsBetter: false },
  { key: "attention", label: "Items needing attention", higherIsBetter: false },
];

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Measures that changed, in display order. Measures missing on either side are skipped. */
export function visitChanges(previous: VisitSnapshot | null, current: VisitCounts): VisitChange[] {
  if (!previous) return [];
  return VISIT_MEASURES.flatMap(({ key, label, higherIsBetter }) => {
    const before = previous.counts[key], after = current[key];
    if (!finite(before) || !finite(after) || before === after) return [];
    const delta = after - before;
    return [{ key, label, before, after, delta, better: higherIsBetter ? delta > 0 : delta < 0 }];
  });
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function readVisit(store: StorageLike): StoredVisit | null {
  try {
    const value = JSON.parse(store.getItem(VISIT_STORAGE_KEY) || "null");
    return value && typeof value.at === "string" && value.counts && typeof value.counts === "object" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Records this visit and returns the visit to compare against, or null on the
 * first visit. Reloads inside SAME_VISIT_MS keep comparing against the same
 * earlier visit instead of showing no change.
 */
export function recordVisit(current: VisitCounts, now = Date.now(), store: StorageLike | null = defaultStore()): VisitSnapshot | null {
  if (!store) return null;
  const stored = readVisit(store);
  const age = stored ? now - Date.parse(stored.at) : Infinity;
  if (stored && age >= 0 && age < SAME_VISIT_MS) return stored.previous ?? null;
  const previous = stored ? { at: stored.at, counts: stored.counts } : undefined;
  try {
    store.setItem(VISIT_STORAGE_KEY, JSON.stringify({ at: new Date(now).toISOString(), counts: current, previous }));
  } catch {
    /* Storage can be blocked. The comparison still shows for this visit. */
  }
  return previous ?? null;
}

function defaultStore(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export interface SinceLastVisitProps {
  counts: VisitCounts;
  /** Link per measure, for example the filtered list behind it. */
  hrefs?: Partial<Record<VisitKey, string>>;
  /** Fixed earlier visit, for the read-only sample workspace. Skips browser storage. */
  previous?: VisitSnapshot;
  actions?: ReactNode;
}

export function SinceLastVisit({ counts, hrefs = {}, previous: fixed, actions }: SinceLastVisitProps) {
  // Read and record once per mount, so later renders keep the same comparison.
  const [previous] = useState(() => fixed ?? recordVisit(counts));
  const changes = visitChanges(previous, counts);
  const unchanged = VISIT_MEASURES.filter(({ key }) => finite(counts[key]) && finite(previous?.counts[key])).length - changes.length;
  return (
    <Surface as="section" aria-labelledby="since-last-title" className="grid content-start gap-3"
      data-since-last={previous ? changes.length : "first"}>
      <div className="widget-head">
        <div className="grid gap-0.5">
          <h2 id="since-last-title" className="!m-0">Since your last visit</h2>
          <p className="!m-0 text-sm text-muted-foreground">
            {previous
              ? "Compared with " + formatDayShort(previous.at) + " (" + formatRelative(previous.at) + ") in this browser."
              : "Changes are tracked in this browser only."}
          </p>
        </div>
        {actions}
      </div>
      {!previous ? (
        <p className="visit-empty !m-0">
          <History size={18} aria-hidden="true" />
          First visit in this browser. Changes appear the next time you open the Overview.
        </p>
      ) : changes.length === 0 ? (
        <p className="visit-empty !m-0">
          <History size={18} aria-hidden="true" />
          No changes since your last visit.
        </p>
      ) : (
        <ul className="visit-list">
          {changes.map((change) => {
            const Icon = change.delta > 0 ? ArrowUpRight : ArrowDownRight;
            const body = (
              <>
                <span className="visit-label">{change.label}</span>
                <span className="visit-values tabular-nums">
                  <span className="text-muted-foreground">{change.before}</span>
                  <span aria-hidden="true" className="text-muted-foreground">{" to "}</span>
                  <strong>{change.after}</strong>
                </span>
                <span className="visit-delta" data-better={change.better ? "1" : "0"}>
                  <Icon size={13} aria-hidden="true" />
                  {(change.delta > 0 ? "+" : "") + change.delta}
                  <span className="sr-only">{change.better ? ", better" : ", worse"}</span>
                </span>
              </>
            );
            return (
              <li key={change.key} data-visit={change.key}>
                {hrefs[change.key] ? <a href={hrefs[change.key]} className="visit-row">{body}</a> : <span className="visit-row">{body}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {previous && unchanged > 0 && changes.length > 0 && (
        <p className="!m-0 text-xs text-muted-foreground">No change in {unchanged} other {unchanged === 1 ? "measure" : "measures"}.</p>
      )}
    </Surface>
  );
}

export default SinceLastVisit;
