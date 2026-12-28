import { useState } from "react";
import { FileUp } from "lucide-react";
import { FilterChip } from "../risk-register/Drill";
import { api, RequestError } from "../../api";
import { csvDocument, downloadCsv } from "@/lib/csv-cell";
import { fields, parseCsv, suggest, validMapping } from "../../../../selfhost/uplift/bulk-pbc/csv.mjs";

type PreviewRow = { line: number; data: Record<string, string>; controlTitle: string; errors: string[] };
type Preview = { rows: PreviewRow[]; title: string; auditor: string; revision: string | null };
type Result = (Preview | { created: number } | { problem: string }) & { problem?: string };
type Props = { audit: { id: string; title: string }; refresh: () => Promise<void> };

export function errorReport(rows: PreviewRow[]) {
  return csvDocument([["CSV line", "Title", "Problems"], ...rows.filter(r => r.errors.length)
    .map(r => [r.line, r.data.title, r.errors.join(" ")])]);
}

function Review({ preview }: { preview: Preview }) {
  const errors = preview.rows.filter(row => row.errors.length);
  const [only, setOnly] = useState(false);
  const rows = only ? errors : preview.rows;
  return <section className="grid min-w-0 gap-2" aria-label="Request preview">
    <h4>{preview.title} · {preview.auditor}</h4>
    <p role="status">{preview.rows.length} requests · {errors.length} with errors</p>
    {errors.length > 0 && <FilterChip label={only ? "Showing " + errors.length + " rows with errors" : "Show only rows with errors (" + errors.length + ")"}
      pressed={only} tone="danger" controls="pbc-preview" onToggle={() => setOnly(!only)}/>}
    {errors.length > 0 && <>
      <p>Fix the marked rows and choose the corrected file. No requests have been saved.</p>
      <button type="button" className="drill-quiet justify-self-start" onClick={() =>
        downloadCsv(errorReport(preview.rows), "pbc-errors.csv")}>Download error report</button>
    </>}
    <div tabIndex={0} role="region" aria-label="Mapped requests" id="pbc-preview" className="max-h-96 overflow-auto rounded-md border border-border">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-card"><tr>
          {["Line", "Validation", ...fields].map(h => <th key={h} scope="col">{h}</th>)}
        </tr></thead>
        <tbody>{rows.map(({ line, errors, data, controlTitle }) =>
          <tr key={line}>
            <th scope="row">{line}</th>
            <td className={errors.length ? "min-w-48 text-destructive" : ""}>{errors.join(" ") || "Ready"}</td>
            {[data.title, data["Evidence request"], data["Due date"], data.assignee, controlTitle, data.Sample, data.Method]
              .map((value, i) => <td key={i} className="min-w-32 max-w-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{value || "Not set"}</td>)}
          </tr>)}</tbody>
      </table>
    </div>
  </section>;
}

export function BulkPbc({ audit, refresh }: Props) {
  const [file, setFile] = useState<{ name: string; csv: string; headers: string[] }>();
  const [mapping, setMapping] = useState<number[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function choose(source?: File) {
    setFile(undefined);
    setPreview(undefined);
    setError("");
    setStatus("");
    if (!source) return;
    setBusy(true);
    try {
      if (!/\.csv$/i.test(source.name) || source.size > 1048576) throw Error("Choose a CSV file up to 1 MiB.");
      const csv = new TextDecoder("utf-8", { fatal: true }).decode(await source.arrayBuffer());
      const { headers } = parseCsv(csv);
      if (!file || file.headers.length !== headers.length || headers.some((h, i) => h !== file.headers[i]))
        setMapping(suggest(headers));
      setFile({ name: source.name, csv, headers });
    } catch (e) {
      setError(e instanceof TypeError ? "Save the file as UTF-8 CSV." : e instanceof Error ? e.message : "Unable to read the file.");
    } finally { setBusy(false); }
  }

  async function submit() {
    if (!file || busy) return;
    const committing = !!preview?.revision;
    setBusy(true);
    setError("");
    try {
      const result = await api<Result>("audits/" + encodeURIComponent(audit.id) + "/pbc/" + (committing ? "commit" : "preview"),
        { csv: file.csv, mapping, revision: preview?.revision });
      setPreview("rows" in result ? result : undefined);
      setError(result.problem || "");
      if ("created" in result) {
        setFile(undefined);
        setStatus("Imported " + result.created + " requests into " + audit.title + ".");
        try { await refresh(); }
        catch { setError("Requests were saved. Reload to refresh the list."); }
      }
    } catch (e) {
      setPreview(undefined);
      setError(e instanceof RequestError && [401, 403, 404].includes(e.status)
        ? "Engagement unavailable. Reload and check your administrator access."
        : committing ? "Import could not be confirmed. Reload and check the request list before retrying."
          : "Preview failed. Check the file and try again.");
    } finally { setBusy(false); }
  }

  const mapped = file && validMapping(mapping, file.headers.length);
  return <details className="drill-card min-w-0">
    <summary className="cursor-pointer font-semibold"><FileUp className="mr-2 inline size-4" aria-hidden="true"/>Import PBC requests</summary>
    <div className="mt-3 grid min-w-0 gap-3 text-sm" aria-busy={busy}>
      <p>Import prepared-by-client requests into <strong>{audit.title}</strong>. Use a UTF-8 CSV with a header and up to 500 requests (1 MiB).</p>
      <p>Each request needs a unique title and an evidence description. Use YYYY-MM-DD for due dates and a scoped control title or ID. Blank dates and controls use the engagement’s response window and primary control.</p>
      <button type="button" className="drill-quiet justify-self-start" onClick={() =>
        downloadCsv(csvDocument([fields]), "pbc-template.csv")}>Download CSV template</button>
      <label className="drill-file justify-self-start">
        <FileUp className="size-4" aria-hidden="true"/>
        {file ? "Replace CSV file" : "Choose CSV file"}
        <input className="sr-only" type="file" accept=".csv,text/csv" disabled={busy}
          onChange={e => { const source = e.target.files?.[0]; e.target.value = ""; if (source) choose(source); }}/>
      </label>
      {file && <p className="break-all">{file.name}</p>}
      {file && <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="mb-2 font-semibold">Match CSV columns</legend>
        {fields.map((field, i) => <label className="min-w-0" key={field}>{field}{i < 2 && " (required)"}
          <select className="w-full" value={mapping[i]} onChange={e => {
            setMapping(mapping.map((v, j) => j === i ? Number(e.target.value) : v));
            setPreview(undefined);
            setError("");
          }}>
            <option value={-1}>{i < 2 ? "Choose a column" : "Skip"}</option>
            {file.headers.map((header, j) => <option key={j} value={j}>{j + 1}. {header}</option>)}
          </select>
        </label>)}
      </fieldset>}
      {file && !mapped && <p>Map both required fields and use each column only once.</p>}
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      {preview && <Review preview={preview}/>}
      {file && <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !mapped || preview?.revision === null} onClick={submit}>
          {busy ? "Working…" : preview?.revision ? "Import all " + preview.rows.length + " requests" : "Preview requests"}
        </button>
        <button type="button" disabled={busy} className="drill-quiet" onClick={() => choose()}>Clear file</button>
      </div>}
    </div>
  </details>;
}
