import { useMemo, useState } from "react";
import { Download, Mail, Printer } from "lucide-react";
import Surface from "@/components/primitives/Surface";
import { downloadCsv } from "@/lib/csv-cell";
import {
  DIGEST_CATEGORIES, DIGEST_DISCLAIMER, digestCsv, digestHtml, digestSummary, ownerDigest, type DigestLists,
} from "@/lib/owner-digest";
import { StatusChip } from "../components/StatusChip";

const BUTTON = "!inline-flex !w-auto items-center gap-1.5 !rounded-md !border !px-3 !py-1.5 !text-sm !font-semibold";
const PRIMARY = BUTTON + " !border-primary !bg-primary !text-primary-foreground";
const SECONDARY = BUTTON + " !border-border !bg-card !text-foreground hover:!border-border-strong";

function openHtml(html: string, print: boolean) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const view = window.open(url, "_blank");
  if (!view) {
    // Pop-ups blocked: save the file instead so the export still works.
    const a = document.createElement("a");
    a.href = url;
    a.download = "weekly-owner-digest.html";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } else if (print) view.addEventListener?.("load", () => view.print());
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/**
 * Weekly Owner Digest: open work grouped by owner, as a CSV or a print summary.
 */
export function OwnerDigestPanel({ lists, today, href }: { lists: DigestLists; today: string; href?: (key: string) => string }) {
  const digests = useMemo(() => ownerDigest(lists, today, href), [lists, today, href]);
  // "Urgent" is a view over every category, opened from the owner's urgent badge.
  const [category, setCategory] = useState<Record<string,typeof DIGEST_CATEGORIES[number] | "Urgent" | "">>({});
  const itemsFor = (d: (typeof digests)[number], c: string) => c === "Urgent" ? d.items.filter(i => i.urgent) : d.items.filter(i => i.category === c);
  const [owner, setOwner] = useState("");
  const shown = owner ? digests.filter(d => d.owner === owner) : digests;
  const total = shown.reduce((n, d) => n + d.items.length, 0);
  const origin = typeof location === "undefined" ? "" : location.origin;
  const stamp = today.replace(/-/g, "");
  return <Surface as="section" aria-labelledby="owner-digest-title" className="grid min-w-0 grid-cols-1 gap-4" data-owner-digest={digests.length}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="grid gap-1">
        <h2 id="owner-digest-title" className="!m-0 inline-flex items-center gap-2"><Mail size={18} aria-hidden="true"/>Weekly Owner Digest</h2>
        <p className="!m-0 text-sm text-muted-foreground">
          {digests.length
            ? "One summary per owner: controls to test, evidence to refresh, open actions, auditor requests and access decisions. Download it and share it yourself."
            : "Nothing is waiting this week. The digest fills in as tests fail, evidence ages and work is assigned."}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {digests.length > 1 && <select aria-label="Digest owner" value={owner} onChange={e => setOwner(e.target.value)}
          className="!w-auto max-w-full rounded-full border border-border bg-card !py-1 !pl-3 !pr-8 text-xs font-semibold">
          <option value="">All owners ({digests.length})</option>
          {digests.map(d => <option key={d.owner} value={d.owner}>{d.owner} ({d.items.length})</option>)}
        </select>}
        <button type="button" className={PRIMARY} disabled={!total} data-digest-export="csv"
          onClick={() => downloadCsv(digestCsv(shown, today, origin), "weekly-owner-digest-" + stamp + ".csv")}>
          <Download size={15} aria-hidden="true"/>Download CSV
        </button>
        <button type="button" className={SECONDARY} disabled={!total} data-digest-export="html"
          onClick={() => openHtml(digestHtml(shown, today, origin), false)}>
          <Mail size={15} aria-hidden="true"/>Open summary
        </button>
        <button type="button" className={SECONDARY} disabled={!total} data-digest-export="print"
          onClick={() => openHtml(digestHtml(shown, today, origin), true)}>
          <Printer size={15} aria-hidden="true"/>Print
        </button>
      </div>
    </div>
    {shown.length > 0 && <ul className="!m-0 grid grid-cols-1 list-none gap-3 !p-0 md:grid-cols-2 xl:grid-cols-3" aria-label="Digest by owner">
      {shown.map(d => <li key={d.owner} data-digest-owner={d.owner}
        className="grid grid-cols-1 content-start gap-2 rounded-lg border border-border bg-card p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="!m-0 truncate !text-sm !font-semibold">{d.owner}</h3>
          {d.urgent > 0 ? (
            <button className="metric-count" type="button" aria-pressed={category[d.owner] === "Urgent"} data-digest-urgent={d.owner}
              title={category[d.owner] === "Urgent" ? "Show all items for " + d.owner : "Show urgent items for " + d.owner}
              onClick={() => setCategory(prev => ({...prev,[d.owner]:prev[d.owner] === "Urgent" ? "" : "Urgent"}))}>
              <StatusChip label={d.urgent + " urgent"} tone="danger"/>
            </button>
          ) : <StatusChip label="On track" tone="success"/>}
        </div>
        <p className="!m-0 text-xs text-muted-foreground">{digestSummary(d)}</p>
        <dl className="!m-0 grid grid-cols-3 gap-1 sm:grid-cols-5 text-center">
          {DIGEST_CATEGORIES.map(c => <div key={c} className="grid min-w-0 grid-cols-1 gap-0.5 rounded-md bg-surface px-1 py-1.5" title={c}>
            <dt className="truncate text-[11px] leading-tight text-muted-foreground">{c.split(" ")[0]}</dt>
            <dd className="!m-0 text-sm font-semibold tabular-nums">
              <button className="metric-count" type="button" title={"Show " + c.toLowerCase() + " for " + d.owner}
                aria-label={d.counts[c] + " " + c + " for " + d.owner} aria-pressed={category[d.owner] === c}
                onClick={() => setCategory(prev => ({...prev,[d.owner]:prev[d.owner] === c ? "" : c}))}>{d.counts[c]}</button>
            </dd>
          </div>)}
        </dl>
        <ul className="!m-0 grid grid-cols-1 list-none gap-1 !p-0 text-sm">
          {category[d.owner] && <li className="text-xs">{category[d.owner]} ({itemsFor(d, category[d.owner]!).length})</li>}
          {(category[d.owner] ? itemsFor(d, category[d.owner]!) : d.items.slice(0, 4)).map(i => <li key={i.category + i.href} className="flex items-baseline justify-between gap-2">
            <a href={i.href} className="min-w-0 truncate">{i.title}</a>
            <span className={"shrink-0 text-xs " + (i.urgent ? "font-semibold text-danger" : "text-muted-foreground")}>{i.status}</span>
          </li>)}
          {!category[d.owner] && d.items.length > 4 && <li className="text-xs text-muted-foreground">{d.items.length - 4} more in the export</li>}
        </ul>
      </li>)}
    </ul>}
    <p className="!m-0 text-xs text-muted-foreground">{DIGEST_DISCLAIMER}</p>
  </Surface>;
}

export default OwnerDigestPanel;
