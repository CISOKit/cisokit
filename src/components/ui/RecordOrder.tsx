import { sortRows, type Direction, type SortValue } from "@/lib/table-state";

export interface RecordOrder<T> {
  groups: { label: string; name: (row: T) => string; order?: readonly string[]; last?: string }[];
  sorts: { label: string; key: string; value: (row: T) => SortValue; dir?: Direction }[];
}

export function OrderSelectors<T>({ options, group, setGroup, sort, dir, change, defaultLabel }: {
  options: RecordOrder<T>; group: string; setGroup: (name: string) => void;
  sort: string; dir: Direction; change: (key: string, dir: Direction) => void; defaultLabel?: string;
}) {
  const selected = options.sorts.find(s => s.key === sort && (s.dir ?? "asc") === dir);
  return <>
    <label>Group by
      <select aria-label="Group by" value={group} onChange={e => setGroup(e.target.value)}>
        <option value="">Flat list</option>
        {options.groups.map(g => <option key={g.label}>{g.label}</option>)}
      </select>
    </label>
    <label>Sort by
      <select aria-label="Sort by" value={selected?.key ?? ""} onChange={e => {
        const choice = options.sorts.find(s => s.key === e.target.value);
        change(choice?.key ?? "", choice?.dir ?? "asc");
      }}>
        {defaultLabel && <option value="">{sort && !selected ? sort + " (" + dir + ")" : defaultLabel}</option>}
        {options.sorts.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
      </select>
    </label>
  </>;
}

// Input is already sorted. Preserve its order inside each group.
export function groupRecords<T>(rows: T[], group?: RecordOrder<T>["groups"][number]) {
  const headings = new Map<number, string>();
  if (!group) return { shown: rows, headings };
  const buckets = new Map<string, T[]>();
  for (const row of rows) {
    const name = group.name(row);
    if (!buckets.has(name)) buckets.set(name, []);
    buckets.get(name)!.push(row);
  }
  // Known orders rank first; unknown names and the catch-all bucket sort after them.
  const rank = (name: string) => group.order ? (group.order.indexOf(name) + 1 || group.order.length + 1) : name;
  const names = sortRows([...buckets.keys()], rank, "asc").sort((a, b) => Number(a === group.last) - Number(b === group.last));
  const shown: T[] = [];
  for (const name of names) {
    const members = buckets.get(name)!;
    headings.set(shown.length, name + " (" + members.length + ")");
    shown.push(...members);
  }
  return { shown, headings };
}
