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

export function StatusChip({ label, tone }: { label?: string; tone?: StatusTone }) {
  if (!label) return null;
  const resolved = tone ?? toneFor(label);
  return (
    <span
      className={"status-chip inline-flex w-fit items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold leading-5 " + toneClass[resolved]}
      data-tone={resolved}
    >
      {label}
    </span>
  );
}
