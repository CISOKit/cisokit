import { useEffect, useState, type FormEvent } from "react";
import { Drawer } from "@/components/ui/drawer";
import { READINESS_DISCLAIMER } from "@/lib/hosting-copy";
import { frameworkExamples, type CoverageRow } from "../../../selfhost/coverage.mjs";

type Choice = { id: string; title: string };
type Panel = "Create control" | "Link control" | "Upload evidence";

export async function uploadEvidence(data: FormData) {
  const file = data.get("file");
  if (!(file instanceof File) || !file.size || file.size > 4000000) throw new Error("Invalid file");
  const encoded = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const { api } = await import("@/selfhost/api");
  const title = String(data.get("title") || "").trim() || file.name;
  const { id } = await api<{ id: string }>("data/evidence-vault", {
    title, Control: data.get("Control"), Owner: data.get("Owner"), file: encoded,
  });
  return { id, title };
}

export function UploadFields({ controls, required = true }: { controls: Choice[]; required?: boolean }) {
  return <>
    <label>Control<select name="Control" required={required}>
      {!required && <option value="">No control</option>}
      {controls.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
    </select></label>
    <label>Title<input name="title" placeholder="Defaults to file name"/></label>
    <label>Owner<input name="Owner"/></label>
    <label>Evidence file (up to 4 MB)<input type="file" required name="file" onChange={event => {
      const file = event.target.files?.[0];
      event.target.setCustomValidity(file && (!file.size || file.size > 4000000) ? "Choose a nonempty file up to 4 MB." : "");
    }}/></label>
  </>;
}

export function RequirementDrawer({ row, onClose, onRefresh, notStarted }: {
  row: CoverageRow; onClose: () => void; onRefresh: (rows: CoverageRow[]) => void; notStarted: boolean;
}) {
  const controlsPath = typeof location !== "undefined" && location.pathname.startsWith("/sample/") ? "/sample/controls" : "/controls";
  const [loading, setLoading] = useState(true);
  const [controls, setControls] = useState<Choice[]>();
  const [panel, setPanel] = useState<Panel>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [created, setCreated] = useState<Choice>();
  useEffect(() => {
    let active = true;
    void import("@/selfhost/api").then(async ({ api, sample }) => {
      if (sample) return;
      const { role } = await api<{ role: string }>("config");
      if (role === "admin" || role === "editor") {
        const list = await api<Choice[]>("data/controls");
        if (active) setControls(list);
      }
    }).catch(() => { if (active) setMessage("Control actions unavailable. Reopen to retry."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const available = controls?.filter(c => !row.controls.some(link => link.id === c.id)) ?? [];
  const mapped = frameworkExamples.filter(e => e.requirement === row.requirement);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setProblem("");
    let pending = created;
    try {
      const { api } = await import("@/selfhost/api");
      if (panel === "Upload evidence") {
        await uploadEvidence(data);
      } else {
        if (panel === "Create control" && !pending) {
          const title = String(data.get("title")).trim();
          const { id } = await api<Choice>("data/controls", {
            title, Owner: data.get("Owner"), "Test procedure": data.get("procedure"), "Test result": "Not run",
          });
          pending = { id, title };
          setCreated(pending);
          setControls(list => [...(list ?? []), { id, title }]);
        }
        await api("data/control-crosswalk", {
          title: row.requirement, Requirement: row.requirement, Control: pending?.id ?? data.get("Control"),
          Rationale: data.get("Rationale"),
        });
      }
      setPanel(undefined);
      setCreated(undefined);
      setMessage(panel === "Upload evidence" ? "Evidence uploaded." : "Control linked.");
      try {
        onRefresh((await api<{ rows: CoverageRow[] }>("coverage")).rows);
      } catch {
        setMessage("Saved. Reload to see updated coverage.");
      }
    } catch {
      setProblem(pending ? "Control created. Retry the link or select it later under Link control." : "Could not save. Check your entries and try again.");
    } finally {
      setBusy(false);
    }
  }
  return <>
    <Drawer open size="lg" title={row.requirement} onClose={() => { if (!busy) onClose(); }}
      description={(notStarted ? "Not started" : row.status === "Covered" ? "Met" : row.status) + " · " +
        row.controls.filter(c => c.ready).length + " of " + row.controls.length + " linked controls ready"}>
      <div data-crosswalk-drawer="" className="grid gap-5">
        <section><h3>Mapped framework requirements</h3>
          {mapped.map(m => <p key={m.library + m.ref}>{m.library} <code>{m.ref}</code></p>)}
          {!mapped.length && <p>No illustrative framework references.</p>}
        </section>
        <section><h3>Linked controls and evidence</h3>
          {!row.controls.length && <p>No control linked. Create or link a control to start coverage.</p>}
          {row.controls.map(c => <div key={c.id} className="grid gap-1 border-b border-border py-2">
            <strong>{c.title}</strong><span className={c.ready ? "text-success" : "text-muted-foreground"}>
              {c.ready ? "Tested, evidence fresh" : c.reason}</span>
            <a href={controlsPath + "#control=" + encodeURIComponent(c.id)} className="w-fit text-sm font-semibold"
              data-open-playbook={c.id}>Open compliance playbook</a>
          </div>)}
        </section>
        {controls && <div className="flex flex-wrap gap-2">
          {(["Create control", "Link control", "Upload evidence"] as const).map(action =>
            <button key={action} type="button" disabled={busy || (action === "Upload evidence" && !row.controls.length) ||
              (action === "Link control" && !available.length)}
              onClick={() => { setPanel(action); setProblem(""); setMessage(""); }}>{action}</button>)}
        </div>}
        {loading && <p role="status">Checking control actions...</p>}
        {message && <p role="status">{message}</p>}
        <p className="text-xs text-muted-foreground">Framework references are illustrative links. {READINESS_DISCLAIMER}</p>
      </div>
    </Drawer>
    {panel && <Drawer open depth={1} title={panel} description={row.requirement}
      onClose={() => { if (!busy) { setPanel(undefined); setCreated(undefined); } }}>
      <form onSubmit={save} className="grid gap-4">
        {panel === "Create control" && <fieldset disabled={!!created} className="grid gap-3">
          <label>Control title<input name="title" required/></label>
          <label>Owner<input name="Owner"/></label>
          <label>Test procedure<textarea name="procedure"/></label>
        </fieldset>}
        {panel === "Link control" && <label>Control<select name="Control" required>
          <option value="">Select a control</option>
          {available.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select></label>}
        {panel === "Upload evidence" ? <UploadFields controls={row.controls}/> :
          <label>Why does this control apply?<textarea name="Rationale"/></label>}
        {problem && <p role="alert">{problem}</p>}
        <button disabled={busy}>{busy ? "Saving..." : created ? "Retry link" : panel === "Create control" ? "Create and link" : panel}</button>
      </form>
    </Drawer>}
  </>;
}
