import { Inbox } from "lucide-react";
import Surface from "@/components/primitives/Surface";
import { EmptyState, RecordTable } from "@/components/ui/empty-state";
import { openItems, type OpenItem, type OpenItemLists } from "@/lib/remediation";
import { StatusChip } from "../components/StatusChip";
import { OwnerDigestPanel } from "./OwnerDigest";

export interface MyItemsProps {
  /** Lists this role can read. A list the role cannot read is left out. */
  lists: OpenItemLists;
  /** Today as YYYY-MM-DD. */
  today: string;
  href?: (key: string) => string;
}

const TYPES = ["Action", "Control", "Evidence", "Risk", "Access review", "Auditor request"] as const;

/** One queue of open work across modules, most urgent first. Filter by owner and save the view as yours. */
export function MyItems({ lists, today, href }: MyItemsProps) {
  const items = openItems(lists, today, href);
  const counts = TYPES.map(type => [type, items.filter(item => item.type === type).length] as const).filter(([, n]) => n > 0);
  const urgent = items.filter(item => ["Overdue", "Failed test", "Review overdue", "Acceptance expired"].includes(item.reason)).length;
  return (
    <div className="grid gap-4" data-my-items={items.length}>
      <Surface as="section" aria-labelledby="my-items-title" className="grid gap-3">
        <div className="grid gap-1">
          <h2 id="my-items-title" className="!m-0">Open work</h2>
          <p className="!m-0 text-sm text-muted-foreground">
            {items.length
              ? items.length + (items.length === 1 ? " open item" : " open items") + (urgent ? ", " + urgent + " urgent." : ".") +
                " Choose your name in the owner filter, then save the view to keep it as your list."
              : "Nothing is waiting. Failed tests, stale evidence, due reviews and open actions appear here."}
          </p>
        </div>
        {counts.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Open items by type">
            {counts.map(([type, n]) => (
              <li key={type} className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-sm">
                <span>{type}</span><span className="font-semibold tabular-nums">{n}</span>
              </li>
            ))}
          </ul>
        )}
      </Surface>
      <OwnerDigestPanel lists={lists} today={today} href={href}/>
      <Surface as="section" aria-label="Open items" className="grid gap-3">
        <RecordTable<OpenItem> rows={items} label="Item" urlKey="my-items" exportName="my-open-items" savedViews
          status={item => item.reason}
          columns={[{ label: "Type", render: item => item.type, sortValue: item => item.type, filter: item => item.type }]}
          searchText={item => [item.type, item.reason, item.detail].join(" ")}
          empty={<EmptyState icon={Inbox} title="All clear" message="Review the latest test results in Controls." action="Open Controls" onAction={() => location.assign("/controls")}/>}
          renderTitle={item => (
            <div className="grid gap-0.5" data-open-item={item.type}>
              <a href={item.href} className="font-semibold">{item.title}</a>
              <span className="text-xs text-muted-foreground">{item.detail}</span>
            </div>
          )}
          actions={item => item.type === "Control"
            ? <a href={item.href} className="text-xs font-semibold">Open playbook</a>
            : <StatusChip label={item.type}/>} />
      </Surface>
    </div>
  );
}

export default MyItems;
