import { useMemo, useState, type ReactNode } from "react";
import { FormValidationError, RecordSheet } from "@/components/ui/sheet";
import {
  CATEGORIES, FREQUENCIES, PRIORITIES, RESPONSES, SCALE, SOURCES, TIERS, formProblem, idList, parentOptions, type Row,
} from "@/selfhost/uplift/risk-register/register";

const FIELDSET = "grid gap-3 rounded-lg border border-border p-4";
const LEGEND = "px-1 text-sm font-semibold";
const GRID = "grid gap-3 sm:grid-cols-2";

function Choice({ name, label, options, value, empty, onChange, required }: {
  name: string; label: string; options: readonly string[]; value?: string; empty?: string; onChange?: (v: string) => void; required?: boolean;
}) {
  return <label>{label}
    <select name={name} defaultValue={value || ""} required={required} onChange={onChange ? e => onChange(e.target.value) : undefined}>
      {empty !== undefined && <option value="">{empty}</option>}
      {options.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  </label>;
}

/** Checkbox list that submits one comma separated field, so FormData keeps every choice. */
function LinkPicker({ name, label, records, selected, hint }: { name: string; label: string; records: Row[]; selected: string[]; hint: string }) {
  const [ids, setIds] = useState<string[]>(selected);
  const [query, setQuery] = useState("");
  const known = new Set(records.map(r => r.id));
  const shown = records.filter(r => !query || String(r.title || "").toLowerCase().includes(query.toLowerCase())).slice(0, 50);
  return <fieldset className={FIELDSET} data-risk-links={name}>
    <legend className={LEGEND}>{label}</legend>
    {/* When the list could not load, keep the saved links instead of clearing them. */}
    <input type="hidden" name={name} value={(records.length ? ids.filter(id => known.has(id)) : selected).join(", ")}/>
    {records.length === 0 ? <p className="!m-0 text-sm text-muted-foreground">{hint}</p> : <>
      {records.length > 8 && <input type="search" aria-label={"Search " + label.toLowerCase()} placeholder="Search by title"
        value={query} onChange={e => setQuery(e.target.value)}/>}
      <ul className="!m-0 grid max-h-48 list-none gap-1 overflow-y-auto !p-0">
        {shown.map(r => <li key={r.id}>
          <label className="!flex !flex-row items-center gap-2 !font-normal">
            <input type="checkbox" checked={ids.includes(r.id)}
              onChange={e => setIds(prev => e.target.checked ? [...prev, r.id] : prev.filter(id => id !== r.id))}/>
            <span className="truncate">{r.title || "Untitled"}</span>
          </label>
        </li>)}
      </ul>
      <p className="!m-0 text-xs text-muted-foreground">{ids.filter(id => known.has(id)).length} selected</p>
    </>}
  </fieldset>;
}

function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return <fieldset className={FIELDSET}>
    <legend className={LEGEND}>{title}</legend>
    {hint && <p className="!m-0 text-xs text-muted-foreground">{hint}</p>}
    {children}
  </fieldset>;
}

/**
 * Structured risk editor: identification, classification and hierarchy, inherent
 * and residual assessment, treatment, governed acceptance, transfer, schedule and
 * links. A missing residual assessment stays unassessed.
 */
export function RiskFormDialog({ risk, risks, controls, evidence, onSave, onClose }: {
  risk: Row; risks: Row[]; controls: Row[]; evidence: Row[];
  onSave: (data: FormData) => Promise<void>; onClose: () => void;
}) {
  const [response, setResponse] = useState<string>(risk.Response || "");
  const [tier, setTier] = useState<string>(risk["Risk tier"] || "");
  const parents = useMemo(() => parentOptions(risk, tier, risks), [risk, tier, risks]);
  const currentEvidence = evidence.filter(e => !e.archivedAt && !e.supersededBy);
  const save = async (data: FormData) => {
    const values = Object.fromEntries([...data.entries()].map(([k, v]) => [k, String(v)]));
    const problem = formProblem(values);
    if (problem) throw new FormValidationError(problem);
    await onSave(data);
  };
  return <RecordSheet title={risk.id ? "Edit risk" : "New risk"} onClose={onClose} onSave={save}
    description={<p>Scores are illustrative likelihood times impact. Leave the residual assessment blank until treatment has been assessed. Saving changes resets any acceptance approval.</p>}>
    <Section title="Risk">
      <label>Title<input name="title" required maxLength={300} defaultValue={risk.title || ""}/></label>
      <label>Description<textarea name="Description" maxLength={16000} defaultValue={risk.Description || ""}
        placeholder="What could happen, why and what it would affect"/></label>
      <div className={GRID}>
        <label>Owner<input name="Owner" maxLength={300} defaultValue={risk.Owner || ""} placeholder="Accountable person or email"/></label>
        <Choice name="Risk source" label="Source" options={SOURCES} value={risk["Risk source"]} empty="Not set"/>
      </div>
    </Section>
    <Section title="Classification and hierarchy" hint="Findings roll up to themes and themes to business risks.">
      <div className={GRID}>
        <Choice name="Category" label="Category" options={CATEGORIES} value={risk.Category} empty="Not set"/>
        <Choice name="Priority" label="Priority" options={PRIORITIES} value={risk.Priority} empty="Not set"/>
        <Choice name="Risk tier" label="Tier" options={TIERS} value={risk["Risk tier"]} empty="Not set" onChange={setTier}/>
        <label>Parent risk
          <select name="Parent risk" defaultValue={risk["Parent risk"] || ""} key={tier}>
            <option value="">No parent</option>
            {parents.map(p => <option key={p.id} value={p.id}>{p.title}{p["Risk tier"] ? " (" + p["Risk tier"] + ")" : ""}</option>)}
          </select>
        </label>
      </div>
    </Section>
    <Section title="Inherent assessment" hint="Before any treatment.">
      <div className={GRID}>
        <Choice name="Likelihood" label="Likelihood" options={SCALE} value={risk.Likelihood || "Medium"} required/>
        <Choice name="Impact" label="Impact" options={SCALE} value={risk.Impact || "Medium"} required/>
      </div>
    </Section>
    <Section title="Residual assessment" hint="After treatment. Leave both unassessed until you have evidence of the effect.">
      <div className={GRID}>
        <Choice name="Residual likelihood" label="Residual likelihood" options={SCALE} value={risk["Residual likelihood"]} empty="Unassessed"/>
        <Choice name="Residual impact" label="Residual impact" options={SCALE} value={risk["Residual impact"]} empty="Unassessed"/>
      </div>
    </Section>
    <Section title="Treatment">
      <div className={GRID}>
        <Choice name="Response" label="Response" options={RESPONSES} value={risk.Response} empty="Not decided" onChange={setResponse}/>
        <label>Treatment owner<input name="Treatment owner" maxLength={300} defaultValue={risk["Treatment owner"] || ""} placeholder="Defaults to the risk owner"/></label>
      </div>
      <label>{response === "Mitigate" ? "Mitigation plan" : response === "Avoid" ? "Activity to stop" : response === "Transfer" ? "Transfer arrangement" : "Treatment and justification"}
        <textarea name="Treatment" maxLength={16000} defaultValue={risk.Treatment || ""} required={response === "Mitigate"}/></label>
      {response === "Mitigate" && <p className="!m-0 text-xs text-muted-foreground">Saving a new plan opens a remediation action with the treatment owner and remediation deadline.</p>}
      {response === "Transfer" && <label>Transferred to<input name="Transferred to" maxLength={300} required defaultValue={risk["Transferred to"] || ""}
        placeholder="Insurer, supplier or other party"/></label>}
      {response !== "Transfer" && <input type="hidden" name="Transferred to" value={risk["Transferred to"] || ""}/>}
      <label>Remediation due date<input type="date" name="Remediation due date" defaultValue={risk["Remediation due date"] || ""}/></label>
    </Section>
    {response === "Accept" ? <Section title="Acceptance" hint="An administrator other than the owner approves. Approval lapses after the expiry date.">
      <label>Acceptance rationale<textarea name="Acceptance rationale" maxLength={16000} defaultValue={risk["Acceptance rationale"] || ""}
        placeholder="Why the remaining exposure is acceptable and any conditions"/></label>
      <label>Acceptance expiry<input type="date" name="Acceptance expiry" defaultValue={risk["Acceptance expiry"] || ""}/></label>
    </Section> : <>
      <input type="hidden" name="Acceptance rationale" value={risk["Acceptance rationale"] || ""}/>
      <input type="hidden" name="Acceptance expiry" value={risk["Acceptance expiry"] || ""}/>
    </>}
    <Section title="Review schedule" hint="Recording a review moves the next review date forward by the frequency.">
      <div className={GRID}>
        <label>Next review<input type="date" name="Review date" defaultValue={risk["Review date"] || ""}/></label>
        <Choice name="Review frequency" label="Frequency" options={FREQUENCIES} value={risk["Review frequency"]} empty="Not recurring"/>
      </div>
    </Section>
    <LinkPicker name="Mitigating controls" label="Mitigating controls" records={controls} selected={idList(risk["Mitigating controls"])}
      hint="Add controls first to link them here."/>
    <LinkPicker name="Linked evidence" label="Linked evidence" records={currentEvidence} selected={idList(risk["Linked evidence"])}
      hint="Save evidence in the Evidence Vault to link it here."/>
  </RecordSheet>;
}

export default RiskFormDialog;
