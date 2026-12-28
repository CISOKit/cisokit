/**
 * Small drill-down primitives shared by the risk, audit, reporting and trust
 * pages. A tile is a real link or button, never a div with a click handler,
 * so it gets keyboard activation, a visible focus ring and an accessible name.
 */
import type { ReactNode } from "react";
import "./drill.css";

export type DrillTone = "neutral" | "danger" | "warning" | "success" | "info";

type TileProps = {
  label: string;
  value: ReactNode;
  /** Short destination hint, for example "Open controls". Shown under the value. */
  hint?: string;
  tone?: DrillTone;
  /** Accessible name. Defaults to "label value. hint". */
  name?: string;
  title?: string;
  empty?: boolean;
  testid?: string;
};

function body(label: string, value: ReactNode, hint?: string) {
  return <>
    <span className="drill-tile-label">{label}</span>
    <span className="drill-tile-value">{value}</span>
    {hint && <span className="drill-tile-hint" aria-hidden="true">{hint}</span>}
  </>;
}
const nameOf = (label: string, value: ReactNode, hint?: string) =>
  [label + (typeof value === "string" || typeof value === "number" ? " " + value : ""), hint].filter(Boolean).join(". ");

/** A metric that navigates to the records behind it. */
export function DrillLink({ href, label, value, hint, tone = "neutral", name, title, empty, testid }: TileProps & { href: string }) {
  return <a href={href} className="drill-tile" data-tone={tone} data-empty={empty ? "" : undefined} data-drill={testid ?? label}
    aria-label={name ?? nameOf(label, value, hint)} title={title ?? hint}>{body(label, value, hint)}</a>;
}

/** A metric that filters or reveals records on the same page. */
export function DrillButton({ onClick, pressed, label, value, hint, tone = "neutral", name, title, empty, testid, controls }: TileProps & {
  onClick: () => void; pressed?: boolean; controls?: string;
}) {
  return <button type="button" className="drill-tile" data-tone={tone} data-empty={empty ? "" : undefined} data-drill={testid ?? label}
    aria-pressed={pressed} aria-controls={controls} aria-label={name ?? nameOf(label, value, hint)} title={title ?? hint} onClick={onClick}>
    {body(label, value, hint)}
  </button>;
}

/** A toggle chip that limits a list to one state. */
export function FilterChip({ label, pressed, onToggle, tone = "neutral", disabled, controls, name }: {
  label: string; pressed: boolean; onToggle: () => void; tone?: DrillTone; disabled?: boolean; controls?: string; name?: string;
}) {
  return <button type="button" className="drill-chip" data-tone={tone} aria-pressed={pressed} aria-controls={controls}
    aria-label={name} disabled={disabled} onClick={onToggle}>{label}</button>;
}

/** Plain text status for a filtered list, with a way back to every record. */
export function FilterNotice({ shown, total, label, onClear }: { shown: number; total: number; label: string; onClear: () => void }) {
  return <p role="status" className="!m-0 flex flex-wrap items-center gap-2 text-sm">
    <span>Showing {shown} of {total}: {label}.</span>
    <button type="button" className="drill-quiet" onClick={onClear}>Show all</button>
  </p>;
}

/** Smooth scroll that respects reduced motion. */
export function reveal(selector: string) {
  if (typeof document === "undefined") return;
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  requestAnimationFrame(() => document.querySelector(selector)?.scrollIntoView?.({ block: "start", behavior: reduce ? "auto" : "smooth" }));
}
