import Surface from "@/components/primitives/Surface";

/** One workspace setup step. */
export interface WorkspaceStep {
  id: string;
  label: string;
  done: boolean;
  /** Where to finish the step, for example "/setup#identity". */
  href?: string;
  /** Short line under the label, for example "3 controls tested". */
  detail?: string;
}

export interface WorkspaceProgressProps {
  steps: WorkspaceStep[];
  title?: string;
  /** Force the open state. By default the card opens while steps remain and collapses once all are done. */
  open?: boolean;
}

export function workspaceProgress(steps: WorkspaceStep[]) {
  const done = steps.filter((s) => s.done).length;
  const total = steps.length;
  return {
    done,
    total,
    percent: total ? Math.round((100 * done) / total) : 100,
    complete: total > 0 && done === total,
    next: steps.find((s) => !s.done),
  };
}

/**
 * Compact setup stepper. Uses a native details element so it opens and
 * collapses without script, and collapses to one line once every step is done.
 */
export function WorkspaceProgress({ steps, title = "Workspace setup", open }: WorkspaceProgressProps) {
  const { done, total, percent, complete, next } = workspaceProgress(steps);
  if (!total) return null;
  return (
    <Surface as="section" padding="sm" aria-label={title} data-workspace-progress={complete ? "complete" : "open"}>
      <details open={open ?? !complete} className="group">
        <summary title="Show or hide the setup steps" className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
          <span
            aria-hidden="true"
            className={
              "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold " +
              (complete ? "bg-success text-success-foreground" : "bg-muted text-foreground")
            }
          >
            {complete ? "✓" : done}
          </span>
          <span className="grid min-w-0 flex-1 gap-1">
            <span className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold">{complete ? title + " complete" : title}</span>
              <span className="text-sm tabular-nums text-muted-foreground">
                {done} of {total} steps
              </span>
            </span>
            <span
              role="progressbar"
              aria-label={title + " progress"}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="block h-1.5 w-full overflow-hidden rounded-full bg-muted"
            >
              <span
                className={"block h-full rounded-full " + (complete ? "bg-success" : "bg-primary")}
                style={{ width: percent + "%" }}
              />
            </span>
            {!complete && next && <span className="text-xs text-muted-foreground">Next: {next.label}</span>}
          </span>
          <span aria-hidden="true" className="text-muted-foreground transition-transform group-open:rotate-180">
            {"▾"}
          </span>
        </summary>
        <ol className="mt-3 grid gap-1 list-none p-0 m-0">
          {steps.map((step, i) => {
            const link = !step.done && step.href ? step.href : undefined;
            const row = "grid grid-cols-[auto_1fr_auto] items-center gap-3 rounded-lg px-2 py-1.5";
            const body = <>
              <span
                aria-hidden="true"
                className={
                  "inline-flex h-5 w-5 items-center justify-center rounded-full border text-[0.7rem] font-semibold tabular-nums " +
                  (step.done ? "border-success bg-success text-success-foreground" : "border-border-strong text-muted-foreground")
                }
              >
                {step.done ? "✓" : i + 1}
              </span>
              <span className="grid min-w-0">
                <span className={step.done ? "text-muted-foreground" : "font-medium"}>
                  {step.label}
                  <span className="sr-only">{step.done ? ", done" : ", to do"}</span>
                </span>
                {step.detail && <span className="text-xs text-muted-foreground">{step.detail}</span>}
              </span>
              {link ? (
                <span className="step-finish inline-flex items-center gap-1 text-sm font-semibold whitespace-nowrap">
                  Finish<span aria-hidden="true">{"›"}</span>
                </span>
              ) : (
                <span />
              )}
            </>;
            return (
              <li key={step.id} data-step={step.id} data-done={step.done ? "1" : "0"} className={link ? undefined : row}>
                {link ? <a href={link} className={row + " step-row !text-foreground !no-underline"}>{body}</a> : body}
              </li>
            );
          })}
        </ol>
      </details>
    </Surface>
  );
}

export default WorkspaceProgress;
