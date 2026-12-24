import type { Direction } from "@/lib/table-state";

export function SortHeader({ label, direction, onSort }: {
  label: string; direction?: Direction; onSort?: () => void;
}) {
  const arrow = direction === "asc" ? "↑" : direction === "desc" ? "↓" : "↕";
  return <th scope="col" data-column={label} aria-sort={direction && (direction === "asc" ? "ascending" : "descending")}>
    {onSort ? <button type="button" onClick={onSort}
      className="inline-flex items-center gap-1 rounded !border-0 !bg-transparent !p-0 !text-inherit hover:underline focus-visible:ring-2 focus-visible:ring-primary">
      {label}<span aria-hidden="true" className="text-sm">{arrow}</span>
    </button> : label}
  </th>;
}
