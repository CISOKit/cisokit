import { useEffect, useState } from "react";
import { api, sample as sampleMode } from "../../api";

/** Collection receipts for one audit's control and period, with sealed population files. */
type Population = {status:string; sha256:string|null; csvSha256:string|null; populationSha256:string|null; items:number|null};
type Receipt = {period:string; rule:string; result:string; total:number; failures:number; exceptions:number; summary:string;
  collectedAt:string; receiptSha256:string; intact:boolean; population:Population};
type Sample = {id:string; period:string; rule:string; seed:string; size:number; population:number; populationSha256:string};
type Listing = {check:string|null; receipts:Receipt[]; samples:Sample[]; download:boolean};
type Selection = {selected:{id:string; result:string}[]; seed:string; size:number; population:number};

export function CollectionReceipts({auditId, admin = false, closed = false}:{auditId:string; admin?:boolean; closed?:boolean}) {
  const [listing,setListing] = useState<Listing>();
  const [selection,setSelection] = useState<Record<string,Selection>>({});
  const [message,setMessage] = useState<{error?:boolean; text:string}>();
  const base = "audits/" + encodeURIComponent(auditId) + "/collection";
  async function reload() { setListing(await api<Listing>(base)); }
  useEffect(() => {
    if (sampleMode) return;
    let mounted = true;
    api<Listing>(base).then(value => { if (mounted) setListing(value); })
      .catch(() => { if (mounted) setMessage({error:true, text:"Could not load collection receipts."}); });
    return () => { mounted = false; };
  }, [base]);
  if (sampleMode || (!listing && !message)) return null;
  const sealed = (r:Receipt) => r.intact && r.population.status === "Sealed";
  return <details className="border-t pt-2">
    <summary className="cursor-pointer">Collection receipts ({listing?.receipts.length ?? 0})</summary>
    {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
    {listing && !listing.check && <p className="text-sm">Bind this audit's control to an automated check to collect daily receipts.</p>}
    {listing?.check && <p className="text-sm">One receipt per UTC day for check {listing.check}. Each sealed population file lists every evaluated item
      so the result can be re-performed and sampled. The population SHA-256 uses the same method as recorded samples.</p>}
    <ul className="grid gap-2 text-sm">{listing?.receipts.map(r => <li key={r.period} className="border-l pl-2 break-words">
      <strong>{r.period}</strong> · {r.result} · {r.total} evaluated, {r.failures} failed, {r.exceptions} exceptions
      {!r.intact && <strong role="alert"> · Receipt digest does not match. Do not rely on this receipt.</strong>}
      <p>{r.summary}</p>
      <p>Population file: {r.population.status}{r.population.items != null ? " · " + r.population.items + " items" : ""}</p>
      {r.population.sha256 && <p>File SHA-256 <code className="break-all">{r.population.sha256}</code></p>}
      {r.population.populationSha256 && <p>Population SHA-256 <code className="break-all">{r.population.populationSha256}</code></p>}
      <p>Receipt SHA-256 <code className="break-all">{r.receiptSha256}</code></p>
      <div className="flex flex-wrap gap-2">
        {listing.download && sealed(r) && <>
          <a href={"/api/" + base + "/" + r.period + "/population"} download>Download population JSON</a>
          <a href={"/api/" + base + "/" + r.period + "/population?format=csv"} download>Download population CSV</a>
        </>}
        {admin && !closed && sealed(r) && <button type="button" onClick={async () => {
          setMessage(undefined);
          try {
            await api("audits/" + encodeURIComponent(auditId) + "/sample", {mode:"collection", period:r.period});
            setMessage({text:"Sample recorded. The auditor can open the selected items below."}); await reload();
          } catch { setMessage({error:true, text:"Could not draw a sample. The audit may be closed or the population changed."}); }
        }}>Draw a sample from this population</button>}
      </div>
    </li>)}</ul>
    {!!listing?.samples.length && <section className="grid gap-2 text-sm">
      <h4 className="font-semibold">Recorded population samples</h4>
      {listing.samples.map(s => <div key={s.id} className="border-l pl-2 break-words">
        <p>{s.period} · {s.size} of {s.population} items · Seed <code>{s.seed}</code></p>
        {listing.download && (selection[s.id] ? <ol>{selection[s.id].selected.map(i => <li key={i.id}><code>{i.id}</code> · {i.result}</li>)}</ol> :
          <button type="button" onClick={async () => {
            try { const result = await api<Selection>(base + "/samples/" + encodeURIComponent(s.id)); setSelection(v => ({...v, [s.id]:result})); }
            catch { setMessage({error:true, text:"The sampled population is no longer available or no longer matches its receipt."}); }
          }}>Show selected items</button>)}
      </div>)}
    </section>}
  </details>;
}
