/**
 * Request advisory text only on explicit staff action.
 * The server controls access and destinations and validates every citation before replying.
 * Cited facts and model inference render in separate sections. Provider replies stay plain text.
 */
import { useEffect, useState } from "react";
import Surface from "@/components/primitives/Surface";
import { api, RequestError } from "../api";

type Citation = {kind:string; title:string; id?:string};
type Item = {text:string; citations?:Citation[]; label?:string; source?:string};
type Reply = {answer:string; facts?:Item[]; inferences?:Item[]; gaps?:Item[]; nextSteps?:Item[];
  validation?:{stripped:number; flagged:number}};

const notConfigured = "BYO AI is not configured. An admin can add an enterprise model in Hosting settings. No workspace data is sent until then.";

function Items({items, empty}: {items:Item[]; empty:string}) {
  if (!items.length) return <p className="!m-0 text-sm text-muted-foreground">{empty}</p>;
  return <ul className="!m-0 grid gap-2 pl-5">
    {items.map((item, index) => <li key={index} className="break-words">
      {item.label && <strong className="text-xs uppercase tracking-wide mr-2">{item.label}</strong>}
      {item.text}
      {!!item.citations?.length && <span className="block text-xs text-muted-foreground">
        Sources: {item.citations.map(cite => cite.kind + ": " + cite.title).join("; ")}
      </span>}
    </li>)}
  </ul>;
}

function Structured({reply}: {reply:Reply}) {
  const {facts = [], inferences = [], gaps = [], nextSteps = [], validation} = reply;
  return <div className="grid gap-3">
    <section aria-labelledby="advice-facts" className="grid gap-2 rounded border p-3">
      <h3 id="advice-facts" className="!m-0 text-base">Facts</h3>
      <p className="!m-0 text-xs text-muted-foreground">Each statement cites a workspace record that was checked by the server.</p>
      <Items items={facts} empty="No cited workspace facts were returned."/>
    </section>
    <section aria-labelledby="advice-gaps" className="grid gap-2 rounded border p-3">
      <h3 id="advice-gaps" className="!m-0 text-base">Gaps</h3>
      <Items items={gaps} empty="No gaps were identified from the supplied records."/>
    </section>
    <section aria-labelledby="advice-inference" className="grid gap-2 rounded border border-dashed p-3">
      <h3 id="advice-inference" className="!m-0 text-base">Inference</h3>
      <p className="!m-0 text-xs text-muted-foreground">Model judgment, not a workspace record. Verify before acting.</p>
      <Items items={inferences} empty="No inference was returned."/>
    </section>
    <section aria-labelledby="advice-steps" className="grid gap-2 rounded border border-dashed p-3">
      <h3 id="advice-steps" className="!m-0 text-base">Next steps</h3>
      <Items items={nextSteps} empty="No next steps were returned."/>
    </section>
    {!!validation?.stripped && <p className="!m-0 text-sm" role="note">
      {validation.stripped === 1 ? "1 uncited or unverified statement was" : validation.stripped + " uncited or unverified statements were"} removed before display.
    </p>}
    {!!validation?.flagged && <p className="!m-0 text-sm text-muted-foreground" role="note">
      {validation.flagged === 1 ? "1 statement was" : validation.flagged + " statements were"} relabeled as Inference or had unverified citations removed.
    </p>}
  </div>;
}

export function AIAdvice({settings, controls}: {settings?:boolean; controls?:Record<string,string>[]}) {
  const [enabled, setEnabled] = useState<boolean>();
  const [unavailable, setUnavailable] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Reply | string>("");
  useEffect(() => {
    api<{enabled:boolean}>("ai/status").then(status => setEnabled(status.enabled)).catch(() => setUnavailable(true));
  }, []);
  if (unavailable) return <p role="status">Could not check AI availability. Reload to retry.</p>;
  if (settings) return enabled === false
    ? <details><summary>Optional AI settings</summary><p>Configure BYO AI in .env</p></details> : null;
  if (enabled === undefined) return null;
  if (!enabled) return <p role="status" className="text-sm text-muted-foreground">{notConfigured}</p>;

  async function request() {
    if (busy || !value.trim()) return;
    setBusy(true);
    setResult("");
    try {
      const reply = await api<Reply>(controls ? "ai/review-evidence" : "ai/advisor",
        controls ? {controlId:value} : {question:value.trim()});
      setResult(Array.isArray(reply.facts) ? reply : reply.answer);
    } catch (error) {
      setResult(error instanceof RequestError && error.status === 429 ? "Too many requests. Try again in a minute."
        : error instanceof RequestError && error.status === 503 ? notConfigured : "Advice is unavailable. Try again later.");
    } finally { setBusy(false); }
  }

  return <Surface as="section" className="grid gap-3" aria-labelledby="advice-title">
    <h2 id="advice-title" className="!m-0">{controls ? "Evidence quality" : "Program Advisor"}</h2>
    <p className="!m-0 text-sm">Advisory only: human review required</p>
    {controls && !controls.length ? <p>Add a control before reviewing evidence.</p> :
    <form className="grid gap-3" onSubmit={event => {event.preventDefault(); void request();}}>
      {controls ? <label className="grid gap-1">Control and linked evidence
        <select required disabled={busy} value={value} onChange={event => {setValue(event.target.value); setResult("");}}>
          <option value="">Choose a control</option>
          {controls.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
        </select>
      </label> : <label className="grid gap-1">Ask about your program
        <textarea required disabled={busy} maxLength={1000} value={value} placeholder="Which gaps need attention first?"
          onChange={event => {setValue(event.target.value); setResult("");}}/>
      </label>}
      <p className="!m-0 text-sm text-muted-foreground">{controls
        ? "Sends redacted test procedures and evidence metadata to your configured model. Files stay here. The server keeps only facts that cite a supplied workspace record, labels model judgment as Inference, and lists gaps and next steps."
        : "Sends your redacted question and workspace facts to your configured model. Leave out sensitive details. The server keeps only facts that cite a supplied workspace record, labels model judgment as Inference, and lists gaps and next steps."}</p>
      <button className="btn-primary justify-self-start" disabled={busy || !value.trim()}>
        {busy ? "Reviewing..." : controls ? "Review evidence quality" : "Ask advisor"}
      </button>
    </form>}
    <div role="status" className="whitespace-pre-wrap break-words">
      {busy ? "Waiting for model advice..." : typeof result === "string" ? result : <Structured reply={result}/>}
    </div>
  </Surface>;
}
