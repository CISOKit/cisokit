import { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { formatDateTime } from "@/lib/format";
import { api } from "../../api";
import "../risk-register/drill.css";

type Entry = { id:string; updated:string; section:string; action:string; actor:string; href?:string; read:boolean };
type Feed = { unread:number; total:number; items:Entry[] };

export function ActivityInbox() {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState(false);
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [count, setCount] = useState<number>();
  const [feed, setFeed] = useState<Feed>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    if (!open) {
      const poll = () => {
        if (document.hidden) return;
        api<Feed>("activity?count=1").then(data => { if (active) setCount(data.unread); })
          .catch(() => { if (active) setCount(undefined); });
      };
      poll();
      const timer = window.setInterval(poll, 60000);
      return () => { active = false; window.clearInterval(timer); };
    }
    setFeed(undefined);
    setError("");
    const timer = window.setTimeout(async () => {
      try {
        const data = await api<Feed>("activity?history=" + Number(history) + "&offset=" + offset + "&q=" + encodeURIComponent(query));
        if (active) { setFeed(data); if (!history) setCount(data.unread); }
      } catch { if (active) setError("Activity could not be loaded."); }
    }, 200);
    return () => { active = false; window.clearTimeout(timer); };
  }, [open, history, offset, query, refresh]);

  async function mark(ids:string[]) {
    setSaving(true);
    try {
      await api("activity/read", {ids});
      setRefresh(n => n + 1);
    } catch { setError("Could not mark these notifications as read. Refresh and try again."); }
    finally { setSaving(false); }
  }
  const unread = feed?.items.filter(e => !e.read).map(e => e.id) ?? [];
  return <>
    <button type="button" className="inline-flex items-center gap-1" aria-label={"Notifications and activity" +
      (count === undefined ? "" : ", " + count + " unread")} title="Notifications and activity"
      onClick={() => setOpen(true)}><Bell size={18}/>{!!count && <strong>{count}</strong>}</button>
    <Sheet open={open} title="Notifications and activity" onClose={() => setOpen(false)}>
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Feed" className="inline-flex gap-0.5 rounded-lg border border-border/60 bg-muted p-0.5">
            {[false,true].map(mode => <button key={String(mode)} type="button" aria-pressed={history === mode}
              className={"!w-auto !rounded-md !border-0 !px-3 !py-1.5 !text-sm !font-medium " + (history === mode ? "!bg-card !text-foreground shadow-sm" : "!bg-transparent !text-muted-foreground hover:!text-foreground")}
              onClick={() => {setHistory(mode); setQuery(""); setOffset(0);}}>{mode ? "Activity history" : "Notifications"}</button>)}
          </div>
          <button type="button" className="drill-quiet" onClick={() => setRefresh(n => n+1)}>Refresh</button>
        </div>
        <p>{history ? "Workspace changes visible to your role, newest first." :
          "Updates from others among the latest 200 workspace events."}</p>
        <label>Filter by section, action, actor or record ID
          <input type="search" maxLength={100} value={query} onChange={e => {setOffset(0); setQuery(e.target.value);}}/>
        </label>
        {error && <p role="alert">{error}</p>}
        {!feed && !error && <p role="status">Loading updates…</p>}
        {feed && <>
          {!history && !!unread.length && <button disabled={saving} onClick={() => mark(unread)}>Mark this page as read</button>}
          {!feed.total && <p role="status">{query ? "No matching updates." : "No updates yet."}</p>}
          <ol className="divide-y divide-border">
            {feed.items.map(item => <li className="grid gap-1 py-3" key={item.id}>
              <div className="font-semibold">{!history && !item.read && "Unread · "}
                {item.href ? <a href={item.href}>{item.section} · {item.action}</a> : item.section + " · " + item.action}</div>
              <small>{item.actor} · {formatDateTime(item.updated)}
                {item.href?.includes("#") && <span className="block break-all">Record {item.href.split("#")[1]}</span>}
              </small>
              {!history && !item.read && <button type="button" className="drill-quiet" disabled={saving} onClick={() => mark([item.id])}>Mark read</button>}
            </li>)}
          </ol>
          {(offset > 0 || feed.total > 25) && <div className="flex items-center gap-2">
            <button type="button" className="drill-quiet" disabled={!offset} onClick={() => setOffset(offset-25)}>Previous</button>
            <span>{offset+1} to {offset+feed.items.length} of {feed.total}</span>
            <button type="button" className="drill-quiet" disabled={offset+25 >= feed.total} onClick={() => setOffset(offset+25)}>Next</button>
          </div>}
        </>}
      </div>
    </Sheet>
  </>;
}
