/**
 * Request advisory text only on explicit staff action.
 * The server controls access and destinations. Provider replies stay plain text.
 */
import { useEffect, useState } from "react";
import Surface from "@/components/primitives/Surface";
import { api, RequestError } from "../api";

export function AIAdvice({settings, controls}: {settings?:boolean; controls?:Record<string,string>[]}) {
  const [enabled, setEnabled] = useState<boolean>();
  const [unavailable, setUnavailable] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  useEffect(() => {
    api<{enabled:boolean}>("ai/status").then(status => setEnabled(status.enabled)).catch(() => setUnavailable(true));
  }, []);
  if (unavailable) return <p role="status">Could not check AI availability. Reload to retry.</p>;
  if (settings || !enabled) return settings && enabled === false
    ? <details><summary>Optional AI settings</summary><p>Configure BYO AI in .env</p></details> : null;

  async function request() {
    if (busy || !value.trim()) return;
    setBusy(true);
    setResult("");
    try {
      const reply = await api<{answer:string}>(controls ? "ai/review-evidence" : "ai/advisor",
        controls ? {controlId:value} : {question:value.trim()});
      setResult(reply.answer);
    } catch (error) {
      setResult(error instanceof RequestError && error.status === 429
        ? "Too many requests. Try again in a minute." : "Advice is unavailable. Try again later.");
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
        ? "Sends redacted test procedures and evidence metadata to your configured model. Files stay here. The reply cites workspace records as facts, marks model judgment with [Inference], and checks policies, controls, evidence, and compensating controls."
        : "Sends your redacted question and workspace facts to your configured model. Leave out sensitive details. The reply cites workspace records as facts, marks model judgment with [Inference], and checks policies, controls, evidence, and compensating controls."}</p>
      <button className="btn-primary justify-self-start" disabled={busy || !value.trim()}>
        {busy ? "Reviewing..." : controls ? "Review evidence quality" : "Ask advisor"}
      </button>
    </form>}
    <div role="status" className="whitespace-pre-wrap break-words">{busy ? "Waiting for model advice..." : result}</div>
  </Surface>;
}
