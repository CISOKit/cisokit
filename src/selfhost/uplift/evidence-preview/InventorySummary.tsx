import type { MouseEvent } from "react";
import { summarizeInventory } from "../../../../selfhost/uplift/evidence-preview/inventory.mjs";

type Row = Record<string, string>;

/** Apply a table filter in place. The vault table restores its state on popstate. */
function filterTo(event: MouseEvent<HTMLAnchorElement>) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  history.pushState(history.state, "", event.currentTarget.href);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

/**
 * Headline counts for the evidence inventory. Validity and review are shown
 * separately because a fresh file can still need review, and a reviewed file
 * can still expire.
 */
export function InventorySummary({ rows, archived = false }: { rows: Row[]; archived?: boolean }) {
  if (!rows.length || archived) return null;
  const summary = summarizeInventory(rows);
  const base = typeof location === "undefined" ? "/evidence-vault" : location.pathname;
  const tiles: { label: string; value: number; href?: string; tone?: string }[] = [
    { label: "Fresh", value: summary.freshness.Fresh, href: "?status=Fresh" },
    { label: "Due soon", value: summary.freshness["Due soon"], href: "?status=Due+soon", tone: "text-warning" },
    { label: "Stale", value: summary.freshness.Stale, href: "?status=Stale", tone: "text-danger" },
    { label: "Missing file", value: summary.freshness.Missing, href: "?status=Missing", tone: "text-danger" },
    { label: "Needs review", value: summary.needsReview },
    { label: "Review outdated", value: summary.review["Review outdated"], href: "?f.Review=Review+outdated", tone: "text-warning" },
    { label: "Expiring in 30 days", value: summary.expiringSoon },
  ];
  return <section aria-label="Evidence inventory summary" className="grid gap-2">
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      {tiles.map(tile => <div key={tile.label} className="grid gap-0.5 rounded-lg border border-border bg-card px-3 py-2">
        <dt className="text-xs text-muted-foreground">{tile.label}</dt>
        <dd className={"!m-0 text-lg font-semibold tabular-nums " + (tile.value ? tile.tone ?? "" : "")}>
          {tile.href && tile.value ? <a href={base + tile.href} onClick={filterTo} className="!text-inherit"
            aria-label={"Show " + tile.value + " " + tile.label.toLowerCase() + " records"}>{tile.value}</a> : tile.value}
        </dd>
      </div>)}
    </dl>
    <p className="!m-0 text-xs text-muted-foreground">
      {summary.total} current {summary.total === 1 ? "record" : "records"} · {summary.previewable} with inline preview · {summary.locked} locked for audit.
      Validity follows the upload date and the shortest applicable cadence. Reviews are tracked per version.
    </p>
  </section>;
}
