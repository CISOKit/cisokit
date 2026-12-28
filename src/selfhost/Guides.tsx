import { trapDialogFocus } from "@/components/ui/drawer";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import Surface from "@/components/primitives/Surface";
import "./guides.css";

import { StatusChip } from "./components/StatusChip";
type Result = { status?:string; href: string; title: string; section: string; text?: string; event?: string };
/** A palette quick action. An action with an event runs in place instead of following its link. */
export type QuickAction = { title: string; href: string; detail: string; event?: string };
/** Window event that opens the help panel on its keyboard shortcuts. */
export const SHORTCUTS_EVENT = "cisokit:shortcuts";
declare const __GUIDES__: { group: string; slug: string; file: string; title: string; blocks: string[] }[];
const guides = __GUIDES__;
const anchor = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const path = (slug: string) => slug === "workspace" ? "/help" : "/help/" + slug;
const blocks = guides.map(g => ({
  ...g, parts: g.blocks.map((text, i) => ({
    id: text.startsWith("## ") ? anchor(text) : "block-" + i, text,
  })),
}));
const topics = blocks.flatMap(g => g.parts.map(({ id, text }) => ({
  href: path(g.slug) + "#" + id, section: "Guide", title: g.title, text,
})));
import { helpFor } from "./help-links";
export { helpFor };

// Recent palette picks (pages and guides only) stay in this browser. Entries are
// validated on read because local storage is not trusted input.
const RECENT_KEY = "cisokit.search.recent";
const RECENT_LIMIT = 5;
function readRecent(): Result[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is Result =>
      !!item && typeof item.href === "string" && item.href.startsWith("/") && !item.href.startsWith("//") &&
      typeof item.title === "string" && typeof item.section === "string").slice(0, RECENT_LIMIT)
      .map(({ href, title, section }) => ({ href, title: title.slice(0, 120), section: section.slice(0, 40) }));
  } catch { return []; }
}
function remember(hit: Result) {
  try {
    const entry = { href: hit.href, title: hit.title, section: hit.section };
    const next = [entry, ...readRecent().filter(item => item.href !== hit.href)].slice(0, RECENT_LIMIT);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* Storage can be disabled. Recents are optional. */ }
}

// Render text only. A link must resolve to an exact entry in the bundled manifest.
function inline(text: string) {
  return text.split(/(\x60[^\x60]+\x60|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g).map((part, i) => {
    if (part.startsWith("\x60") && part.endsWith("\x60")) return <code key={i}>{part.slice(1,-1)}</code>;
    if (part.startsWith("**")) return <b key={i}>{part.slice(2,-2)}</b>;
    const link = part.match(/^\[([^\]]+)\]\(([^)#]+)(?:#([^)]+))?\)$/);
    if (!link) return part;
    const target = blocks.find(g => (g.file === link[2] || g.file === "guides/"+link[2]) && (!link[3] || g.parts.some(p => p.id === link[3])));
    return target ? <a key={i} href={path(target.slug) + (link[3] ? "#" + link[3] : "")}>{link[1]}</a> : link[1];
  });
}

function Block({ text, id }: { text: string; id: string }) {
  if (text.startsWith("## ")) return <h3 id={id}>{inline(text.slice(3))}</h3>;
  if (text.startsWith("\x60\x60\x60")) return <pre id={id}><code>{text.split("\n").slice(1,-1).join("\n")}</code></pre>;
  if (text.startsWith("|")) return <div id={id} className="guide-table" role="region" aria-label="Guide table" tabIndex={0}>
    <table><tbody>{text.split("\n").filter((_, r) => r !== 1).map((line, r) =>
      <tr key={r}>{line.split("|").slice(1, -1).map((cell, c) =>
        r ? <td key={c}>{inline(cell.trim())}</td> : <th key={c}>{inline(cell.trim())}</th>)}</tr>)}</tbody></table>
  </div>;
  if (/^(?:\d+\. |- )/.test(text)) {
    const List = text.startsWith("-") ? "ul" : "ol";
    return <List id={id}>{text.split(/\n(?=\d+\. |- )/).map((line,i) =>
      <li key={i}>{inline(line.replace(/^(?:\d+\. |- )/, ""))}</li>)}</List>;
  }
  return <p id={id}>{inline(text)}</p>;
}

export function Guides() {
  const slug = location.pathname.split("/")[2] || "workspace";
  const current = blocks.find(g => g.slug === slug);
  return <Surface>
    <h2>Workspace guides</h2>
    {location.pathname.split("/")[2] ? <a href="/help">All guides</a> : <nav aria-label="Workspace guides" className="guide-links">
      {[...new Set(guides.map(g => g.group))].map(group => <div key={group}>
        <h3>{group}</h3>
        {guides.filter(g => g.group === group).map(g => <a key={g.slug}
          aria-current={slug === g.slug ? "page" : undefined} href={path(g.slug)}>{g.title}</a>)}
      </div>)}
    </nav>}
    {current ? <article className="guide">
      <h2>{current.title}</h2>
      <div className="guide-toc">{current.parts.filter(p => p.text.startsWith("## ")).map(p =>
        <a key={p.id} href={(location.pathname==="/help" ? "/help" : "") + "#" + p.id}>{p.text.slice(3)}</a>)}</div>
      {current.parts.map(p => <Block key={p.id} {...p} />)}
    </article> : <p>Guide unavailable. Choose a guide above.</p>}
  </Surface>;
}

/** Short guide list for the palette and the help panel. */
export function guideJumps(limit = 4): Result[] {
  return guides.slice(0, limit).map(g => ({ title: g.title, section: g.group, href: path(g.slug) }));
}

export function WorkspaceSearch({ pages, guidesOnly = false, samplePages = [], actions = [] }: {
  pages: string[][]; guidesOnly?: boolean; samplePages?: string[][]; actions?: QuickAction[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<Result[]>([]);
  const [mac, setMac] = useState(false);
  const [records, setRecords] = useState<Result[]>();
  const [failed, setFailed] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  function show() {
    if (!dialog.current?.open) {
      const active = document.activeElement;
      trigger.current = active instanceof HTMLElement && active !== document.body ? active : button.current;
      setRecent(readRecent());
      setOpen(true);
    }
    dialog.current?.showModal();
    input.current?.focus();
  }
  useEffect(() => {
    setMac(/mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent));
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" ||
          (event.key === "/" && !event.altKey && !event.ctrlKey && !event.metaKey &&
           !(event.target as HTMLElement).closest("input,textarea,select,[contenteditable]"))) {
        event.preventDefault();
        show();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const term = query.trim().toLowerCase();
  useEffect(() => {
    setFailed(false);
    setRecords(undefined);
    if (guidesOnly || term.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/search", {
          method: "POST", signal: controller.signal, cache: "no-store",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: term }),
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!controller.signal.aborted) setRecords(data);
      } catch { if (!controller.signal.aborted) setFailed(true); }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [term, guidesOnly]);
  const matches = (text: string) => term.split(/\s+/).every(word => text.toLowerCase().includes(word));
  const routes = pages.filter(([,title]) => matches(title)).map(([key,title]) =>
    ({ title, section: "Page", href: "/" + key }));
  const rank = (item: Result) => ["sample","audit pack"].includes(term) && item.href.startsWith("/help/first-audit-sample#") ? 3 : matches(item.title) ? 2 : item.text?.startsWith("## ") ? 1 : 0;
  const docs = term ? topics.filter(g => matches(g.title + " " + g.text))
    .sort((a,b) => rank(b) - rank(a))
    .filter((hit,i,all) => all.findIndex(other => other.title === hit.title) === i) : [];
  // Before typing: recent picks, then quick jumps to pages, the sample workspace or guides.
  // These render only while the palette is open so closed markup stays small.
  const jumps: Result[] = [
    ...pages.slice(0, 6).map(([key,title]) => ({ title, section: "Page", href: "/" + key })),
    ...samplePages.slice(0, 3).map(([slug,title]) => ({ title, section: "Sample workspace", href: "/sample/" + slug })),
    ...(pages.length ? [] : guideJumps()),
  ];
  const quick: Result[] = actions.map(({ title, href, detail, event }) => ({ title, href, section: detail, event }));
  const groups: [string, Result[]][] = !term
    ? (open ? [["Quick actions", quick], ["Recent", recent], ["Quick jumps", jumps]] : [])
    : [["Actions", quick.filter(a => matches(a.title + " " + a.section))], ["Pages", routes], ["Records", records || []], ["Guides", docs]];
  if (term.length >= 2 && samplePages.length) {
    groups.push(["Open in sample workspace", samplePages.filter(([slug,title])=>matches(slug+" "+title))
      .map(([slug,title])=>({title,section:"Read only",href:"/sample/"+slug}))]);
  }
  if (term.length >= 2 && (guidesOnly || records) && groups.every(([,items])=>!items.length)) {
    const words = term.split(/\s+/);
    const suggestions = topics.filter(t=>t.text?.startsWith("## ")).map(item=>({
      item, score:words.filter(word=>(item.title+" "+item.text).toLowerCase().includes(word.slice(0,3))).length
    })).filter(hit=>hit.score>0).sort((a,b)=>b.score-a.score).slice(0,3);
    if (suggestions.length) groups.push(["Related guide sections",suggestions.map(hit=>hit.item)]);
  }
  // Record titles never go to local storage, so a shared browser keeps no workspace data after sign out.
  const pick = (group: string, hit: Result, event?: ReactMouseEvent) => {
    if (hit.event) {
      event?.preventDefault();
      dialog.current?.close();
      window.dispatchEvent(new CustomEvent(hit.event));
      return;
    }
    if (!["Records", "Actions", "Quick actions"].includes(group)) remember(hit);
    dialog.current?.close();
  };
  const placeholder = guidesOnly ? "Search guides..." : "Search controls, evidence, guides...";
  return <div className="workspace-search" role="search">
    <button ref={button} type="button" className="search-trigger" title="Search the workspace (Ctrl or Command + K)" onClick={show} aria-label="Search" aria-keyshortcuts="Control+K Meta+K">
      <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.75"/><path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"/></svg>
      <span className="search-trigger-label">{placeholder}</span>
      <kbd>{mac ? "⌘K" : "Ctrl+K"}</kbd>
    </button>
    <dialog ref={dialog} aria-label="Search the workspace" onClose={() => {
      setQuery(""); setOpen(false);
      (trigger.current?.isConnected ? trigger.current : button.current)?.focus({ preventScroll: true });
    }} onKeyDown={e => {
      trapDialogFocus(e);
      const hits = Array.from(dialog.current!.querySelectorAll("a"));
      if (!hits.length) return;
      if (e.key === "Enter" && e.target === input.current && term) hits[0].click();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const i = hits.indexOf(document.activeElement as HTMLAnchorElement);
        hits[(i + (e.key === "ArrowDown" ? 1 : i < 0 ? 0 : -1) + hits.length) % hits.length].focus();
      }
    }}>
      <div className="search-line">
        <input ref={input} type="search" aria-label={guidesOnly ? "Search guides" : "Search records and guides"} maxLength={100}
          placeholder={guidesOnly ? "Search guides" : "Search pages, records and guides"} value={query} onChange={e => {
            if (e.target.value.trim().toLowerCase() !== term) setRecords(undefined);
            setQuery(e.target.value);
          }}
          onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); dialog.current?.close(); } }} />
        <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <div className="search-hits">
        <p role="status">{!term ? "" : guidesOnly ? (!docs.length ? "No matching guides." : "") : failed ? "Records unavailable. Try again." : term.length < 2 ? "Type at least two characters to search records." :
          !records ? "Searching records..." : groups.every(([,items]) => !items.length) ? "No matches." : ""}</p>
        {groups.map(([name,items]) => items.length > 0 && <section key={name}>
          <h3>{name}</h3>
          {items.slice(0, name === "Quick actions" ? 8 : 5).map(hit => <div key={hit.href} className="search-result"><a href={hit.href} onClick={e => pick(name, hit, e)}
            data-quick-action={name.endsWith("ctions") ? "" : undefined}>
            {hit.title} <StatusChip inline label={hit.status}/><small>{hit.text ? hit.text.replace(/^## /, "").slice(0,110) : hit.section}</small>
          </a>
          {name==="Records" && <a className="search-help" href={helpFor(hit.href.slice(1).split("#")[0])}
            onClick={()=>dialog.current?.close()}>How this works</a>}
          </div>)}
        </section>)}
      </div>
      <p className="search-keys" aria-hidden="true"><kbd>&uarr;</kbd><kbd>&darr;</kbd> to move <kbd>Enter</kbd> to open <kbd>Esc</kbd> to close</p>
    </dialog>
  </div>;
}
