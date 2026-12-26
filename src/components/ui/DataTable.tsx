import { useState, type ReactNode } from "react";
import { nextSort, sortRows, type SortValue, type Direction } from "@/lib/table-state";
import { SortHeader } from "./SortHeader";

export interface DataColumn<T> {
  label: string;
  render: (row: T) => ReactNode;
  sortValue?: (row: T) => SortValue;
  className?: string;
}

export function DataTable<T>({ rows, columns, label, rowKey }: {
  rows: T[]; columns: DataColumn<T>[]; label: string; rowKey?: (row: T) => string | number;
}) {
  const [order, setOrder] = useState<{ sort: string; dir: Direction }>({ sort: "", dir: "asc" });
  const sorted = sortRows(rows, columns.find(c => c.label === order.sort)?.sortValue, order.dir);
  return <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto rounded-xl border border-border">
    <table aria-label={label} className="w-full text-left text-sm [&_td]:p-3 [&_th]:p-3">
      <thead className="bg-surface"><tr>{columns.map(c => <SortHeader key={c.label} label={c.label}
        direction={order.sort === c.label ? order.dir : undefined}
        onSort={c.sortValue && (() => setOrder(nextSort(order, c.label)))}/>)}</tr></thead>
      <tbody>{sorted.map((row, index) => <tr key={rowKey?.(row) ?? index} className="border-t border-border">
        {columns.map(c => <td key={c.label} className={c.className}>{c.render(row)}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}
