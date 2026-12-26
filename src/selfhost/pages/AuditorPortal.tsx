import { Discussion, type DiscussionProps } from "@/components/auditor/Discussion";
import { useEffect, useState, type FormEvent } from "react";
import { Drawer } from "@/components/ui/drawer";
import { UploadFields, uploadEvidence } from "@/components/crosswalk/RequirementDrawer";
import { DRAW_LABELS, drawKind, responseProblem, type AuditorRow } from "@/lib/auditor-portal/requests";

type Choice = { id: string; title: string };
type Panel = "Link control" | "Link evidence" | "Upload evidence";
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
  const [draft, setDraft] = useState("");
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
    const path = panel === "Link evidence" ? "data/evidence-vault" : "data/controls";
    void import("../api").then(({ api }) => api<(Choice & { object?: string })[]>(path))
      .then(list => {
        if (active) setChoices(list.filter(c => panel !== "Link evidence" || c.object).map(({ id, title }) => ({ id, title })));
      }).catch(() => { if (active) setError("Could not load records. Close this panel and try again."); });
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
      const item = panel === "Upload evidence" ? await uploadEvidence(data) : choices.find(c => c.id === data.get("record"));
      if (!item) return;
      const control = panel === "Link control";
      const path = (control ? "/controls#" : "/evidence-vault#") + encodeURIComponent(item.id);
      const reference = (control ? "Control: " : "Evidence: ") + item.title + " (" + path + ")";
      setDraft(value => [value, reference].filter(Boolean).join("\n"));
      setNotice(panel === "Upload evidence" ? "Saved in Evidence Vault. Review the reference before sending." : "Reference added to the draft.");
      dismiss();
    } catch {
      setError("Upload failed. Check the file and try again.");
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
      await onRespond(String(row.id), draft.trim());
      onClose();
    } catch {
      setError("Could not save the response. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return <>
    <Drawer open size="lg" title={String(row.title || "Evidence request")} description={auditTitle}
      onClose={() => { if (!busy) onClose(); }}>
      <div className="grid gap-4 [overflow-wrap:anywhere]">
        <dl className="grid gap-2">
          {["Due date", "Status", "Evidence request", "Sample", "Method", "Response"].map(field =>
            (field === "Due date" || !!row[field]) && <div key={field}>
              <dt className="font-semibold">{field}</dt><dd className="whitespace-pre-wrap">{String(row[field] || "Not set")}</dd>
            </div>)}
        </dl>
        <p>{DRAW_LABELS[kind]}</p>
        {href && <a href={href}>{kind === "receipt" ? "Download mapping receipt" : "Download sealed evidence"}</a>}
        <Discussion row={row} role={role} onReview={onReview}/>
        {onRespond && <form className="grid gap-3" onSubmit={respond}>
          {writer && <>
            <div className="flex flex-wrap gap-2">
              {(["Link control", "Link evidence", "Upload evidence"] as const).map(action =>
                <button key={action} type="button" disabled={busy} onClick={() => { setPanel(action); setError(""); }}>{action}</button>)}
            </div>
            <p className="text-sm text-muted-foreground">Sending shares the titles and staff links in your response with the auditor. Links grant no file access and leave the original sample unchanged.</p>
          </>}
          {notice && <p role="status">{notice}</p>}
          <label>Response<textarea required className="min-h-32" value={draft} onChange={e => setDraft(e.target.value)}/></label>
          <button disabled={busy}>{busy && !panel ? "Sending..." : row.Status === "Returned" ? "Resubmit response" : "Send response"}</button>
        </form>}
        {!panel && error && <p role="alert">{error}</p>}
      </div>
    </Drawer>
    {panel && <Drawer open depth={1} title={panel} onClose={dismiss}>
      {choices ? <form className="grid gap-4" onSubmit={addReference}>
        {panel === "Upload evidence" ? <UploadFields controls={choices} required={false}/> :
          <label>{panel === "Link evidence" ? "Sealed evidence" : "Control"}<select required name="record">
            <option value="">{choices.length ? "Select a record" : "No matching records"}</option>
            {choices.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select></label>}
        <button disabled={busy || (!choices.length && panel !== "Upload evidence")}>
          {busy ? "Adding reference..." : panel === "Upload evidence" ? "Upload and add reference" : "Add reference"}
        </button>
      </form> : !error && <p role="status">Loading records...</p>}
      {error && <p role="alert">{error}</p>}
    </Drawer>}
  </>;
}
