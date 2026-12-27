import { useState, type ReactNode } from "react";
import { CalendarClock, CheckCircle2, Lock, RotateCcw } from "lucide-react";
import { RecordSheet } from "@/components/ui/sheet";
import { StatusChip } from "@/selfhost/components/StatusChip";
import { formatDay, formatDateTime } from "@/lib/format";
import { LIFECYCLE_HELP, lifecycleOf, reviewStateOf, todayIso, type Row } from "@/selfhost/uplift/risk-register/register";
import { reloadRegister, riskPost } from "@/selfhost/uplift/risk-register/client";

const BUTTON = "!inline-flex !w-auto items-center gap-1.5 !rounded-md !border !border-border !bg-card !px-3 !py-1.5 !text-sm !font-semibold !text-foreground hover:!border-border-strong";
const PRIMARY = "!inline-flex !w-auto items-center gap-1.5 !rounded-md !border !border-primary !bg-primary !px-3 !py-1.5 !text-sm !font-semibold !text-primary-foreground";

type Step = "review" | "complete" | "close" | "reopen" | null;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid gap-0.5"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="!m-0 text-sm">{children}</dd></div>;
}

/**
 * Lifecycle panel in the risk drawer: status, review schedule, transfer and
 * avoidance completion, closure and reopening. The API enforces each step.
 */
export function RiskLifecycle({ risk, writable, onChanged = reloadRegister }: { risk: Row; writable: boolean; onChanged?: () => void }) {
  const [step, setStep] = useState<Step>(null);
  const lifecycle = lifecycleOf(risk);
  const review = reviewStateOf(risk);
  const closed = !!risk.closedAt;
  const reviews: Row[] = Array.isArray(risk.reviews) ? [...risk.reviews].reverse() : [];
  const run = (path: string, extra: (data: FormData) => Record<string, unknown>) => async (data: FormData) => {
    await riskPost("risks/" + encodeURIComponent(risk.id) + "/" + path, { revision: risk.revision, ...extra(data) });
    onChanged();
  };
  const completing = ["Transfer", "Avoid"].includes(risk.Response) && !risk.completedAt && !closed;
  return <section aria-label="Risk lifecycle" data-risk-lifecycle={lifecycle} className="grid gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="!m-0 !text-sm !font-semibold">Lifecycle</h3>
      <StatusChip label={lifecycle} tone={closed ? "neutral" : undefined}/>
    </div>
    {LIFECYCLE_HELP[lifecycle] && <p className="!m-0 text-sm text-muted-foreground">{LIFECYCLE_HELP[lifecycle]}</p>}
    <dl className="!m-0 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Fact label="Next review">{risk["Review date"] ? formatDay(risk["Review date"]) : "Not scheduled"}</Fact>
      <Fact label="Review state"><StatusChip label={review}/></Fact>
      <Fact label="Frequency">{risk["Review frequency"] || "Not recurring"}</Fact>
      <Fact label="Last reviewed">{risk.lastReviewedAt ? formatDay(risk.lastReviewedAt) + (risk.lastReviewedBy ? " by " + risk.lastReviewedBy : "") : "Never"}</Fact>
      {risk["Remediation due date"] && <Fact label="Remediation due">{formatDay(risk["Remediation due date"])}</Fact>}
      {risk.Response === "Transfer" && <Fact label="Transferred to">{risk["Transferred to"] || "Not recorded"}</Fact>}
      {risk.completedAt && <Fact label="Completed">{formatDay(risk.completedAt)} by {risk.completedBy}</Fact>}
      {closed && <Fact label="Closed">{formatDay(risk.closedAt)} by {risk.closedBy}</Fact>}
    </dl>
    {risk.completionNote && <p className="!m-0 text-sm"><b className="font-semibold">Completion.</b> {risk.completionNote}</p>}
    {closed && risk.closureReason && <p className="!m-0 text-sm"><b className="font-semibold">Closure reason.</b> {risk.closureReason}</p>}
    {writable && <div className="flex flex-wrap gap-2" data-risk-lifecycle-actions="">
      {!closed && <button type="button" className={BUTTON} onClick={() => setStep("review")}><CalendarClock size={14} aria-hidden="true"/>Record review</button>}
      {completing && <button type="button" className={PRIMARY} onClick={() => setStep("complete")}>
        <CheckCircle2 size={14} aria-hidden="true"/>{risk.Response === "Transfer" ? "Record transfer complete" : "Record avoidance complete"}</button>}
      {!closed && <button type="button" className={BUTTON} onClick={() => setStep("close")}><Lock size={14} aria-hidden="true"/>Close risk</button>}
      {closed && <button type="button" className={BUTTON} onClick={() => setStep("reopen")}><RotateCcw size={14} aria-hidden="true"/>Reopen risk</button>}
    </div>}
    {reviews.length > 0 && <details>
      <summary className="cursor-pointer text-sm font-medium">Review history ({reviews.length})</summary>
      <ol className="!m-0 grid list-none gap-2 !p-0 pt-2">
        {reviews.slice(0, 20).map((r, i) => <li key={String(r.at) + i} className="grid gap-0.5 rounded-md border border-border p-2 text-sm">
          <span className="text-xs text-muted-foreground">{formatDateTime(r.at, r.at)} by {r.by}
            {" · "}inherent {r.inherentScore ?? "unassessed"}, residual {r.residualScore ?? "unassessed"}{r.next ? " · next " + formatDay(r.next) : ""}</span>
          <span>{r.note}</span>
        </li>)}
      </ol>
    </details>}
    {step === "review" && <RecordSheet title="Record risk review" submitLabel="Record review" onClose={() => setStep(null)}
      description={<p>{risk["Review frequency"] ? "The next review defaults to one " + risk["Review frequency"].toLowerCase() + " period from today." : "This risk has no review frequency, so enter the next review date."}
        {risk.Response === "Accept" && !risk["Acceptance expiry"] ? " This acceptance expires on the review date, so moving it needs a fresh approval." : ""}</p>}
      onSave={run("review", d => ({ note: d.get("note"), nextReview: d.get("nextReview") || undefined }))}>
      <label>What did the review find?<textarea name="note" required maxLength={2000}/></label>
      <label>Next review{risk["Review frequency"] ? " (optional)" : ""}<input type="date" name="nextReview" min={todayIso()} required={!risk["Review frequency"]}/></label>
    </RecordSheet>}
    {step === "complete" && <RecordSheet title={risk.Response === "Transfer" ? "Record transfer complete" : "Record avoidance complete"} submitLabel="Record completion"
      onClose={() => setStep(null)} onSave={run("complete", d => ({ note: d.get("note") }))}
      description={<p>{risk.Response === "Transfer" ? "Confirm the agreement, cover or contract with " + (risk["Transferred to"] || "the other party") + " is in place." : "Confirm the activity has stopped."}</p>}>
      <label>How was it carried out?<textarea name="note" required maxLength={2000} placeholder="Reference the agreement, policy number or decommission record"/></label>
    </RecordSheet>}
    {step === "close" && <RecordSheet title="Close risk" submitLabel="Close risk" onClose={() => setStep(null)} onSave={run("close", d => ({ reason: d.get("reason") }))}
      description={<p>Closing needs every remediation action closed and verified, completion for a transfer or avoidance, a residual assessment for a mitigated risk and no open child risks.</p>}>
      <label>Why can this risk close?<textarea name="reason" required maxLength={2000}/></label>
    </RecordSheet>}
    {step === "reopen" && <RecordSheet title="Reopen risk" submitLabel="Reopen risk" onClose={() => setStep(null)} onSave={run("reopen", d => ({ reason: d.get("reason") }))}
      description={<p>Reopening keeps the closure on record. Any earlier acceptance needs a new approval.</p>}>
      <label>Why is this risk reopening?<textarea name="reason" required maxLength={2000}/></label>
    </RecordSheet>}
  </section>;
}

export default RiskLifecycle;
