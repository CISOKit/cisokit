import React, { useState } from "react";

type Issue = {kind:string; count:number};
type Report = {
  ready:boolean; schemaVersion:number; manifestVerified:boolean;
  records:number; files:number; fileBytes:number; invalid:Issue[]; unsupported:Issue[];
};

export function ArchiveCheck() {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function validate(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const file = values.get("bundle");
    setReport(undefined);
    setError("");
    if (!(file instanceof File) || !file.size || file.size > 120 * 1024 * 1024)
      return setError("Choose a nonempty encrypted archive up to 120 MiB on disk.");
    setBusy(true);
    try {
      const response = await fetch("/api/archive/validate", {
        method:"POST", redirect:"error",
        body:new Blob([JSON.stringify(values.get("phrase")), "\n", file], {type:"application/octet-stream"}),
      });
      if (response.status === 429) return setError("Wait a minute before checking another archive.");
      if (response.status === 413) return setError("The upload exceeds the server limit. Check the file locally with node selfhost/restore.mjs --validate-only using the restore command’s usual input.");
      if (response.status === 422) return setError((await response.json()).message);
      if (!response.ok) throw Error();
      setReport(await response.json());
    } catch {
      setError("Could not check this archive. Check your administrator session and connection.");
    } finally {
      (form.elements.namedItem("phrase") as HTMLInputElement).value = "";
      setBusy(false);
    }
  }

  return <details className="admin-work admin-panel mt-4">
    <summary className="cursor-pointer font-medium">Check an encrypted archive before restore</summary>
    <p className="my-2 text-sm text-muted-foreground">This sends the file and passphrase to your Self-Hosted server for validation. Use HTTPS. Checking leaves workspace records and files unchanged.</p>
    <form className="export-form" onSubmit={validate} onChange={() => {setReport(undefined); setError("");}}>
      <label>CSK1 archive<input required disabled={busy} type="file" accept=".cskx" name="bundle" /></label>
      <label>Passphrase used for this file<input required disabled={busy} type="password" autoComplete="off" minLength={24} maxLength={512} name="phrase" /></label>
      <button disabled={busy}>{busy ? "Checking archive…" : "Validate archive"}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {report && <div role="status" className="my-3 space-y-2 text-sm">
      <details open><summary><strong>{report.ready ? "Archive checks passed" : "Restore blocked"}</strong></summary>
      <p>CSK1 revision {report.schemaVersion} · {report.records} valid records · {report.files} stored files ({report.fileBytes.toLocaleString()} bytes)</p>
      <p>{report.manifestVerified ? "Attachment manifest verified." : "Older archive without a manifest. Only available fingerprints could be checked."}</p>
      {report.unsupported.map(({kind,count}, i) => <p key={i}>Unsupported collection {kind} ({count} records)</p>)}
      {report.invalid.map(({kind,count}) => <p key={kind}>Invalid records in {kind} ({count})</p>)}
      {report.ready ? <p>Use the local restore command on an isolated, empty instance. Questionnaire replies return to draft for review.</p>
        : <p>Keep the original file. Use a compatible release or create a new export with valid records.</p>}</details>
    </div>}
  </details>;
}
