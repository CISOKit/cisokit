import { groupRecords, OrderSelectors, type RecordOrder } from "./RecordOrder";
import { Density } from "./Density";
import { ActionDialog } from "./ActionDialog";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Inbox, Search, type LucideIcon } from "lucide-react";
import { StatusChip, toneFor } from "@/selfhost/components/StatusChip";
import { formatDay } from "@/lib/format";
import { dueBucket, nextSort, readTableState, sortRows, tableSearch, type TableState } from "@/lib/table-state";
import { loadViews, resolveView, saveView } from "@/lib/saved-views";
import { exportTable } from "@/lib/table-export";
import { BulkBar, type BulkAction } from "./BulkBar";
import { SortHeader } from "./SortHeader";
import type { DataColumn } from "./DataTable";

/** Designed empty state: an icon, one plain sentence and one primary action. */
export function EmptyState({ message, action, onAction, icon: Icon = Inbox, title }: {
  message: string; action?: string; onAction?: () => void; icon?: LucideIcon; title?: string;
}) {
  return <div data-empty-state="" className="grid justify-items-center gap-3 rounded-xl border border-dashed border-border-strong/60 bg-surface/60 px-6 py-10 text-center">
    <span className="grid size-12 place-items-center rounded-full bg-card shadow-sm ring-1 ring-border" aria-hidden="true">
      <Icon className="text-primary" size={22}/>
    </span>
    {title && <p className="!m-0 font-semibold">{title}</p>}
    <p className="!m-0 max-w-md text-sm text-muted-foreground">{message}</p>
    {action && onAction && <button type="button" onClick={onAction}
      className="!w-fit !rounded-lg !border !border-primary !bg-primary !px-4 !py-2 font-semibold !text-primary-foreground hover:!bg-primary/90">
      {action}
    </button>}
  </div>;
}

type Row = Record<string, unknown>;
const text = (value: unknown) => typeof value === "string" ? value : "";

/** Extra toolbar filter. A row can carry several values, for example every framework it supports. */
export interface RecordFilter<T> {
  label: string;
  /** Word used in the "All ..." option, for example "frameworks". */
  plural: string;
  values: (row: T) => string[];
}

export interface RecordColumn<T> extends DataColumn<T> {
  filter?: RecordFilter<T> | ((row: T) => string | string[]);
}

const ownerOf = (row: Row) => text(row.Owner) || text(row.owner) || "Unassigned";
const updatedOf = (row: Row) => text(row.updated || row.updatedAt || row["Last updated"] || row.lastUpdated);
const idOf = (row: Row) => String(row.id ?? "");

const DOT: Record<string, string> = {
  success: "bg-success", warning: "bg-warning", danger: "bg-danger", info: "bg-info", neutral: "bg-muted-foreground",
};

/**
 * List-first records table: search, status filter chips with counts, one
 * semantic status pill per row, owner and dates. A row can expand into a
 * full-width detail panel, and the empty state is supplied by the module.
 */
export function RecordTable<T extends Row>({
  rows, label, status, renderTitle, actions, searchText, empty, statusFilter = true,
  columns = [], owner = true, due, dueLabel = "Due date", detail, toolbar, defaultExpanded, filters = [], statusFilterMin = 2,
  urlKey, exportName, order, selectable = false, bulkActions = [], savedViews = false,
}: {
  rows: T[]; label: string; status: (row: T) => string; renderTitle: (row: T) => ReactNode;
  actions?: (row: T) => ReactNode; searchText?: (row: T) => string;
  empty?: ReactNode; statusFilter?: boolean;
  /** Extra module columns, shown between Status and Owner. */
  columns?: RecordColumn<T>[];
  owner?: boolean;
  /** Date shown in the due column. Defaults to the due or review date. */
  due?: (row: T) => unknown;
  /** Header for the due column, or null to hide it. */
  dueLabel?: string | null;
  /** Full-width detail panel under the row, opened from the title cell. */
  detail?: (row: T) => ReactNode;
  toolbar?: ReactNode | ((rows: T[]) => ReactNode);
  /** Rows whose detail panel starts open. */
  defaultExpanded?: (row: T) => boolean;
  /** Select filters shown after the status chips, such as framework or owner. */
  filters?: RecordFilter<T>[];
  /** Fewest distinct statuses before the status chips appear. */
  statusFilterMin?: number;
  /** Route name for saved views. Query parameters remain shareable across routes. */
  urlKey?: string;
  exportName?: string;
  order?: RecordOrder<T>;
  selectable?: boolean;
  bulkActions?: BulkAction[];
  savedViews?: boolean;
}) {
  const route = urlKey || (typeof location === "undefined" ? label : location.pathname.slice(1) || "home");
  const table = useRef<HTMLTableElement>(null);
  const [views, setViews] = useState(() => savedViews ? loadViews(route) : []);
  const [state, setState] = useState(() => resolveView(typeof location === "undefined" ? "" : location.search, views));
  const [checked, setChecked] = useState<string[]>([]);
  const [viewDialog, setViewDialog] = useState<"save" | "delete">();
  const [compact, setCompact] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const restore = () => {
      const saved = savedViews ? loadViews(route) : [];
      setViews(saved);
      setState(resolveView(location.search, saved));
      setChecked([]);
    };
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [route, savedViews]);

  function update(patch: Partial<TableState>) {
    const next = { ...state, view: "", ...patch };
    setState(next);
    const url = new URL(location.href);
    url.search = tableSearch(next, url.search);
    history.replaceState(history.state, "", url);
  }
  function changeView(name: string, remove = false) {
    if (!name) return;
    const saved = saveView(route, name, remove ? null : state);
    if (!saved) throw new Error("Storage unavailable");
    setViews(saved);
    update({ view: remove ? "" : name });
  }
  const { q: query, status: selected, filters: picked, ids, dir } = state;
  const [expanded, setExpanded] = useState<string[]>(() => [
    ...(typeof location !== "undefined" && location.hash.length > 1 ? [decodeURIComponent(location.hash.slice(1))] : []),
    ...(defaultExpanded ? rows.filter(defaultExpanded).map(idOf).filter(Boolean) : []),
  ]);
  // A #<id> change on the same page, for example from a heatmap or drawer, expands that row.
  useEffect(() => {
    const expandHash = () => {
      const id = location.hash.length > 1 ? decodeURIComponent(location.hash.slice(1)) : "";
      if (!id || id.includes("=")) return;
      setExpanded(list => list.includes(id) ? list : [...list, id]);
      requestAnimationFrame(() => document.querySelector<HTMLElement>("tbody[data-record=\"" + CSS.escape(id) + "\"]")
        ?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
    };
    window.addEventListener("hashchange", expandHash);
    return () => window.removeEventListener("hashchange", expandHash);
  }, []);
  const statuses = new Map<T,string>();
  const counts = new Map<string,number>();
  for (const row of rows) {
    const value = status(row);
    statuses.set(row,value);
    if (value) counts.set(value,(counts.get(value) ?? 0) + 1);
  }
  const options = [...counts.keys()];
  if (selected && !counts.has(selected)) options.push(selected);
  const dueOf = due ?? ((row: T) => row["Due date"] || row.dueDate || row.due || row["Review date"]);
  const allFilters = [...filters];
  for (const { label, filter } of columns) {
    if (typeof filter === "function") {
      allFilters.push({ label, plural: label, values: row => [filter(row)].flat() });
    } else if (filter) allFilters.push(filter);
  }
  if (owner && !allFilters.some(f => f.label === "Owner")) {
    allFilters.push({ label: "Owner", plural: "owners", values: row => [ownerOf(row)] });
  }
  if (dueLabel !== null && !allFilters.some(f => f.label === "Due")) {
    allFilters.push({ label: "Due", plural: "due dates", values: row => [dueBucket(dueOf(row))] });
  }
  const needle = query.trim().toLowerCase();
  const filterOptions = allFilters.map(f => [...new Set([...rows.flatMap(f.values), picked[f.label]].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b)));
  const subset = new Set(ids);
  const filtered = rows.filter(row => (!subset.size || subset.has(idOf(row))) &&
    (!selected || statuses.get(row) === selected) &&
    allFilters.every(f => !Object.hasOwn(picked, f.label) || !picked[f.label] || f.values(row).includes(picked[f.label])) &&
    [row.title, row.Owner, row.owner, row.Email, searchText?.(row)].join(" ").toLowerCase().includes(needle));
  const sorts = new Map<string, DataColumn<T>["sortValue"]>([
    ["Title", row => text(row.title) || text(row.requester) || text(row.name) || text(row.company)],
    ["Status", status], ["Updated", updatedOf],
  ]);
  if (owner) sorts.set("Owner", ownerOf);
  if (dueLabel !== null) sorts.set("Due", row => text(dueOf(row)));
  for (const column of columns) if (column.sortValue) sorts.set(column.label, column.sortValue);
  const [group, setGroup] = useState("");
  for (const option of order?.sorts ?? []) sorts.set(option.key, option.value);
  const sort = [...sorts.keys()].find(key => key.toLowerCase() === state.sort.toLowerCase()) || "";
  const { shown, headings } = groupRecords(sortRows(filtered, sorts.get(sort), dir), order?.groups.find(g => g.label === group));
  const visibleIds = selectable ? shown.map(idOf).filter(Boolean) : [];
  const checkedSet = new Set(checked);
  const selection = visibleIds.filter(id => checkedSet.has(id));
  function header(key: string, caption = key) {
    return <SortHeader key={key} label={caption} direction={sort === key ? dir : undefined}
      onSort={sorts.has(key) ? () => update(nextSort({ sort, dir }, key)) : undefined}/>;
  }
  const span = 3 + Number(selectable) + Number(dueLabel !== null) + columns.length + Number(owner) + Number(!!actions);
  const chip = "!inline-flex !w-auto !items-center !gap-2 !rounded-full !border !px-3 !py-1 !text-xs !font-semibold whitespace-nowrap ";
  if (!rows.length) return <div className="min-w-0">{empty || <EmptyState message={"No " + label.toLowerCase() + " records yet."}/>}</div>;
  return <div className="min-w-0 space-y-3" id="records" data-record-list="">
    {ids.length > 0 && <div role="status" data-ids-banner={shown.length}
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
      <span>Showing {shown.length} selected {shown.length === 1 ? "record" : "records"} of {rows.length}.</span>
      <button type="button" onClick={() => update({ ids: [] })}
        className="!w-auto !rounded-md !border !border-primary !bg-card !px-2.5 !py-1 !text-xs !font-semibold !text-primary">
        Show all {rows.length} in table
      </button>
    </div>}
    <div className="flex flex-wrap items-center gap-2">
      <Density compact={compact} change={setCompact}/>
      <input ref={search} type="search" aria-label={"Search " + label} placeholder={"Search " + label.toLowerCase() + " records"}
        className="min-w-0 flex-1 basis-56 rounded-lg border border-input bg-card !px-3 !py-2 text-sm sm:!max-w-sm" value={query} onChange={e => update({ q: e.target.value })}/>
      {(selected || (statusFilter && options.length >= statusFilterMin)) && <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1.5">
        {["", ...options].map(option => {
          const active = option === selected;
          const count = option ? counts.get(option) ?? 0 : rows.length;
          return <button key={option || "all"} type="button" aria-pressed={active} title={option ? "Show records marked " + option : "Clear the status filter"} onClick={() => update({ status: option })}
            className={chip + (active ? "!border-primary !bg-primary !text-primary-foreground" : "!border-border !bg-card !text-foreground hover:!border-border-strong")}>
            {option && <span aria-hidden="true" className={"size-2 rounded-full " + DOT[toneFor(option)]}/>}
            {option || "All"}<span className={"tabular-nums " + (active ? "opacity-80" : "text-muted-foreground")}>{count}</span>
          </button>;
        })}
      </div>}
      {allFilters.map((f, i) => filterOptions[i].length > 0 &&
        <select key={f.label} aria-label={"Filter by " + f.label.toLowerCase()} value={picked[f.label] ?? ""}
          onChange={e => update({ filters: { ...picked, [f.label]: e.target.value } })}
          className={"!w-auto rounded-full border !py-1 !pl-3 !pr-8 text-xs font-semibold " + (picked[f.label] ? "border-primary bg-primary/5 text-foreground" : "border-border bg-card text-foreground")}>
          <option value="">All {f.plural}</option>
          {filterOptions[i].map(o => <option key={o} value={o}>{f.label === "Due" ? o.charAt(0).toUpperCase() + o.slice(1) : o}</option>)}
        </select>)}
      {order && <OrderSelectors options={order} group={group} setGroup={setGroup} sort={sort} dir={dir}
        change={(sort, dir) => update({ sort, dir })} defaultLabel="Default order"/>}
      {savedViews && <>
        <select aria-label="Saved views" className="!w-auto" value={state.view}
          onChange={e => {
            const view = views.find(item => item.name === e.target.value);
            update({ ...readTableState(view?.search), view: view?.name || "" });
          }}>
          <option value="">{state.view ? "All records" : "Saved views"}</option>
          {views.map(view => <option key={view.name} value={view.name}>{view.name}</option>)}
        </select>
        <RowButton onClick={() => setViewDialog("save")}>Save view</RowButton>
        {state.view && <RowButton onClick={() => setViewDialog("delete")}>Delete view</RowButton>}
        {viewDialog && <ActionDialog title={viewDialog === "save" ? "Save table view" : "Delete saved view"}
          description={viewDialog === "save" ? "Keep these filters and sort order in this browser. Reuse the current name to update the view."
            : <>Remove <strong>{state.view}</strong> from this browser? Your records will stay in place.</>}
          field={viewDialog === "save" ? { label: "View name", initial: state.view, limit: 80,
            validate: name => name !== state.view && views.some(v => v.name.toLowerCase() === name.toLowerCase())
              ? "This name is already in use. Choose another name." : undefined } : undefined}
          submit={viewDialog === "save" ? "Save view" : "Delete view"} onClose={() => setViewDialog(undefined)}
          failure="Could not save changes in this browser. Check browser storage and try again."
          onApply={name => {
            changeView(name || state.view, viewDialog === "delete");
            if (viewDialog === "delete") requestAnimationFrame(() => search.current?.focus());
          }}/>}
      </>}
      {exportName && (["csv", "json"] as const).map(format =>
        <RowButton key={format} disabled={!shown.length} onClick={() => table.current && exportTable(table.current, exportName, format)}>
          Export {format.toUpperCase()}
        </RowButton>)}
      {toolbar && <div className="ml-auto flex flex-wrap items-center gap-2">{typeof toolbar === "function" ? toolbar(shown) : toolbar}</div>}
    </div>
    {!shown.length ?
      <EmptyState icon={Search} message="No records match your search or filter." action="Clear filters" onAction={() => update(readTableState())}/> :
      <div className="relative overflow-x-auto rounded-xl border border-border bg-card shadow-sm" role="region" aria-label={label} tabIndex={0}>
        <table data-slot="table" ref={table} aria-label={label} className={"record-table w-full border-separate border-spacing-0 text-left text-sm" + (compact ? " [&_tbody_td]:!py-1 [&_tbody_td]:!px-2" : "")}>
          <thead className="bg-surface text-xs uppercase tracking-wide text-muted-foreground"><tr className="[&>th]:whitespace-nowrap [&>th]:border-b [&>th]:border-border [&>th]:px-4 [&>th]:py-2.5 [&>th]:font-semibold">
            {selectable && <th scope="col"><input type="checkbox" aria-label="Select all visible records"
              ref={input => { if (input) input.indeterminate = selection.length > 0 && selection.length < visibleIds.length; }}
              checked={!!visibleIds.length && selection.length === visibleIds.length}
              onChange={e => setChecked(e.target.checked ? visibleIds : [])}/></th>}
            {header("Title", label)}{header("Status")}
            {columns.map(column => header(column.label))}
            {owner && header("Owner")}
            {dueLabel !== null && header("Due", dueLabel)}{header("Updated")}{actions && <th scope="col" className="text-right"><span className="sr-only">Actions</span></th>}
          </tr></thead>
          {shown.map((row, index) => {
            const id = idOf(row) || String(index);
            const open = !!detail && expanded.includes(id);
            const toggle = () => setExpanded(list => list.includes(id) ? list.filter(item => item !== id) : [...list, id]);
            return <Fragment key={id}>
              {headings.has(index) && <tbody data-group=""><tr><th colSpan={span} className="bg-muted px-4 py-2 text-left">{headings.get(index)}</th></tr></tbody>}
              <tbody data-record={id} className="[&_td]:border-b [&_td]:border-border/70 [&_td]:px-4 [&_td]:py-3 [&_td]:align-top">
              <tr className={"transition-colors hover:bg-muted/40" + (open ? " bg-muted/30" : "")}>
                {selectable && <td data-skip=""><input type="checkbox" disabled={!idOf(row)}
                  aria-label={"Select " + (text(row.title) || id)} checked={checkedSet.has(idOf(row))}
                  onChange={e => setChecked(e.target.checked ? [...selection, id] : selection.filter(item => item !== id))}/></td>}
                <td className="min-w-56 [overflow-wrap:anywhere]">
                  <div className="flex items-start gap-2">
                    {detail && <button type="button" aria-expanded={open} title={open ? "Hide details" : "Show details"} aria-label={(open ? "Hide" : "Show") + " details"}
                      onClick={toggle} className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-md border border-transparent text-muted-foreground hover:border-border hover:bg-card">
                      <ChevronRight size={16} aria-hidden="true" className={"transition-transform " + (open ? "rotate-90" : "")}/>
                    </button>}
                    <div className="min-w-0 flex-1">{renderTitle(row)}</div>
                  </div>
                </td>
                <td><StatusChip label={statuses.get(row)}/></td>
                {columns.map(column => <td key={column.label} className={column.className}>{column.render(row)}</td>)}
                {owner && <td className="whitespace-nowrap">{text(row.Owner) || text(row.owner) || <span className="text-muted-foreground">Unassigned</span>}</td>}
                {dueLabel !== null && <td className="whitespace-nowrap tabular-nums">{formatDay(dueOf(row) as string, "Not set")}</td>}
                <td className="whitespace-nowrap tabular-nums text-muted-foreground">{formatDay(updatedOf(row), "Not set")}</td>
                {actions && <td data-skip="" className="min-w-48 text-right"><div role="group" aria-label={"Actions for " + (text(row.title) || id)} className="flex flex-wrap justify-end gap-2">{actions(row)}</div></td>}
              </tr>
              {open && <tr><td colSpan={span} className="bg-surface/50 !px-6 !py-4"><div className="record-detail grid gap-2">{detail?.(row)}</div></td></tr>}
              </tbody>
            </Fragment>;
          })}
        </table>
      </div>}
    {selectable && selection.length > 0 && <BulkBar ids={selection} names={shown.filter(row => checkedSet.has(idOf(row))).map(row => text(row.title) || text(row.Email) || idOf(row))}
      actions={bulkActions} onClear={() => { setChecked([]); requestAnimationFrame(() => search.current?.focus()); }}/>}
    {shown.length > 0 && <p className="!m-0 text-xs text-muted-foreground">Showing {shown.length} of {rows.length} {rows.length === 1 ? "record" : "records"}</p>}
  </div>;
}

/** Small table action button. Primary for the main decision, secondary otherwise. */
export function RowButton({ children, onClick, primary, disabled, title }: {
  children: ReactNode; onClick: () => void; primary?: boolean; disabled?: boolean; title?: string;
}) {
  return <button type="button" onClick={onClick} disabled={disabled} title={title}
    className={"!w-auto whitespace-nowrap !rounded-md !border !px-3 !py-1.5 !text-xs !font-semibold " +
      (primary ? "!border-primary !bg-primary !text-primary-foreground hover:!bg-primary/90" : "!border-border-strong !bg-card !text-foreground hover:!bg-surface")}>
    {children}
  </button>;
}

