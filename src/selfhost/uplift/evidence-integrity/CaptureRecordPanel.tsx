import { useEffect, useState, type FormEvent } from "react";
import { RowButton } from "@/components/ui/empty-state";
import { StatusChip } from "../../components/StatusChip";
import {
  buildExportUrl, fetchEvidenceIntegrity, fetchIntegrityAnchor, submitEvidenceSignoff, verifyEvidenceIntegrity,
  type Anchor, type Decision, type Integrity, type IntegrityRecord, type Verification,
} from "./client";

const decisions = { approved: "Approved", rejected: "Rejected", needs_revision: "Needs revision" };
const section = "grid min-w-0 gap-2 border-t border-border pt-3";
const actions = "flex flex-wrap items-center gap-2";

function CopyButton({ value, label }: { value: string; label: string }) {
  const [message, setMessage] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage("Copied");
    } catch {
      setMessage("Copy manually from the text below.");
    }
  }
  return <>
    <RowButton onClick={copy}>{label}</RowButton>
    <span role="status" className="text-xs">{message}</span>
    {message && message !== "Copied" && <code className="select-all text-xs">{value}</code>}
  </>;
}

function Timeline({ records }: { records: IntegrityRecord[] }) {
  const captures = new Map(records.filter(r => r.recordType === "capture").map(r => [r.id, r.seq]));
  return <ol aria-label="Capture history" className="!m-0 grid gap-3 border-l border-border pl-3">
    {records.map(record => <li key={record.id} className="grid min-w-0 gap-1">
      <div className={actions}>
        <strong>{record.recordType === "capture" ? "Capture" : "Sign-off"} #{record.seq}</strong>
        {record.signoffDecision && <StatusChip label={decisions[record.signoffDecision]}
          tone={record.signoffDecision === "approved" ? "success" : record.signoffDecision === "rejected" ? "danger" : "warning"}/>}
        <span>{record.actorName}</span>
        <time className="text-xs text-muted-foreground" dateTime={record.capturedAt}>{new Date(record.capturedAt).toLocaleString()}</time>
      </div>
      {record.recordType === "capture" ? <div className="grid min-w-0 gap-1 text-xs">
        {record.contentSha256 && <div className={actions}>
          <span>Content SHA-256 <code title={record.contentSha256}>{record.contentSha256.slice(0, 12)}…{record.contentSha256.slice(-8)}</code></span>
          <CopyButton label="Copy SHA-256" value={record.contentSha256}/>
        </div>}
        <span>Policy rules hash <code>{record.policyRulesHash}</code></span>
        <span>Rubric version {record.rubricVersion}</span>
        <span>Record hash <code>{record.recordHash}</code></span>
      </div> : <>
        {record.captureId && <span className="text-xs">For capture #{captures.get(record.captureId) ?? record.captureId}</span>}
        {record.note && <p className="!m-0 whitespace-pre-wrap">{record.note}</p>}
      </>}
    </li>)}
  </ol>;
}

function VerificationResult({ result, supplied }: { result: Verification; supplied?: string }) {
  const check = result.anchorCheck;
  return <div role="status" className="grid gap-1">
    {supplied && <span className="text-xs">Checked anchor <code>{supplied}</code></span>}
    {supplied && <strong>{check?.matched
      ? "External anchor matches " + (check.isCurrentHead ? "the current head" : "an earlier record") + " at seq #" + check.matchedAtSeq + "."
      : check ? "External anchor does not match the live chain." : "Could not confirm the external anchor."}</strong>}
    {result.breaks.length > 0 ? <ul className="!m-0 grid gap-2 text-danger">
      {result.breaks.map((issue, index) => <li key={index} className="grid gap-1 text-xs">
        <strong>Seq #{issue.seq} · {issue.reason}</strong>
        <span>Expected <code>{String(issue.expected)}</code></span>
        <span>Actual <code>{String(issue.actual)}</code></span>
      </li>)}
    </ul> : result.status === "empty" ? "No records to verify."
      : result.ok && result.status === "intact" && (!supplied || check?.matched)
        ? "Chain and file hashes are intact (" + result.totalRecords + " records)"
        : "Integrity verification failed."}
  </div>;
}

function downloadAnchor(anchor: Anchor) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(anchor, null, 2)], { type: "application/json" }));
  link.download = "cisokit-evidence-anchor.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

type PanelProps = { evidenceId: string; writable?: boolean; archived?: boolean };

export function CaptureRecordPanel({ evidenceId, writable, archived }: PanelProps) {
  const [data, setData] = useState<Integrity>();
  const [anchor, setAnchor] = useState<Anchor | null>();
  const [refresh, setRefresh] = useState(0);
  const [hash, setHash] = useState("");
  const [verification, setVerification] = useState<{ result: Verification; supplied?: string }>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    fetchEvidenceIntegrity(evidenceId).then(value => { if (active) setData(value); })
      .catch(() => { if (active) setError("Could not load the capture record. Reopen this item to retry."); });
    return () => { active = false; };
  }, [evidenceId, refresh]);

  const verifiedHead = verification?.result.headHash;
  useEffect(() => {
    let active = true;
    setAnchor(undefined);
    fetchIntegrityAnchor().then(value => { if (active) setAnchor(value); })
      .catch(() => { if (active) setAnchor(null); });
    return () => { active = false; };
  }, [evidenceId, refresh, verifiedHead]);

  const records = (data?.records ?? []).filter(r => r.evidenceId === evidenceId).sort((a, b) => a.seq - b.seq);
  const latest = records.filter(r => r.recordType === "capture").at(-1);
  const status = verification?.result.status ?? data?.status;

  async function verify(supplied?: string) {
    if (busy) return;
    setBusy("Verifying...");
    setError("");
    setVerification(undefined);
    try {
      const result = await verifyEvidenceIntegrity({ evidenceId, expectedHeadHash: supplied, verifyFiles: true });
      setVerification({ result, supplied });
    } catch { setError("Could not verify integrity. Try again."); }
    finally { setBusy(""); }
  }

  async function signOff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !latest) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy("Recording sign-off...");
    setSaved(false);
    setError("");
    try {
      await submitEvidenceSignoff(evidenceId, {
        captureId: latest.id, decision: fields.get("decision") as Decision, note: String(fields.get("note")).trim() || undefined,
      });
      form.reset();
      setSaved(true);
      setVerification(undefined);
      setAnchor(undefined);
      setData(undefined);
      setRefresh(value => value + 1);
    } catch {
      setError("Reopen the item to check the latest sign-offs before trying again.");
    } finally { setBusy(""); }
  }

  return <section aria-label="Tamper-evident capture record" aria-busy={!!busy}
    className="grid min-w-0 gap-3 rounded-lg border border-border bg-card p-4 text-sm [overflow-wrap:anywhere]">
    <div className={actions}>
      <h4 className="!m-0 !text-sm font-semibold">Tamper-evident capture record</h4>
      {status === "tampered" ? <StatusChip label="Tampered" tone="danger"/>
        : data && (!latest || status === "empty") ? <StatusChip label="No capture record" tone="neutral"/>
        : status === "intact" && <StatusChip label="Intact" tone="success"/>}
    </div>
    {!data && !error && !busy && <span role="status">Loading capture record...</span>}
    {!!records.length && <Timeline records={records}/>}
    {writable && !archived && latest && <form className={section} onSubmit={signOff}>
      <strong>Sign off on capture #{latest.seq}</strong>
      <label>Decision<select name="decision" required defaultValue="" disabled={!!busy}>
        <option value="" disabled>Select a decision</option>
        {Object.entries(decisions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Note (optional)<textarea name="note" rows={2} disabled={!!busy}/></label>
      <button className="justify-self-start" disabled={!!busy}>Record sign-off</button>
    </form>}
    {saved && <span role="status">Sign-off recorded.</span>}
    {error && <span role="alert">{error}</span>}
    <div className={actions}>
      <RowButton disabled={!!busy || !data} onClick={() => void verify()}>Verify integrity</RowButton>
      {busy && <span role="status">{busy}</span>}
    </div>
    {verification && !verification.supplied && <VerificationResult {...verification}/>}
    <div className={section}>
      <strong>External anchor</strong>
      <p className="!m-0 text-xs text-muted-foreground">Store the chain head hash outside CISOKit. You can check it later to see whether the chain still contains that record.</p>
      {anchor?.headHash ? <>
        <span>Chain head · seq #{anchor.headSeq}</span>
        <code className="text-xs">{anchor.headHash}</code>
        <div className={actions}>
          <CopyButton key={anchor.headHash} label="Copy head hash" value={anchor.headHash}/>
          <RowButton onClick={() => downloadAnchor(anchor)}>Download anchor (.json)</RowButton>
        </div>
      </> : <span>{anchor === undefined ? "Loading chain head..." : anchor ? "No chain head yet." : "Chain head unavailable. Reopen this item to retry."}</span>}
      <form className="grid min-w-0 gap-2" onSubmit={event => {
        event.preventDefault();
        void verify(hash.toLowerCase());
      }}>
        <label>Verify against external anchor hash
          <input required pattern="[a-fA-F0-9]{64}" title="Enter 64 hexadecimal characters" placeholder="64 hexadecimal characters"
            disabled={!!busy} value={hash} onChange={event => setHash(event.target.value.trim())}/>
        </label>
        <button className="justify-self-start" disabled={!!busy}>Check anchor</button>
      </form>
      {verification?.supplied && <VerificationResult {...verification}/>}
    </div>
    <div className={section}>
      <strong>Auditor export</strong>
      <span className="text-xs text-muted-foreground">Both downloads include the full evidence chain for this workspace.</span>
      <div className={actions}>
        <a href={buildExportUrl("json")} download="cisokit-evidence-chain.json">Export JSON</a>
        <a href={buildExportUrl("csv")} download="cisokit-evidence-chain.csv">Export CSV</a>
      </div>
      {anchor?.headHash && <>
        <code className="text-xs">{anchor.verifyCommand}</code>
        <div className={actions}><CopyButton key={anchor.verifyCommand} label="Copy command" value={anchor.verifyCommand}/></div>
      </>}
    </div>
  </section>;
}
