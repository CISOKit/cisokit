import { useId, useRef, useState, type ReactNode } from "react";
import { Check, CircleCheck, ChevronDown, FileText, Network, ShieldCheck } from "lucide-react";

export interface OnboardingStep {
  title: string;
  content: ReactNode;
  /** For checks that depend on the configured provider or server state. */
  blocked?: boolean;
  /** One line shown under a completed, collapsed step. */
  summary?: ReactNode;
  /** Already complete from saved settings, so the step opens with a check mark. */
  done?: boolean;
}

export interface OnboardingResult { controls: number; draftPolicies: number; frameworks?: number }

export interface OnboardingStepperProps {
  steps: [OnboardingStep, ...OnboardingStep[]];
  onFinish: (data: FormData) => Promise<OnboardingResult>;
  overviewHref?: string;
  finishLabel?: string;
  className?: string;
  /** Extra links on the payoff screen. */
  next?: { label: string; href: string }[];
}

function Payoff({ result, overviewHref, next = [] }: { result: OnboardingResult; overviewHref: string; next?: OnboardingStepperProps["next"] }) {
  const frameworks = result.frameworks;
  const stats = [
    { icon: <ShieldCheck size={20}/>, value: result.controls, label: result.controls === 1 ? "control" : "controls" },
    { icon: <FileText size={20}/>, value: result.draftPolicies, label: result.draftPolicies === 1 ? "draft policy" : "draft policies" },
    ...(frameworks === undefined ? [] : [{ icon: <Network size={20}/>, value: frameworks, label: frameworks === 1 ? "framework mapped" : "frameworks mapped" }]),
  ];
  return <section data-workspace-ready="" aria-labelledby="workspace-ready-heading"
    className="grid justify-items-center gap-6 rounded-2xl border border-success/30 bg-card p-8 text-center shadow-sm sm:p-12">
    <span aria-hidden="true" className="grid size-16 place-items-center rounded-full bg-success-soft">
      <CircleCheck size={36} className="text-success"/>
    </span>
    <div className="grid gap-2">
      <h2 id="workspace-ready-heading" tabIndex={-1} ref={node => node?.focus()} className="!text-[1.875rem] font-semibold text-ink-primary">
        Your workspace is ready
      </h2>
      <p className="!m-0 text-lg text-muted-foreground">
        {stats.map(stat => stat.value + " " + stat.label).join(", ")}
      </p>
    </div>
    <ul className="grid w-full max-w-3xl gap-3 sm:grid-cols-3">
      {stats.map(stat => <li key={stat.label} className="grid justify-items-center gap-1 rounded-xl border border-border bg-surface p-5">
        <span aria-hidden="true" className="text-primary">{stat.icon}</span>
        <strong className="text-4xl font-semibold tabular-nums text-ink-primary">{stat.value}</strong>
        <span className="text-sm text-muted-foreground">{stat.label}</span>
      </li>)}
    </ul>
    <div className="flex flex-wrap justify-center gap-3">
      <a className="rounded-lg bg-primary px-5 py-3 font-semibold !text-primary-foreground !no-underline" href={overviewHref}>Go to Overview</a>
      {next.map(link => <a key={link.href} href={link.href}
        className="rounded-lg border border-border-strong bg-card px-5 py-3 font-semibold !text-foreground !no-underline hover:bg-surface">{link.label}</a>)}
    </div>
  </section>;
}

export function OnboardingStepper({ steps, onFinish, overviewHref = "/", finishLabel = "Finish setup", className = "", next }: OnboardingStepperProps) {
  const prefix = useId();
  // Steps already satisfied by saved settings start checked; the first open one is active.
  const saved = steps.findIndex(step => !step.done || step.blocked);
  const start = saved < 0 ? steps.length - 1 : saved;
  const [current, setCurrent] = useState(start);
  const [completed, setCompleted] = useState(start);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [result, setResult] = useState<OnboardingResult>();
  const headings = useRef<(HTMLButtonElement | null)[]>([]);

  function move(index: number) {
    setCurrent(index);
    setError(false);
    requestAnimationFrame(() => headings.current[index]?.focus({ preventScroll: true }));
  }

  if (result) return <Payoff result={result} overviewHref={overviewHref} next={next}/>;

  const last = current === steps.length - 1;
  return <form noValidate className={"onboarding grid gap-4 " + className} data-onboarding-stepper="" onSubmit={async event => {
    event.preventDefault();
    if (saving || steps[current].blocked) return;
    const form = event.currentTarget;
    const panels = form.querySelectorAll<HTMLElement>("[data-step-panel]");
    // Every panel stays mounted, so FormData includes the fields of all steps.
    for (let index = 0; index <= current; index++) {
      const invalid = panels[index].querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        "input:invalid,select:invalid,textarea:invalid"
      );
      if (steps[index].blocked || invalid) {
        move(index);
        requestAnimationFrame(() => invalid?.reportValidity());
        return;
      }
    }
    if (!last) {
      setCompleted(Math.max(completed, current + 1));
      move(current + 1);
      return;
    }
    setSaving(true);
    setError(false);
    try {
      setResult(await onFinish(new FormData(form)));
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }}>
    <div className="flex items-center gap-3">
      <p className="!m-0 text-sm font-medium text-muted-foreground" role="status">Step {current + 1} of {steps.length}</p>
      <div aria-hidden="true" className="h-1.5 max-w-xs flex-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: (100 * (current + 1)) / steps.length + "%" }}/>
      </div>
    </div>
    <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      {steps.map((step, index) => {
        const active = index === current;
        const done = index < completed && !step.blocked && !active;
        const id = prefix + index;
        return <li key={id} className={active ? "bg-card" : "bg-surface/40"}>
          <div className="flex items-center gap-3 px-5 py-4">
            <h2 className="!m-0 min-w-0 flex-1 !text-base">
              <button type="button" ref={node => { headings.current[index] = node; }}
                aria-current={active ? "step" : undefined} aria-expanded={active} aria-controls={id}
                disabled={saving || index > completed} onClick={() => move(index)}
                className="!m-0 flex !w-full items-center gap-3 !rounded-none !border-0 !bg-transparent !p-0 text-left font-semibold !text-foreground disabled:!opacity-60">
                <span aria-hidden="true" data-step={index + 1}
                  className={"grid size-8 shrink-0 place-items-center rounded-full border-2 text-sm font-bold " +
                    (done ? "border-success bg-success text-success-foreground" : active ? "border-primary bg-primary text-primary-foreground before:content-[attr(data-step)]" :
                      "border-border-strong bg-card text-muted-foreground before:content-[attr(data-step)]")}>
                  {done && <Check size={16}/>}
                </span>
                <span className="sr-only">{index + 1}. </span>{step.title}
              </button>
            </h2>
            {done && <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">
              <Check size={12} aria-hidden="true"/>Done</span>}
            <ChevronDown aria-hidden="true" size={16} className={"shrink-0 text-muted-foreground transition-transform " + (active ? "rotate-180" : "")}/>
          </div>
          {done && step.summary && <p className="!mb-3 !mt-0 px-5 pl-16 text-sm text-muted-foreground">{step.summary}</p>}
          <div id={id} data-step-panel="" hidden={!active} className={(active ? "grid" : "hidden") + " gap-4 px-5 pb-6 sm:pl-16"}
            onChange={() => setCompleted(value => Math.min(value, index))}>
            {step.content}
          </div>
        </li>;
      })}
    </ol>
    {/* Sticky action bar: it stays pinned to the bottom of the viewport while a long step scrolls. */}
    <footer data-onboarding-actions="" className="sticky bottom-4 z-10 flex flex-wrap items-center justify-end gap-3 rounded-xl border border-border-strong/40 bg-card/95 px-5 py-3 shadow-lg backdrop-blur">
      {error ? <p role="alert" className="!my-0 !mr-auto">Setup could not be saved. Check your settings and try again.</p> :
        <p className="!my-0 !mr-auto text-sm text-muted-foreground">
          <span className="font-semibold text-foreground tabular-nums">{completed} of {steps.length}</span> complete
          {!last && <> · Next: {steps[current + 1].title}</>}
        </p>}
      {current > 0 && <button type="button" disabled={saving} onClick={() => move(current - 1)}
        className="!w-auto !rounded-lg !border !border-border-strong !bg-card !px-5 !py-2.5 !font-semibold !text-foreground hover:!bg-surface">Back</button>}
      <button type="submit" disabled={saving || steps[current].blocked}
        className="!w-auto !rounded-lg !border !border-primary !bg-primary !px-5 !py-2.5 !font-semibold !text-primary-foreground">
        {saving ? "Saving..." : last ? finishLabel : "Continue"}
      </button>
    </footer>
  </form>;
}

export default OnboardingStepper;
