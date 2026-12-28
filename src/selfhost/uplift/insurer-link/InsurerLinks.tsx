import { useEffect, useState } from "react";
import Surface from "@/components/primitives/Surface";
import { api, RequestError } from "../../api";
import { DrillLink } from "../risk-register/Drill";

const labels: Record<string, string> = {
  readiness: "Requirements covered in the assessed scope",
  operations: "Active controls with a passing test within cadence",
  coverage: "Active controls linked to attached evidence",
};
type Preview = { summaries: Record<string, number>; disclaimer: string };
type Report = Preview & { createdAt: number; expiresAt: number };
type Link = Report & { id: string; status: string; views: number; lastViewed?: number };
type List = { links: Link[]; enabled: boolean };
/** Staff only: where each shared percentage comes from. The public report never links. */
const sources: Record<string, { href: string; hint: string }> = {
  readiness: { href: "/control-crosswalk", hint: "Open the crosswalk" },
  operations: { href: "/controls", hint: "Open controls" },
  coverage: { href: "/evidence-mapping", hint: "Open evidence mapping" },
};
const date = (at: number) => new Date(at).toLocaleString();

function Summary({ summaries, disclaimer, linked }: Preview & { linked?: boolean }) {
  if (linked) return <div className="grid gap-3 rounded-lg border p-4">
    <ul className="drill-tiles">{Object.entries(summaries).map(([key, value]) => <li key={key} className="grid">
      {sources[key] ? <DrillLink href={sources[key].href} label={labels[key]} value={value + "%"} hint={sources[key].hint + " (current records)"} testid={"insurer-" + key}
        title="Shared value. The link opens the current records behind it."/> :
        <div className="drill-tile"><span className="drill-tile-label">{labels[key]}</span><span className="drill-tile-value">{value}%</span></div>}
    </li>)}</ul>
    <p className="text-sm text-muted-foreground">{disclaimer}</p>
  </div>;
  return <div className="grid gap-3 rounded-lg border p-4">
    <dl className="grid gap-3">{Object.entries(summaries).map(([key, value]) =>
      <div key={key} className="flex items-center justify-between gap-4">
        <dt>{labels[key]}</dt><dd className="text-xl font-semibold tabular-nums">{value}%</dd>
      </div>)}</dl>
    <p className="text-sm text-muted-foreground">{disclaimer}</p>
  </div>;
}

export function InsurerReport({ token }: { token: string }) {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState("");
  useEffect(() => {
    const unavailable = () => setError("This link is unavailable. Ask the sender for a new link.");
    if (!token) return unavailable();
    api<Report>("public/insurer-readiness", { token }).then(setReport).catch(e => e instanceof RequestError && e.status === 404 ? unavailable() :
      setError("Could not load the report. Reopen the original link to try again."));
  }, [token]);
  useEffect(() => {
    if (!report) return;
    let timer: number;
    function checkExpiry(end: number) {
      const remaining = end - Date.now();
      if (remaining <= 0) setError("Access has expired. Ask the sender for a new link.");
      else timer = window.setTimeout(() => checkExpiry(end), Math.min(2147483647, remaining));
    }
    checkExpiry(report.expiresAt);
    return () => clearTimeout(timer);
  }, [report]);
  return <main className="mx-auto grid max-w-2xl gap-4 px-5 py-12">
    <p className="text-sm font-medium">CISOKit · Read only</p>
    <h1 className="text-2xl font-semibold">Cyber insurance readiness</h1>
    {error ? <p role="alert">{error}</p> : report ? <>
      <p>Snapshot taken {date(report.createdAt)} · Access ends {date(report.expiresAt)}</p>
      <Summary {...report} />
    </> : <p role="status">Checking access…</p>}
  </main>;
}

export function InsurerLinks() {
  const [list, setList] = useState<List>();
  const [preview, setPreview] = useState<Preview>();
  const [selected, setSelected] = useState<string[]>([]);
  const [days, setDays] = useState(7);
  const [issued, setIssued] = useState<{ link: Link; url: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copy, setCopy] = useState("");

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await work(); }
    catch (e) {
      if (e instanceof RequestError && e.status === 409) {
        setPreview(undefined);
        setError("The figures changed. Preview the latest values before creating a link.");
      } else setError("Could not confirm the request. Refresh the link list and try again.");
    } finally { setBusy(false); }
  }
  const refresh = () => run(async () => setList(await api<List>("insurer-links")));
  useEffect(() => { void refresh(); }, []);
  const summaries = Object.fromEntries(Object.entries(preview?.summaries ?? {}).filter(([key]) => selected.includes(key)));

  return <Surface as="section" className="grid min-w-0 gap-4">
    <h2>Cyber insurer links</h2>
    <p>Share a read-only snapshot. Anyone with the link can see the selected percentages until access ends.
      Files, names and individual records stay private. No email is sent.</p>
    <div className="flex flex-wrap gap-2">
      <button disabled={busy || !list?.enabled || !!issued} onClick={() => run(async () => {
        setSelected([]);
        setPreview(await api<Preview>("insurer-links/preview"));
      })}>Preview summaries</button>
      <button className="drill-quiet" disabled={busy} onClick={refresh}>Refresh links</button>
    </div>
    {list && !list.enabled && <p>Configure a secure public origin to create links.</p>}
    {error && <p role="alert">{error}</p>}
    {preview && <fieldset disabled={busy} className="grid gap-3">
      <legend className="font-medium">Choose only what the insurer needs</legend>
      {Object.entries(labels).map(([key, label]) => <label key={key} className="flex items-center gap-2">
        <input type="checkbox" disabled={preview.summaries[key] == null} checked={selected.includes(key)}
          onChange={e => setSelected(e.target.checked ? [...selected, key] : selected.filter(k => k !== key))} />
        {label} · {preview.summaries[key] == null ? "No data" : preview.summaries[key] + "%"}
      </label>)}
      {!!selected.length && <><h3>Recipient preview</h3><Summary summaries={summaries} disclaimer={preview.disclaimer} /></>}
      <label>Access duration <select value={days} onChange={e => setDays(Number(e.target.value))}>
        {[1, 7, 30].map(n => <option key={n} value={n}>{n} {n === 1 ? "day" : "days"}</option>)}
      </select></label>
      <div className="flex gap-2">
        <button disabled={!selected.length} onClick={() => run(async () => {
          const result = await api<{ link: Link; url: string }>("insurer-links", { days, summaries });
          setIssued(result);
          setCopy("");
          setPreview(undefined);
          setList(current => current && ({ ...current, links: [result.link, ...current.links] }));
        })}>Create link</button>
        <button className="drill-quiet" onClick={() => setPreview(undefined)}>Cancel</button>
      </div>
    </fieldset>}
    {issued && <div className="grid min-w-0 gap-2 rounded-lg border p-4">
      <label>Copy link {issued.link.id.slice(0, 8)} now. This address is shown once.
        <input className="w-full" readOnly value={issued.url} onFocus={e => e.target.select()} />
      </label>
      <div className="flex gap-2">
        <button onClick={async () => {
          try { await navigator.clipboard.writeText(issued.url); setCopy("Link copied."); }
          catch { setCopy("Select the address and copy it manually."); }
        }}>Copy link</button>
        <button className="drill-quiet" onClick={() => setIssued(undefined)}>Dismiss</button>
      </div>
      <p role="status">{copy}</p>
    </div>}
    {list && !list.links.length && <p>No links created yet.</p>}
    {list?.links.map(link => <div key={link.id} className="grid gap-2 border-t pt-3">
      <p>Link {link.id.slice(0, 8)} · <strong>{link.expiresAt <= Date.now() && link.status === "Active" ? "Expired" : link.status}</strong>
        {" · "}Created {date(link.createdAt)} · Expires {date(link.expiresAt)}</p>
      <p>{link.views} views{link.lastViewed ? " · Last viewed " + date(link.lastViewed) : ""}</p>
      <details><summary>Shared summaries</summary><Summary {...link} linked /></details>
      {link.status === "Active" && link.expiresAt > Date.now() &&
        <button aria-label={"Revoke link " + link.id.slice(0, 8)} className="drill-quiet justify-self-start" disabled={busy} onClick={() => run(async () => {
          const updated = await api<Link>("insurer-links/" + link.id + "/revoke", {});
          setList({ ...list, links: list.links.map(row => row.id === link.id ? updated : row) });
          if (issued?.link.id === link.id) setIssued(undefined);
        })}>Revoke link</button>}
    </div>)}
  </Surface>;
}
