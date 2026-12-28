import { useState } from "react";
import { FilterChip, FilterNotice } from "../risk-register/Drill";

type Row = Record<string, string>;
type Preview = {
  token: string;
  controls: string[];
  scope: string;
  lead: string;
  auditor: string;
  objectives: string;
  skipped: number;
  requests: { title: string; description: string; control: string; owner: string; due: string; evidence: string; expires?: string; warning?: string }[];
};
type Origin = { source: string; warnings: { title: string; reason: string }[] };

const day = 86400000;
const iso = (time: number) => Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : "";
const link = (id: string) => "/audits?engagement=" + encodeURIComponent(id);

export function nextPeriod(first: string, last: string) {
  const from = new Date(first);
  const next = new Date(Date.parse(last) + day);
  const start = iso(next.getTime());
  // Preserve whole calendar months across short months and leap years.
  if (from.getUTCDate() === 1 && next.getUTCDate() === 1) {
    const months = 12 * (next.getUTCFullYear() - from.getUTCFullYear()) + next.getUTCMonth() - from.getUTCMonth();
    return { start, end: iso(next.setUTCMonth(next.getUTCMonth() + months, 0)) };
  }
  return { start, end: iso(next.getTime() + Date.parse(last) - from.getTime()) };
}

export function CarryForward({ audit }: { audit: Row }) {
  const suggested = nextPeriod(audit["Period start"], audit["Period end"]);
  const [fields, setFields] = useState(() => ({ ...suggested,
    title: audit.title.replace(/ - \d{4}-\d{2}-\d{2}$/, "").slice(0, 287) + (suggested.start ? " - " + suggested.start : "") }));
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [existing, setExisting] = useState("");
  const [show, setShow] = useState<"" | "verified" | "attention">("");
  const origin = audit.carryForward as unknown as Origin | undefined;

  function edit(key: keyof typeof fields, value: string) {
    setPreview(undefined);
    setShow("");
    setError("");
    setExisting("");
    setFields({ ...fields, [key]: value });
  }

  async function submit(create: boolean) {
    if (busy || (create && !preview)) return;
    setBusy(true);
    setError("");
    setExisting("");
    try {
      const response = await fetch("/api/audits/" + encodeURIComponent(audit.id) + "/carry-forward" + (create ? "" : "/preview"), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, token: preview?.token }),
      });
      const result = await response.json();
      if (!response.ok) {
        setExisting(result.existing || "");
        setError(result.message || "Unable to carry forward this audit.");
        setPreview(undefined);
      } else if (create) {
        location.assign(link(result.id));
      } else setPreview(result);
    } catch {
      setError("Could not confirm the result. Preview again to check for an existing audit.");
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }

  return <section className="drill-card my-3 grid min-w-0 gap-2 !p-4">
    {origin && <>
      <a href={link(origin.source)}>View original audit</a>
      {!!origin.warnings.length && <details>
        <summary>{origin.warnings.length} evidence references omitted at creation</summary>
        <ul>{origin.warnings.map((w, i) => <li key={i}><strong>{w.title}</strong> {w.reason}</li>)}</ul>
      </details>}
    </>}
    <details>
      <summary className="cursor-pointer font-semibold">Carry forward to the next audit period</summary>
      <p className="my-2 text-sm">Review scope, owners and evidence before creating a separate audit. The original stays unchanged.</p>
      <form onSubmit={event => { event.preventDefault(); void submit(false); }}>
        <fieldset disabled={busy} className="grid min-w-0 gap-3">
          <label>New audit title<input required maxLength={300} value={fields.title} onChange={e => edit("title", e.target.value)}/></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Next start<input required type="date" min={suggested.start} value={fields.start} onChange={e => edit("start", e.target.value)}/></label>
            <label>Next end<input required type="date" min={fields.start} value={fields.end} onChange={e => edit("end", e.target.value)}/></label>
          </div>
          {!preview && <button type="submit">Preview carry-forward</button>}
        </fieldset>
      </form>
      {busy && <p role="status">{preview ? "Creating audit..." : "Checking evidence..."}</p>}
      {error && <p role="alert">{error} {existing && <a href={link(existing)}>Open existing audit</a>}</p>}
      {preview && <div className="mt-3 grid gap-2 break-words">
        <h4>{preview.controls.join(", ")}</h4>
        <p>{preview.scope}</p>
        {preview.objectives && <p>{preview.objectives}</p>}
        <p>Lead {preview.lead || "unassigned"} &middot; Auditor {preview.auditor || "unassigned"}</p>
        <strong>{preview.requests.length} open requests &middot; {preview.requests.filter(r => r.evidence).length} verified references &middot; {preview.requests.filter(r => r.warning).length} need attention</strong>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter the carried requests">
          {([["verified", "Verified references", preview.requests.filter(r => r.evidence).length, "success"],
            ["attention", "Need attention", preview.requests.filter(r => r.warning).length, "warning"]] as const).map(([key, label, count, tone]) =>
            <FilterChip key={key} label={label + ": " + count} pressed={show === key} disabled={!count && show !== key} tone={count ? tone : "neutral"}
              controls={"carry-" + audit.id} name={show === key ? "Show every request. Showing " + label.toLowerCase() : "Show " + count + " requests: " + label.toLowerCase()}
              onToggle={() => setShow(show === key ? "" : key)}/>)}
        </div>
        {show && <FilterNotice shown={preview.requests.filter(r => show === "verified" ? r.evidence : r.warning).length} total={preview.requests.length}
          label={show === "verified" ? "verified references" : "requests that need attention"} onClear={() => setShow("")}/>}
        {!!preview.skipped && <p>Withdrawn requests excluded ({preview.skipped})</p>}
        <ul id={"carry-" + audit.id} className="max-h-72 divide-y overflow-auto">{preview.requests.map((r, i) => (!show || (show === "verified" ? r.evidence : r.warning)) && <li className="py-2" key={i}>
          <strong>{r.title}</strong> &middot; {r.owner || "Unassigned"} &middot; Due {r.due}
          <p>{r.control} &middot; {r.description}</p>
          {r.warning ? <p className="font-medium">Refresh needed: {r.warning}</p> :
            <p>{r.evidence ? r.evidence + " (expires " + r.expires + ")" : "No evidence attached"}</p>}
        </li>)}</ul>
        <p className="text-sm">Requests start open. Responses, decisions, discussions, samples, milestones and invitations stay with the original audit.</p>
        <button disabled={busy} type="button" onClick={() => void submit(true)}>Create next audit</button>
      </div>}
    </details>
  </section>;
}
