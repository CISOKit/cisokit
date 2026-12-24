import { ShieldCheck } from "lucide-react";
import { StatusChip } from "@/selfhost/components/StatusChip";
import type { StatusTone } from "@/design/tailwind-tokens";
import { mitigationSummary, type ControlReadiness, type MitigatingControl } from "@/lib/risk-register/drilldown";

const TONE: Record<ControlReadiness, StatusTone> = {
  Passing: "success", Failing: "danger", "Not tested": "warning", Missing: "neutral",
};

/**
 * Controls that reduce a risk, each with its readiness. A chip opens the Control
 * Compliance Playbook drawer for that control.
 */
export function MitigatingControls({ items, editHint }: { items: MitigatingControl[]; editHint?: string }) {
  return <section aria-label="Mitigating controls" data-mitigating-controls={items.length} className="grid gap-2">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="!m-0 inline-flex items-center gap-1.5 !text-sm !font-semibold">
        <ShieldCheck size={14} aria-hidden="true"/>Mitigating controls
      </h3>
      <span className="text-xs text-muted-foreground">{mitigationSummary(items)}</span>
    </div>
    {items.length > 0 ? <ul className="!m-0 flex list-none flex-wrap gap-2 !p-0">
      {items.map(item => <li key={item.id}>
        <a href={item.href} data-mitigating-control={item.id}
          aria-label={item.title + ", " + item.readiness + ". Open the control playbook"}
          className="inline-flex items-center gap-2 rounded-full border border-border bg-card py-1 pl-3 pr-1.5 text-sm font-medium text-foreground no-underline transition-colors hover:border-border-strong hover:bg-muted/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
          <span className="max-w-[16rem] truncate">{item.title}</span>
          <StatusChip label={item.readiness} tone={TONE[item.readiness]}/>
        </a>
      </li>)}
    </ul> : editHint && <p className="!m-0 text-sm text-muted-foreground">{editHint}</p>}
  </section>;
}

export default MitigatingControls;
