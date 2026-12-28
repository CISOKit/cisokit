/**
 * Scope the visible work queue to the signed-in account when possible.
 * Saved views and explicit filters must retain access to the team queue.
 */
import { useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import { loadViews } from "@/lib/saved-views";
import { readTableState } from "@/lib/table-state";
import { Inbox } from "lucide-react";
import Surface from "@/components/primitives/Surface";
import { EmptyState, RecordTable } from "@/components/ui/empty-state";
import { openItems, type OpenItem, type OpenItemLists } from "@/lib/remediation";
import { OwnerDigestPanel } from "./OwnerDigest";

export interface MyItemsProps {
  /** Lists this role can read. A list the role cannot read is left out. */
  lists: OpenItemLists;
  email?: string;
  people?: Record<string, string>[];
  /** Today as YYYY-MM-DD. */
  today: string;
  href?: (key: string) => string;
}

const TYPES = ["Action", "Control", "Evidence", "Risk", "Access review", "Auditor request"] as const;

type Scope = "mine" | "team";
const normalize = (value = "") => value.trim().replace(/\s+/g, " ").toLowerCase();

export function itemScope(rows: OpenItem[], email = "", people: MyItemsProps["people"] = [],
  search = "", saved = false, choice?: Scope) {
  const identity = normalize(email);
  const others = new Set(people.filter(p => normalize(p.Email) !== identity).map(p => normalize(p.title)));
  const names = people.filter(p => identity && normalize(p.Email) === identity)
    .map(p => normalize(p.title)).filter(name => !others.has(name));
  const aliases = new Set([identity, ...names].filter(Boolean));
  const mine = rows.filter(row => aliases.has(normalize(row.Owner)));
  const { q, status, filters, ids, view } = readTableState(search);
  const filtered = saved || q || status || Object.keys(filters).length || ids.length || view;
  const scope = mine.length ? choice ?? (filtered ? "team" : "mine") : "team";
  return { scope, mine, items: scope === "mine" ? mine : rows };
}

export function MyItems({ lists, today, href, email, people }: MyItemsProps) {
  const [queue, setQueue] = useState<"Open work" | "Urgent work">();
  const [choice, setChoice] = useState<Scope | undefined>(() => {
    const scope = typeof location !== "undefined" && new URLSearchParams(location.search).get("scope");
    return scope === "mine" || scope === "team" ? scope : undefined;
  });
  const all = openItems(lists, today, href);
  const {scope, mine, items} = itemScope(all, email, people,
    typeof location === "undefined" ? "" : location.search, !!loadViews("my-items").length, choice);
  if (!all.length) return <Surface as="section" aria-label="Open items" data-my-items={0}>
    <EmptyState icon={Inbox} title="All clear" message="No open work for the team. Failed tests, stale evidence and due reviews will appear here."
      action="Open Controls" onAction={() => location.assign(href?.("controls") ?? "/controls")}/>
  </Surface>;
  const counts = TYPES.map(type => [type, items.filter(item => item.type === type).length] as const).filter(([, n]) => n > 0);
  const urgent = items.filter(item => ["Overdue", "Failed test", "Review overdue", "Acceptance expired"].includes(item.reason));
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4" data-my-items={items.length}>
      <Surface as="section" aria-labelledby="my-items-title" className="grid min-w-0 grid-cols-1 gap-3">
        <div className="grid gap-1">
          <h2 id="my-items-title" className="!m-0">Open work</h2>
          <div className="flex gap-3 text-sm">
            <button type="button" className="compliance-action" aria-haspopup="dialog" onClick={() => setQueue("Open work")}>
              {items.length + (items.length === 1 ? " open item" : " open items")}
            </button>
            {!!urgent.length && <button type="button" className="compliance-action" aria-haspopup="dialog" onClick={() => setQueue("Urgent work")}>
              {urgent.length} urgent
            </button>}
          </div>
          {queue && <Drawer open title={queue} onClose={() => setQueue(undefined)}>
            <ul className="divide-y divide-border">
              {(queue === "Urgent work" ? urgent : items).map(item => <li key={item.id} className="grid gap-1 py-2">
                <a href={item.href}>{item.title}</a>
                <span className="text-sm text-muted-foreground">{item.type} / {item.reason}</span>
              </li>)}
            </ul>
          </Drawer>}
        </div>
        <div role="group" aria-label="Assignment scope" className="flex flex-wrap gap-2">
          <button className={scope === "mine" ? "btn-primary" : "btn-secondary"} disabled={!mine.length}
            aria-pressed={scope === "mine"} onClick={() => setChoice("mine")}>My items ({mine.length})</button>
          <button className={scope === "team" ? "btn-primary" : "btn-secondary"}
            aria-pressed={scope === "team"} onClick={() => setChoice("team")}>All team items ({all.length})</button>
        </div>
        {!mine.length && <p className="text-sm text-muted-foreground">
          No open assignments matched your account. Showing team items.
        </p>}
        {counts.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Open items by type">
            {counts.map(([type, n]) => (
              <li key={type}>
                <a className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-sm" href={"?scope="+scope+"&f.Type="+encodeURIComponent(type)} title={"Show " + type.toLowerCase() + " items"}>{type} <span className="font-semibold tabular-nums">{n}</span></a>
              </li>
            ))}
          </ul>
        )}
      </Surface>
      <Surface as="section" aria-label="Open items" className="grid min-w-0 grid-cols-1 gap-3">
        <RecordTable<OpenItem> rows={items} label="Item" urlKey="my-items" exportName="my-open-items" savedViews
          status={item => item.reason}
          columns={[{ label: "Type", render: item => item.type, sortValue: item => item.type, filter: item => item.type }]}
          searchText={item => [item.type, item.reason, item.detail].join(" ")}
          renderTitle={item => (
            <div className="grid gap-0.5" data-open-item={item.type}>
              <a href={item.href} title={item.type === "Control" ? "Open playbook" : "Open record"} className="font-semibold">{item.title}</a>
              <span className="text-xs text-muted-foreground">{item.detail}</span>
            </div>
          )}
          />
      </Surface>
      <OwnerDigestPanel lists={lists} today={today} href={href}/>
    </div>
  );
}

export default MyItems;
