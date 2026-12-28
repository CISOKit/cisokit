import { useEffect, useState } from "react";
import Surface from "@/components/primitives/Surface";
import { formatDateTime } from "@/lib/format";
import { api, RequestError } from "../../api";
import "../risk-register/drill.css";

type Review = {
  published:boolean; requestsOnly:boolean; revision:string|null; status:boolean; actor?:string; updated?:string;
  items:{key:string; title:string; type:string; text?:string; linked?:boolean; selected:boolean}[];
};

export function PublicationPanel() {
  const [page, setPage] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    api<Review>("trust/publication").then(setPage).catch(() => setError("Could not load publication settings."));
  }, []);
  async function save(published:boolean) {
    if (!page) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await api("trust/publication", {published, revision:page.revision, status:page.status,
        keys:page.items.filter(i => i.selected).map(i => i.key)});
      location.reload();
    } catch (e) {
      setError(e instanceof RequestError && e.status === 409 ? "The publication or a selected document changed. Reload to review it." :
        "Could not confirm the publication change. Reload to check the live state.");
      setBusy(false);
    }
  }
  return <Surface>
    <section className="grid gap-3" aria-labelledby="publication-title">
      <h2 id="publication-title">Public page</h2>
      {error && <p role="alert">{error} <a href="/trust">Reload</a></p>}
      {!page && !error && <p role="status">Loading publication settings…</p>}
      {page && <>
        <div className="flex flex-wrap items-center gap-3">
          <strong>{page.published ? "Published" : page.requestsOnly ? "Unpublished · requests open" : "Unpublished · requests closed"}</strong>
          {page.updated && <small>Last decision by {page.actor} · {formatDateTime(page.updated)}</small>}
          {page.published && <>
            <a href="/public" target="_blank" rel="noreferrer">Open public page</a>
            <button className="drill-quiet" onClick={async () => {
              try { await navigator.clipboard.writeText(location.origin + "/public"); setNotice("Public link copied."); }
              catch { setNotice("Copy this link manually: " + location.origin + "/public"); }
            }}>Copy public link</button>
          </>}
        </div>
        {notice && <p role="status">{notice}</p>}
        <p>Approve each item visitors may see. Editing a statement removes it from publication and ends access to that version. Unpublishing closes new requests. Revoke existing grants in <a href="/trust-requests">Requests</a>.</p>
        <fieldset disabled={busy} className="grid gap-3">
          <legend>Review public content</legend>
          {!page.items.length && <p>Save a public or restricted statement to include it here.</p>}
          {page.items.map(item => <div className="drill-card" key={item.key}>
            <label><input type="checkbox" checked={item.selected} onChange={e => {
              const selected = e.target.checked;
              setPage({...page, items:page.items.map(i => i === item ? {...i,selected} : i)});
            }}/> {item.title} · {item.type}</label>
            {item.text && <p className="whitespace-pre-wrap break-words">{item.text}</p>}
            {item.linked && <small>Includes live control results, category and check date.</small>}
          </div>)}
          <label><input type="checkbox" checked={page.status} onChange={e => setPage({...page,status:e.target.checked})}/>
            Show service status from local probes, linked controls and evidence checks</label>
          <div className="flex flex-wrap gap-2">
            <button disabled={!page.status && !page.items.some(i => i.selected)} onClick={() => save(true)}>
              {page.published ? "Approve and update page" : "Approve and publish"}</button>
            {page.published && <button className="drill-quiet" onClick={() => save(false)}>Unpublish</button>}
            {page.requestsOnly && <button className="drill-quiet" onClick={() => save(false)}>Close public requests</button>}
          </div>
        </fieldset>
      </>}
    </section>
  </Surface>;
}
