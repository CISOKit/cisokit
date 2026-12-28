import { Discussion, type DiscussionProps } from "@/components/auditor/Discussion";
import { useEffect, useState, type FormEvent } from "react";
import { Drawer } from "@/components/ui/drawer";
import { UploadFields, uploadEvidence } from "@/components/crosswalk/RequirementDrawer";
import { DRAW_LABELS, drawKind, responseProblem, type AuditorRow } from "@/lib/auditor-portal/requests";
import "../uplift/risk-register/drill.css";

type Version = { Evidence:string; Object:string; Digest:string; Version:number; Uploaded:string; Form:string };
type Choice = { id:string; title:string; version?:Version };
type Panel = "Link control" | "Attach sealed version" | "Upload evidence";

async function sealedChoices() {
  const { api } = await import("../api");
  const [files, versions] = await Promise.all([
    api<(Choice & {practice?:boolean})[]>("data/evidence-vault"), api<Version[]>("data/evidence-versions"),
  ]);
  const titles = new Map(files.filter(f => !f.practice).map(f => [f.id,f.title]));
  return versions.filter(v => titles.has(v.Evidence) && v.Digest && ["file","attestation"].includes(v.Form))
    .map(version => ({ id:version.Object, title:titles.get(version.Evidence)!, version }));
}

type Props = DiscussionProps & {
  row: AuditorRow;
  auditTitle: string;
  onClose: () => void;
  href?: string;
  onRespond?: (id: string, response: string) => void | Promise<void>;
};

export function AuditorPortal({ row, role, onReview, auditTitle, onClose, href, onRespond }: Props) {
  const [panel, setPanel] = useState<Panel>();
  const [choices, setChoices] = useState<Choice[]>();
  const [writer, setWriter] = useState(false);
  const [selected,setSelected] = useState<Choice>();
  const [reason,setReason] = useState("");
  const [confirmRevoke,setConfirmRevoke] = useState(false);
  const [draft, setDraft] = useState(row.Status === "Responded" ? String(row.Response || "") : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const kind = drawKind(row);
  useEffect(() => {
    if (!onRespond) return;
    let active = true;
    void import("../api").then(async ({ api, sample }) => {
      if (sample) return;
      const { role } = await api<{ role: string }>("config");
      if (active) setWriter(role === "admin" || role === "editor");
    }).catch(() => { if (active) setNotice("Reference actions unavailable. Reopen the request to retry."); });
    return () => { active = false; };
  }, [onRespond]);

  useEffect(() => {
    if (!panel || !writer) return;
    let active = true;
    const records = panel === "Attach sealed version" ? sealedChoices() :
      import("../api").then(({ api }) => api<Choice[]>("data/controls"));
    void records.then(list => { if (active) setChoices(list); })
      .catch(() => { if (active) setError("Could not load records. Close this panel and try again."); });
    return () => { active = false; };
  }, [panel, writer]);

  function dismiss() {
    if (busy) return;
    setPanel(undefined);
    setChoices(undefined);
    setError("");
  }

  async function addReference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!choices || busy || !writer) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const uploaded = panel === "Upload evidence" ? await uploadEvidence(data) : undefined;
      const item = uploaded ? (await sealedChoices()).find(c => c.version?.Evidence === uploaded.id)
        : choices.find(c => c.id === data.get("record"));
      if (!item) throw Error();
      if (item.version) {
        setSelected(item);
        setNotice("Sending will share this sealed version with the assigned auditor.");
      } else {
        setDraft(value => [value, "Control: " + item.title].filter(Boolean).join("\n"));
        setNotice("Control title added to the draft.");
      }
      dismiss();
    } catch {
      setError("Could not prepare the attachment. Check Evidence Vault before uploading again.");
    } finally {
      setBusy(false);
    }
  }

  async function respond(event: FormEvent) {
    event.preventDefault();
    if (!onRespond || busy) return;
    const problem = responseProblem(draft);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      if (selected?.version && onReview) {
        const v = selected.version;
        await onReview(String(row.id), "respond", { Response:draft.trim(), evidenceId:v.Evidence,
          objectId:v.Object, digest:v.Digest, previousAttachment:String(row.attachmentRevision || "") });
      } else if (!selected) await onRespond(String(row.id), draft.trim());
      else throw Error();
      onClose();
    } catch {
      setError("Could not confirm the response. Reload to check the request and selected version.");
    } finally {
      setBusy(false);
    }
  }
  async function revoke() {
    if (!onReview || busy) return;
    setBusy(true);
    try {
      await onReview(String(row.id),"revoke",{previousAttachment:String(row.attachmentRevision)});
      onClose();
    } catch {
      setError("Could not confirm revocation. Reload to check the request.");
    } finally { setBusy(false); }
  }
  return <>
    <Drawer open size="lg" title={String(row.title || "Evidence request")} description={auditTitle}
      onClose={() => { if (!busy) onClose(); }}>
      <div className="grid gap-4 [overflow-wrap:anywhere]">
        <dl className="drill-card !m-0 grid gap-2 sm:grid-cols-2">
          {["Due date", "Status", "Evidence request", "Sample", "Method", "Response"].map(field =>
            (field === "Due date" || !!row[field]) && <div key={field}>
              <dt className="text-xs font-semibold text-muted-foreground">{field}</dt><dd className="!m-0 whitespace-pre-wrap">{String(row[field] || "Not set")}</dd>
            </div>)}
        </dl>
        <p>{DRAW_LABELS[kind]}</p>
        {href && <a className="drill-quiet" href={href}>{kind === "receipt" ? "Download mapping receipt" : "Download sealed evidence"}</a>}
        {role === "admin" && onReview && !!row.attachment && !row.auditClosed && row.Status === "Accepted" &&
          <form className="grid gap-2 rounded-lg border p-3" onSubmit={async event => {
            event.preventDefault();
            if (busy || !reason.trim()) return;
            setBusy(true);
            try {
              await onReview(String(row.id),"unlock",{reason});
              onClose();
            } catch {
              setError("Could not confirm the change. Reload this request.");
            } finally { setBusy(false); }
          }}>
            <p>Reopening removes acceptance and excludes this file from ZIP packs. You can then replace or revoke it.</p>
            <label>Reason for reopening<textarea required maxLength={16000} value={reason} onChange={e => setReason(e.target.value)}/></label>
            <button disabled={busy || !reason.trim()}>Reopen for review</button>
          </form>}
        <Discussion row={row} role={role} onReview={onReview}/>
        {onRespond && <form className="grid gap-3" onSubmit={respond}>
          {writer && <>
            <div className="flex flex-wrap gap-2">
              {(["Link control", "Attach sealed version", "Upload evidence"] as const).map(action =>
                <button key={action} type="button" className="drill-quiet" disabled={busy} onClick={() => { setPanel(action); setError(""); }}>{action}</button>)}
            </div>
            {!!row.attachment && <div className="grid gap-2 rounded-lg border p-3">
              <strong>Current attachment</strong>
              <code className="break-all">SHA-256 {String(row.evidenceDigest)}</code>
              {confirmRevoke ? <>
                <p>This removes download access and returns the request for revision. Previously downloaded copies remain available.</p>
                <button type="button" disabled={busy} onClick={revoke}>Confirm revocation</button>
                <button type="button" className="drill-quiet" onClick={() => setConfirmRevoke(false)}>Cancel</button>
              </> : <button type="button" className="drill-quiet" disabled={busy} onClick={() => setConfirmRevoke(true)}>Revoke attachment</button>}
            </div>}
            {selected?.version ? <div className="grid gap-2 rounded-lg border p-3">
              <strong>{row.objectId ? "Replacement" : "Attachment"} - {selected.title} - Version {selected.version.Version}</strong>
              <code className="break-all">SHA-256 {selected.version.Digest}</code>
              <button type="button" className="drill-quiet" disabled={busy} onClick={() => { setSelected(undefined); setNotice(""); }}>Remove from draft</button>
            </div> : <p className="text-sm text-muted-foreground">Choose a sealed version or upload a file to share it with the assigned auditor. A control title alone provides no file access.</p>}
          </>}
          {notice && <p role="status">{notice}</p>}
          <label>Response<textarea required className="min-h-32" value={draft} onChange={e => setDraft(e.target.value)}/></label>
          <button disabled={busy || confirmRevoke || (row.Status === "Responded" && !selected)}>{busy && !panel ? "Saving..." : selected ? "Send response with attachment" : row.Status === "Returned" ? "Resubmit response" : "Send response"}</button>
        </form>}
        {!panel && error && <p role="alert">{error}</p>}
      </div>
    </Drawer>
    {panel && <Drawer open depth={1} title={panel} onClose={dismiss}>
      {choices ? <form className="grid gap-4" onSubmit={addReference}>
        {panel === "Upload evidence" ? <UploadFields controls={choices} required={false}/> :
          <label>{panel === "Attach sealed version" ? "Sealed evidence" : "Control"}<select required name="record">
            <option value="">{choices.length ? "Select a record" : "No matching records"}</option>
            {choices.map(c => <option key={c.id} value={c.id}>{c.title}{c.version && " - v" + c.version.Version + " - " + c.version.Uploaded + " - " + c.version.Digest.slice(0,12)}</option>)}
          </select></label>}
        <button disabled={busy || (!choices.length && panel !== "Upload evidence")}>
          {busy ? "Preparing..." : panel === "Upload evidence" ? "Upload and attach" : panel === "Link control" ? "Add reference" : "Attach sealed version to request"}
        </button>
      </form> : !error && <p role="status">Loading records...</p>}
      {error && <p role="alert">{error}</p>}
    </Drawer>}
  </>;
}
