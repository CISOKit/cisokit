import { useState, type FormEvent } from "react";
import { maxArchiveBytes, unlockZip, validPhrase } from "../../../../selfhost/uplift/cloud-export/envelope.mjs";

async function checksum(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,"0")).join("");
}

type Result = { name:string; digest:string; zipDigest:string; summary:string };

export function CloudExport({saveFile}: {saveFile:(file:Blob, name:string) => void}) {
  const [mode,setMode] = useState("encrypted");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [result,setResult] = useState<Result>();
  const unlock = mode === "unlock";
  const encrypted = mode === "encrypted";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const phrase = String(values.get("phrase") ?? "");
    setResult(undefined);
    setError("");
    if (mode !== "zip" && !validPhrase(phrase)) return setError("Use 24 to 512 characters, excluding surrounding spaces from the minimum.");
    if (encrypted && phrase !== values.get("repeat")) return setError("The passphrases differ. Enter them again.");
    setBusy(true);
    try {
      if (!globalThis.crypto?.subtle) return setError("Open this page over HTTPS or localhost to verify the download.");
      let bytes: ArrayBuffer;
      let summary = "";
      let expected = "";
      let zipDigest = "";
      if (unlock) {
        const file = values.get("archive");
        if (!(file instanceof File) || file.size > maxArchiveBytes) return setError("Choose a CISOKit migration archive within the size limit.");
        bytes = await unlockZip(new Uint8Array(await file.arrayBuffer()), phrase);
      } else {
        const response = await fetch("/api/export-cloud", {
          method:"POST", headers:{"Content-Type":"application/json"}, cache:"no-store",
          body:JSON.stringify(encrypted ? {mode,passphrase:phrase} : {mode,confirmUnencrypted:values.has("confirm")}),
        });
        if (response.status === 409) return setError("The workspace changed during export. Pause edits and try again.");
        if (response.status === 429) return setError("Too many export attempts. Wait a minute and try again.");
        if (response.status === 422) return setError("Export stopped. Check evidence, record integrity and the limits of 32 MiB and 4,096 entries.");
        if (!response.ok || response.headers.get("X-Migration-Protection") !== (encrypted ? "CSKM1" : "unencrypted")) throw Error();
        expected = response.headers.get("X-Migration-SHA256") ?? "";
        zipDigest = response.headers.get("X-Migration-Zip-SHA256") ?? "";
        const totals = JSON.parse(response.headers.get("X-Migration-Totals") ?? "");
        summary = [
          `${totals.records} records include ${totals.risks} risks, ${totals.policies} policies, ${totals.evidence} evidence items, ${totals.audits} audits and ${totals.requests} requests.`,
          `${totals.roster} roster entries, ${totals.attachments} files (${totals.bytes} bytes) and ${totals.relationships} links.`,
          `Review ${totals.unresolved} unresolved links, ${totals.unpinned} files without source hashes and ${totals.overInlineLimit} files over 32 KiB.`,
        ].join(" ");
        bytes = await response.arrayBuffer();
      }
      const digest = await checksum(bytes);
      if (!unlock && digest !== expected) return setError("Checksum mismatch. No file was saved. Try again.");
      const name = "cisokit-migration-" + new Date().toISOString().slice(0,10) + (encrypted ? ".cskm" : "-unencrypted.zip");
      saveFile(new Blob([bytes], {type:encrypted ? "application/octet-stream" : "application/zip"}), name);
      setResult({name,digest,zipDigest,summary});
      form.querySelectorAll("input").forEach(input => {
        if (input.type === "checkbox") input.checked = false;
        else input.value = "";
      });
    } catch {
      setError(unlock ? "Could not unlock this archive. Check the passphrase and file integrity." : "Download failed. Check your administrator session and connection.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="admin-work grid gap-3" aria-labelledby="cloud-migration">
    <h3 id="cloud-migration">Move to CISOKit Cloud</h3>
    <p>Pause changes and keep a verified backup. The version 2 export includes risks, policies, evidence, audits, linked records, history and a directory roster. Access grants stay here.</p>
    <form className="admin-panel" onSubmit={submit}>
      <fieldset disabled={busy} className="grid gap-3">
        <label className="grid gap-1">Migration file
          <select value={mode} onChange={e => {setMode(e.target.value); setError(""); setResult(undefined);}}>
            <option value="encrypted">Encrypted archive (recommended)</option>
            <option value="unlock">Unlock an archive on this device</option>
            <option value="zip">Unencrypted ZIP for immediate import</option>
          </select>
        </label>
        <div key={mode} className="grid gap-3">
          {encrypted && <p>Store the passphrase separately. It cannot be recovered. Choose “Unlock an archive on this device” here when you need the Cloud ZIP.</p>}
          {unlock && <label className="grid gap-1">Encrypted migration archive (.cskm)
            <input type="file" name="archive" accept=".cskm" required />
          </label>}
          {mode !== "zip" && <label className="grid gap-1">Migration passphrase (24 to 512 characters)
            <input type="password" name="phrase" autoComplete="new-password" minLength={24} maxLength={512} required />
          </label>}
          {encrypted && <label className="grid gap-1">Repeat passphrase
            <input type="password" name="repeat" autoComplete="new-password" required />
          </label>}
          {!encrypted && <label className="flex items-start gap-2">
            <input type="checkbox" name="confirm" required />
            <strong>I understand this ZIP contains unencrypted records and evidence. Anyone with the file can read them.</strong>
          </label>}
        </div>
        <button type="submit">{busy ? "Preparing download…" : unlock ? "Unlock and download unencrypted ZIP" : "Export for CISOKit Cloud"}</button>
      </fieldset>
    </form>
    {error && <p role="alert">{error}</p>}
    {result && <div role="status" className="grid gap-2 rounded-lg border border-border p-3 break-all">
      <details open><summary>Download started for {result.name}. {result.summary}</summary>

      <p>Download SHA-256 <code>{result.digest}</code></p>
      {encrypted && <p>Unlocked ZIP SHA-256 <code>{result.zipDigest}</code></p>}</details>
    </div>}
    <p>Save the ZIP checksum separately. In Cloud, open Team &amp; Seats → Import from Self-Hosted as an owner or administrator. Preview the ZIP and compare its checksum and counts with manifest.json. Some records may remain in import history and larger files may need separate transfer.</p>
    <p>Check links, assignments and evidence before switching over. Keep the source for recovery and securely delete unencrypted copies after verification.</p>
  </section>;
}
