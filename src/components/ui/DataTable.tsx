import { Density } from "./Density";
import { useState, type ReactNode } from "react";
import { nextSort, sortRows, type SortValue, type Direction } from "@/lib/table-state";
import { SortHeader } from "./SortHeader";

export interface DataColumn<T> {
  label: string;
  render: (row: T) => ReactNode;
  sortValue?: (row: T) => SortValue;
  className?: string;
  facet?: boolean;
}

export function DataTable<T>({ rows, columns, label, rowKey }: {
  rows: T[]; columns: DataColumn<T>[]; label: string; rowKey?: (row: T) => string | number;
}) {
  const [order, setOrder] = useState<{ sort: string; dir: Direction }>({ sort: "", dir: "asc" });
  const [query, setQuery] = useState("");
  const [compact, setCompact] = useState(false);
  const [filters, setFilters] = useState<Record<string,string>>({});
  const facets = columns.filter(c => c.facet && c.sortValue);
  const needle = query.trim().toLowerCase();
  const filtered = rows.filter(row => facets.every(c => !filters[c.label] || String(c.sortValue?.(row)) === filters[c.label])
    && (!needle || columns.some(c => String(c.sortValue?.(row) ?? "").toLowerCase().includes(needle))));
  const sorted = sortRows(filtered, columns.find(c => c.label === order.sort)?.sortValue, order.dir);
  return <div className="min-w-0 space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <input type="search" aria-label={"Search " + label} placeholder={"Search " + label.toLowerCase()}
        className="min-w-0 flex-1 basis-48" value={query} onChange={e => setQuery(e.target.value)}/>
      {facets.map(c => <select key={c.label} className="!w-auto" aria-label={"Filter by " + c.label}
        value={filters[c.label] || ""} onChange={e => setFilters({...filters, [c.label]: e.target.value})}>
        <option value="">All ({c.label})</option>
        {[...new Set(rows.map(row => String(c.sortValue?.(row) ?? "")).filter(Boolean))].sort()
          .map(value => <option key={value}>{value}</option>)}
      </select>)}
      <Density compact={compact} change={setCompact}/>
      <span role="status" className="text-xs text-muted-foreground">{sorted.length} of {rows.length}</span>
    </div>
    {!sorted.length && <p>No matching records. <button type="button" onClick={() => {setQuery(""); setFilters({});}}>Clear filters</button></p>}
    <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto rounded-xl border border-border">
    <table aria-label={label} className={"w-full text-left text-sm [&_th]:p-3 " + (compact ? "[&_td]:!p-1" : "[&_td]:p-3")}>
      <thead className="bg-surface"><tr>{columns.map(c => <SortHeader key={c.label} label={c.label}
        direction={order.sort === c.label ? order.dir : undefined}
        onSort={c.sortValue && (() => setOrder(nextSort(order, c.label)))}/>)}</tr></thead>
      <tbody>{sorted.map((row, index) => <tr key={rowKey?.(row) ?? index} className="border-t border-border">
        {columns.map(c => <td key={c.label} className={c.className}>{c.render(row)}</td>)}
      </tr>)}</tbody>
    </table></div>
  </div>;
}
