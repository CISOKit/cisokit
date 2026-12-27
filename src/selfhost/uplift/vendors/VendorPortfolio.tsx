/**
 * Vendor portfolio: tier against exposure, contract and review deadlines and
 * the counts that need attention. Every matrix cell and deadline opens the
 * vendor record. Staff read it; the server decides access.
 */
import { useCallback, useEffect, useState } from "react";
import Surface from "@/components/primitives/Surface";
import { hotCell } from "../../../../selfhost/uplift/vendors/exposure.mjs";
import { cellLabel, deadlineLabel, vendorHref, vendorRequest, type Portfolio } from "./client";

const CHANGED = "cisokit:records-changed";

function Matrix({ data }: { data: Portfolio }) {
  const { rows, columns, cells } = data.matrix;
  return <div className="overflow-x-auto" role="region" aria-label="Vendor exposure matrix" tabIndex={0}>
    <table className="min-w-[40rem] table-fixed text-sm">
      <caption className="text-left text-muted-foreground">Rows show the vendor tier. Columns show the exposure recorded on each vendor.</caption>
      <thead><tr><th scope="col">Tier</th>{columns.map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row}>
        <th scope="row">{row}</th>
        {columns.map(column => {
          const list = cells[row + "|" + column] || [];
          const hot = hotCell(row, column) && list.length > 0;
          return <td key={column} aria-label={cellLabel(row, column, list.length)} data-hot={hot || undefined}
            className={"align-top " + (hot ? "bg-danger-soft" : list.length ? "bg-muted/40" : "")}>
            {list.length ? <ul className="grid gap-1">{list.slice(0, 6).map(v => <li key={v.id}>
              <a href={vendorHref(v.id)}>{v.title}</a>
              {v.openFindings > 0 && <span className="text-muted-foreground"> · {v.openFindings} open</span>}
            </li>)}
            {list.length > 6 && <li className="text-muted-foreground">{list.length - 6} more</li>}</ul> : <span className="text-muted-foreground">None</span>}
          </td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

export function VendorPortfolio() {
  const [data, setData] = useState<Portfolio | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setData(await vendorRequest<Portfolio>("portfolio")); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load the vendor portfolio."); }
  }, []);
  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener(CHANGED, refresh);
    return () => window.removeEventListener(CHANGED, refresh);
  }, [load]);
  if (error) return <Surface as="section" aria-label="Vendor exposure"><p role="alert">{error}</p></Surface>;
  if (!data || !data.counts.vendors) return null;
  const c = data.counts;
  const tiles: [string, number][] = [
    ["High or critical tier", c.highTier], ["High or severe exposure", c.severe], ["Exposure not assessed", c.unassessed],
    ["Open findings", c.openFindings], ["Escalated to risks", c.escalated], ["Contracts needing action", c.contractsDue], ["Overdue dates", c.overdue],
  ];
  return <Surface as="section" aria-labelledby="vendor-exposure-title" className="grid gap-4" data-vendor-portfolio="">
    <div className="grid gap-0.5">
      <h2 id="vendor-exposure-title" className="!m-0">Vendor exposure and contracts</h2>
      <p className="!m-0 text-sm text-muted-foreground">Illustrative placement from the factors each vendor owner records. Open a vendor to record exposure, contract terms, findings and decisions.</p>
    </div>
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">{tiles.map(([label, value]) =>
      <div key={label} className="rounded border p-2"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="!m-0 text-lg font-semibold tabular-nums">{value}</dd></div>)}
    </dl>
    <Matrix data={data}/>
    <section aria-labelledby="vendor-deadlines-title" className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="vendor-deadlines-title" className="!m-0">Deadlines in the next 120 days</h3>
        {data.deadlines.length > 0 && <a href="/api/vendors/deadlines.csv" download>Download deadlines CSV</a>}
      </div>
      {data.deadlines.length ? <div className="overflow-x-auto" role="region" aria-label="Vendor deadlines" tabIndex={0}>
        <table className="text-sm">
          <thead><tr><th scope="col">Date</th><th scope="col">Vendor</th><th scope="col">Deadline</th><th scope="col">When</th><th scope="col">Detail</th></tr></thead>
          <tbody>{data.deadlines.slice(0, 25).map(d => <tr key={d.vendor + d.kind + d.date + d.detail} data-overdue={d.overdue || undefined}>
            <td className="whitespace-nowrap tabular-nums">{d.date}</td>
            <td><a href={vendorHref(d.vendor)}>{d.title}</a></td>
            <td>{d.kind}</td>
            <td className={d.overdue ? "font-semibold text-danger" : ""}>{deadlineLabel(d.daysLeft)}</td>
            <td>{d.detail}</td>
          </tr>)}</tbody>
        </table>
        {data.deadlines.length > 25 && <p className="text-sm text-muted-foreground">{data.deadlines.length - 25} more in the CSV.</p>}
      </div> : <p className="text-sm text-muted-foreground">No contract, review or finding dates in the next 120 days.</p>}
    </section>
  </Surface>;
}
