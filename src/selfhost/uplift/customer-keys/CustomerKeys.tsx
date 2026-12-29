import { useEffect, useState } from "react";
import { api, RequestError } from "../../api";

/** Admin view of customer key status. Shows labels and states only, never key material. */
type Rotation = { id: string | null; kind: string | null; fromVersion: number | null; toVersion: number | null; fromKeyLabel: string | null;
  toKeyLabel: string | null; startedAt: string | null; objectsDone: number | null; objectsTotal: number | null;
  verifiedAt: string | null; retiredAt: string | null; state: string | null };
type KeyStatus = { oneTenant: string; mode: "local" | "kms"; keyLabel: string; evidence: { mode: "none" | "sse-kms"; keyLabel: string | null; state: string };
  dekVersion: number | null; dekCreated: string | null; newestVersion: number | null; restartRecommended: boolean;
  kmsRotationEnabled: boolean | null; lastVerifiedAt: string | null; lastAttemptAt: string | null; state: "ok" | "locked" | "unverified";
  lockedCode: string | null; lockedAt: string | null; verifyEveryMinutes: number; rotations: Rotation[] };

const when = (value: string | null) => value ? new Date(value).toLocaleString() : "Not yet";
const stateText = { ok: "Verified", locked: "Locked", unverified: "Not verified yet" } as const;
const kindText: Record<string, string> = { dek: "Data key rotation", kek: "Wrapping key change", evidence: "Evidence key change" };
const commands = [
  ["Rotate the data key", '{"action":"rotate","confirm":"<tenant id>","version":<current version>}'],
  ["Reseal remaining files", '{"action":"resume","confirm":"<tenant id>","version":<current version>}'],
  ["Verify before retiring", '{"action":"verify","confirm":"<tenant id>","version":<current version>}'],
  ["Retire older data key versions", '{"action":"retire","confirm":"<tenant id>","version":<current version>}'],
  ["Change the wrapping key", '{"action":"rewrap","confirm":"<tenant id>","version":<current version>,"nextKmsKeyId":"<new key ARN>"}'],
  ["Change the evidence key", '{"action":"evidence-rekey","confirm":"<tenant id>","version":<current version>,"nextEvidenceKmsKeyId":"<new key ARN>"}'],
  ["Retire the old evidence key", '{"action":"evidence-retire","confirm":"<tenant id>","version":<current version>,"nextEvidenceKmsKeyId":"<new key ARN>"}'],
] as const;

export function CustomerKeys() {
  const [status, setStatus] = useState<KeyStatus>();
  const [message, setMessage] = useState<{ error?: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let mounted = true;
    api<KeyStatus>("keys/status").then(s => { if (mounted) setStatus(s); })
      .catch(() => { if (mounted) setMessage({ error: true, text: "Could not load key status." }); });
    return () => { mounted = false; };
  }, []);
  async function verifyNow() {
    setBusy(true); setMessage(undefined);
    try {
      const reply = await api<{ result: { state: string; code: string | null }; status: KeyStatus }>("keys/verify", {});
      setStatus(reply.status);
      setMessage(reply.result.state === "ok" ? { text: "Key access verified." }
        : { error: true, text: reply.result.state === "locked" ? "The key check failed. Protected data is locked until key access is restored and services restart." : "The key check could not finish. It runs again within 5 minutes." });
    } catch (e) {
      setMessage({ error: true, text: e instanceof RequestError && e.status === 429 ? "A check just ran. Try again in 30 seconds." : "Could not run the key check." });
    } finally { setBusy(false); }
  }
  return <section className="grid min-w-0 gap-3 border-y py-3" aria-labelledby="customer-keys-title" data-customer-keys="">
    <h3 id="customer-keys-title" className="font-semibold">Customer keys</h3>
    <p className="text-sm">Records and evidence files are sealed with a data key. The data key is wrapped by your key: a local key file or your AWS KMS key.
      Both services check key access every 5 minutes. If the check fails, cached keys are erased and protected data stays locked until access is restored and services restart.</p>
    {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
    {status && <>
      {status.state === "locked" && <p role="alert" className="font-semibold">Customer key unavailable since {when(status.lockedAt)}{status.lockedCode ? " (reason: " + status.lockedCode + ")" : ""}. Restore key access, then restart the API and worker.</p>}
      <p className="text-sm">{status.oneTenant}</p>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        <dt>Status</dt><dd data-testid="key-state">{stateText[status.state]}</dd>
        <dt>Wrapping key</dt><dd>{status.mode === "kms" ? "AWS KMS key " + status.keyLabel : "Local key file"}</dd>
        <dt>Automatic KMS rotation</dt><dd>{status.kmsRotationEnabled === null ? "Not applicable or unknown" : status.kmsRotationEnabled ? "On" : "Off"}</dd>
        <dt>Evidence key</dt><dd>{status.evidence.mode === "sse-kms" ? "S3 server side encryption with " + status.evidence.keyLabel + (status.evidence.state === "locked" ? " (locked)" : "") : "None. Files are sealed with the data key only."}</dd>
        <dt>Data key version</dt><dd>{status.dekVersion ?? "Unknown"}{status.dekCreated ? ", created " + when(status.dekCreated) : ""}</dd>
        <dt>Last verified</dt><dd>{when(status.lastVerifiedAt)}</dd>
      </dl>
      {status.restartRecommended && <p role="status">A newer data key version exists. Restart the API and worker to start using it.</p>}
      <div><button type="button" disabled={busy} onClick={() => void verifyNow()}>Check key access now</button></div>
      {status.rotations.length > 0 && <div className="overflow-x-auto">
        <table className="text-sm">
          <caption className="text-left">Key changes</caption>
          <thead><tr><th scope="col">Change</th><th scope="col">Keys</th><th scope="col">Files</th><th scope="col">State</th><th scope="col">Verified</th><th scope="col">Retired</th></tr></thead>
          <tbody>{status.rotations.map((r, i) => <tr key={r.id ?? i}>
            <td>{kindText[r.kind ?? ""] ?? "Key change"}{r.toVersion ? " to version " + r.toVersion : ""}</td>
            <td>{(r.fromKeyLabel ?? "Unknown") + " to " + (r.toKeyLabel ?? "Unknown")}</td>
            <td>{r.objectsTotal ? (r.objectsDone ?? 0) + " of " + r.objectsTotal : "None"}</td>
            <td>{r.state ?? "Unknown"}</td><td>{when(r.verifiedAt)}</td><td>{r.retiredAt ? when(r.retiredAt) : "No"}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </>}
    <details>
      <summary className="cursor-pointer">Rotation commands for the operator</summary>
      <p className="text-sm">The workspace never runs these. The operator pipes one JSON line to <code>node selfhost/key-maintenance.mjs</code> from a protected shell.
        Run verify before retire. Retire is refused until every record and file opens with the newest version. See docs/BYOK.md.</p>
      <ul className="grid gap-2 text-sm">{commands.map(([label, command]) => <li key={label}><strong>{label}</strong><br /><code className="break-all">{command}</code></li>)}</ul>
    </details>
  </section>;
}
