import { useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import { formatDay } from "@/lib/format";
import { summarizeInventory } from "../../../../selfhost/uplift/evidence-preview/inventory.mjs";

type Row = Record<string, string>;
type Summary = ReturnType<typeof summarizeInventory>;

// Use the same rules and clock for a headline and its underlying records.
export const inventoryMeasures = [
  { label: "Fresh", count: (s: Summary) => s.freshness.Fresh },
  { label: "Due soon", count: (s: Summary) => s.freshness["Due soon"], tone: "text-warning" },
  { label: "Stale", count: (s: Summary) => s.freshness.Stale, tone: "text-danger" },
  { label: "Missing file", count: (s: Summary) => s.freshness.Missing, tone: "text-danger" },
  { label: "Needs review", count: (s: Summary) => s.needsReview },
  { label: "Review outdated", count: (s: Summary) => s.review["Review outdated"], tone: "text-warning" },
  { label: "Expiring in 30 days", count: (s: Summary) => s.expiringSoon },
  { label: "Current records", count: (s: Summary) => s.total },
  { label: "With inline preview", count: (s: Summary) => s.previewable },
  { label: "Locked for audit", count: (s: Summary) => s.locked },
];

export function InventorySummary({ rows, archived = false }: { rows: Row[]; archived?: boolean }) {
  const [selected, select] = useState<typeof inventoryMeasures[number]>();
  if (!rows.length || archived) return null;
  const now = Date.now();
  const summary = summarizeInventory(rows, now);
  const matches = selected ? rows.filter(row => selected.count(summarizeInventory([row], now))) : [];
  // Only offer a table shortcut when its status logic selects exactly this set.
  // Legacy files have a separate table status even when their bytes are fresh.
  const status = selected?.label === "Missing file" ? "Missing" : selected?.label;
  const filter = status === "Review outdated" ? "?f.Review=Review+outdated"
    : status && ["Fresh", "Due soon", "Stale", "Missing"].includes(status) &&
      matches.every(row => String(row.inline) !== "true" && row.freshness === status)
      ? "?status=" + encodeURIComponent(status) : "";
  return <section aria-label="Evidence inventory summary" className="grid gap-2">
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      {inventoryMeasures.slice(0, 7).map(tile => {
        const value = tile.count(summary);
        return <button key={tile.label} type="button" className="compliance-tile" aria-haspopup="dialog"
          onClick={() => select(tile)} aria-label={"Show " + value + " " + tile.label.toLowerCase() + " records"}>
          <span className="text-xs text-muted-foreground">{tile.label}</span>
          <strong className={"text-lg tabular-nums " + (value ? tile.tone ?? "" : "")}>{value}</strong>
        </button>;
      })}
    </div>
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {inventoryMeasures.slice(7).map(tile => <button type="button" key={tile.label} className="compliance-action"
        aria-haspopup="dialog" onClick={() => select(tile)}>{tile.label} ({tile.count(summary)})</button>)}
    </div>
    <p className="!m-0 text-xs text-muted-foreground">
      Validity follows the upload date and the shortest applicable cadence. Reviews are tracked per version.
    </p>
    {selected && <Drawer open title={selected.label} onClose={() => select(undefined)}
      description={matches.length + (matches.length === 1 ? " matching record" : " matching records")}>
      {filter && !!matches.length && <a className="compliance-download" href={filter}>Filter vault by {selected.label.toLowerCase()}</a>}
      {!matches.length && <p>No current evidence matches this measure.</p>}
      <ul className="divide-y divide-border">
        {matches.map(row => <li key={row.id} className="grid gap-1 py-3 break-words">
          <a href={"?ids=" + encodeURIComponent(row.id) + "#" + encodeURIComponent(row.id)}>{row.title}</a>
          <span className="text-sm text-muted-foreground">
            {[row.freshness || "Missing", row.reviewState || row.decision || "Unreviewed",
              row.expiresAt && "Expires " + formatDay(row.expiresAt), row.Owner].filter(Boolean).join(" / ")}
          </span>
        </li>)}
      </ul>
    </Drawer>}
  </section>;
}
