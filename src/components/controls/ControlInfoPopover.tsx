import { useState } from "react";
import { Clock3, Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { effortLabels } from "@/lib/control-playbooks/catalog";
import { playbookBrief } from "@/lib/control-playbooks/resolver";
import type { PlaybookSubject } from "@/lib/control-playbooks/types";

/** Body of the info popover. Exported so it can be rendered and tested on its own. */
export function ControlInfoContent({ subject, onOpenPlaybook }: { subject: PlaybookSubject; onOpenPlaybook?: () => void }) {
  const brief = playbookBrief(subject);
  return <div className="grid gap-3 text-sm" data-control-info="">
    <div className="grid gap-1">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{brief.label}</span>
      <p className="!m-0 leading-relaxed text-foreground">{brief.summary}</p>
    </div>
    <div className="grid gap-1">
      <span className="text-xs font-semibold text-muted-foreground">How to fulfill it</span>
      <ol className="!m-0 grid list-decimal gap-1 !pl-5 text-foreground">
        {brief.how.map(step => <li key={step}>{step}</li>)}
      </ol>
    </div>
    <p className="!m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
      <Clock3 size={14} aria-hidden="true"/>
      <span><b className="font-semibold text-foreground">{effortLabels[brief.effort.level]}.</b> {brief.effort.estimate}.</span>
    </p>
    {onOpenPlaybook && <button type="button" onClick={onOpenPlaybook}
      className="!w-full !rounded-lg !border !border-primary !bg-primary !px-3 !py-1.5 !text-sm !font-semibold !text-primary-foreground hover:!bg-primary/90">
      Open the full playbook
    </button>}
  </div>;
}

/** Small "what is this" popover: what the control is, how to fulfill it and the effort. */
export function ControlInfoPopover({ subject, title, onOpenPlaybook }: {
  subject: PlaybookSubject;
  /** Control title, used for the accessible trigger name. */
  title?: string;
  onOpenPlaybook?: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Close first, so the popover never lingers behind the playbook drawer.
  const openPlaybook = onOpenPlaybook && (() => { setOpen(false); onOpenPlaybook(); });
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger aria-label={"About " + (title || subject.title || "this control")}
      onClick={event => event.stopPropagation()}
      className="!inline-grid !size-6 !w-6 shrink-0 place-items-center !rounded-full !border-0 !bg-transparent !p-0 !text-muted-foreground hover:!bg-muted hover:!text-foreground">
      <Info size={15} aria-hidden="true"/>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-80 rounded-xl border-border bg-card p-4 shadow-lg" onClick={event => event.stopPropagation()}>
      <ControlInfoContent subject={subject} onOpenPlaybook={openPlaybook}/>
    </PopoverContent>
  </Popover>;
}
