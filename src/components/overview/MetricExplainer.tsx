import { ArrowRight, Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface ExplainerLink {
  label: string;
  href: string;
}

/**
 * Plain-English description of one measure: what it counts, why it matters and
 * where to go next. Explainers describe what is counted in words. They never
 * show weights or formulas.
 */
export interface MetricExplanation {
  /** What the number counts, in one or two sentences. */
  counts: string;
  /** Why someone running the program should care. */
  matters?: string;
  next?: ExplainerLink[];
}

export interface MetricExplainerProps {
  label: string;
  explanation: MetricExplanation;
  /** Extra classes on the trigger, for example to place it on a tile. */
  className?: string;
}

export function MetricExplainer({ label, explanation, className = "" }: MetricExplainerProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={"metric-info " + className} title={"About " + label} aria-label={"About " + label}
          data-metric-explainer="">
          <Info size={14} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} collisionPadding={12}
        className="metric-explainer w-80 rounded-xl border-border bg-card p-4 text-sm text-card-foreground shadow-xl">
        <div className="grid gap-3">
          <p className="m-0 font-semibold text-foreground">{label}</p>
          <div className="grid gap-1">
            <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">What it counts</p>
            <p className="m-0 leading-relaxed">{explanation.counts}</p>
          </div>
          {explanation.matters && (
            <div className="grid gap-1">
              <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Why it matters</p>
              <p className="m-0 leading-relaxed">{explanation.matters}</p>
            </div>
          )}
          {!!explanation.next?.length && (
            <div className="grid gap-1.5 border-t border-border pt-3">
              <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Next steps</p>
              <ul className="m-0 grid list-none gap-1 p-0">
                {explanation.next.map((link) => (
                  <li key={link.href + link.label}>
                    <a href={link.href}
                      className="inline-flex items-center gap-1.5 rounded-md font-semibold text-link underline decoration-link/30 underline-offset-2 hover:decoration-link">
                      {link.label}
                      <ArrowRight size={13} aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default MetricExplainer;
