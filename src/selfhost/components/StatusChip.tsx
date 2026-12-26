import type { StatusTone } from "@/design/tailwind-tokens";

// Each tone pairs the role color with its soft surface. Both meet AA contrast.
const toneClass: Record<StatusTone, string> = {
  success: "bg-success-soft text-success border-success/30",
  warning: "bg-warning-soft text-warning border-warning/30",
  danger: "bg-danger-soft text-danger border-danger/30",
  info: "bg-info-soft text-info border-info/30",
  neutral: "bg-muted text-muted-foreground border-border",
};

const tones: [RegExp, StatusTone][] = [
  [/\b(failed|failing|error|overdue|rejected|expired|revoked|missing|blocked|stale|gap|declined|denied|critical|high)\b/i, "danger"],
  [/\b(pending|draft|in review|practice|not run|untested|expiring|sent|partial|due soon|open|returned|in preparation|unreviewed|incomplete|medium|follow up)\b/i, "warning"],
  [/\b(passed|approved|ready|done|reviewed|fresh|active|responded|met|covered|accepted|operational|submitted|sample drawn|low|current|published|mitigate)\b/i, "success"],
  [/\b(recorded|sample|info)\b/i, "info"],
];

/** Picks a tone from the label so call sites only pass the text they show. */
export function toneFor(label: string): StatusTone {
  return tones.find(([pattern]) => pattern.test(label))?.[1] ?? "neutral";
}

const descriptions: Record<string,string> = {
  Fresh: "The record is within the first 75% of its renewal period.",
  Passed: "The latest recorded test met the control criteria.",
  Failed: "The latest test found an issue. Review the result and plan a fix.",
  "In preparation": "Complete the audit scope before drawing a sample.",
  "Sample drawn": "The audit sample has been selected.",
  "Review overdue": "The scheduled review date has passed.",
  Stale: "The renewal date has passed. Check for newer evidence.",
  "Due soon": "The file is in the last quarter of its renewal period.",
  Missing: "No file or written attestation is attached.",
  Locked: "An audit protects this version. Create a new version to make changes.",
  "Not tested": "No test result has been recorded.",
  Pending: "A decision is still needed.",
  Draft: "This record is still being prepared.",
  Overdue: "The due date has passed.",
  Partial: "A control is linked but coverage is incomplete.",
  Gap: "No control covers this requirement or an exception expired.",
};

export function StatusChip({ label, tone, inline }: { inline?:boolean; label?: string; tone?: StatusTone }) {
  if (!label) return null;
  const hint = Object.hasOwn(descriptions, label) ? descriptions[label] : undefined;
  const resolved = tone ?? toneFor(label);
  return (
    <span
      className={"status-chip inline-flex w-fit items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold leading-5 " + toneClass[resolved]}
      data-tone={resolved}
      title={inline ? undefined : hint}
      tabIndex={hint && !inline ? 0 : undefined}
      role={hint ? "note" : undefined}
      aria-label={hint ? label + ". " + hint : undefined}
    >
      {label}
    </span>
  );
}
