/**
 * Surface:the ONE card/panel primitive.
 *
 * Four enumerable variants, no elevation dial:
 *
 *   panel     :the filled card (bg-card, hairline, one shadow rung)
 *   inset     :recessed panel (bg-muted, no border)
 *   outline   :hairline only (transparent bg, border)
 *   dropzone  :dashed hairline: "nothing here yet" / drag target
 *
 * Padding is a separate axis so the same variant can be tight or roomy.
 * Radius, shadow and glass are locked to the tokens: there is no `radius`,
 * `raised`, `glass`, `gradient` or `glow` prop, because a second elevation
 * scale is how a design system loses its edges. Tone is a flat tint only.
 */
import { forwardRef, HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type SurfaceVariant = "panel" | "inset" | "outline" | "dropzone";
/**
 * Semantic tint. Callers must NOT hand-roll `border-primary/30 bg-primary/5`
 * or `bg-risk-high/5` on a Surface:that forks the palette.
 * Pick a tone instead. The `risk-*` tones read the functional risk scale so a
 * severity panel matches its RiskPill without a per-page arbitrary value.
 */
type SurfaceTone =
  | "default"
  | "primary"
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "warm"
  | "accent"
  | "risk-critical"
  | "risk-high"
  | "risk-medium"
  | "risk-low";
type SurfacePadding = "none" | "sm" | "md" | "lg";

const VARIANT: Record<SurfaceVariant, string> = {
  panel: "bg-card text-card-foreground border border-border/60 shadow-panel",
  inset: "bg-muted/60 text-foreground",
  outline: "bg-transparent text-foreground border border-border/60",
  dropzone: "bg-transparent text-foreground border border-dashed border-border/60",
};

const TONE: Record<SurfaceTone, string> = {
  default: "",
  primary: "border-primary/30 bg-primary/[0.04]",
  success: "border-success/30 bg-success/[0.05]",
  warning: "border-warning/30 bg-warning/[0.05]",
  danger: "border-destructive/30 bg-destructive/[0.05]",
  info: "border-info/30 bg-info/[0.05]",
  warm: "border-warning/40 bg-warning/5",
  accent: "border-accent/30 bg-accent/[0.06]",
  "risk-critical": "border-risk-critical/30 bg-risk-critical/5",
  "risk-high": "border-risk-high/30 bg-risk-high/5",
  "risk-medium": "border-risk-medium/30 bg-risk-medium/6",
  "risk-low": "border-risk-low/30 bg-risk-low/5",
};

const PADDING: Record<SurfacePadding, string> = {
  none: "",
  sm: "p-3 sm:p-4",
  md: "p-4 sm:p-6",
  lg: "p-6 sm:p-8",
};

export interface SurfaceProps extends HTMLAttributes<HTMLDivElement> {
  variant?: SurfaceVariant;
  tone?: SurfaceTone;
  padding?: SurfacePadding;
  as?: "div" | "section" | "article" | "aside";
  /** Clickable panel: the hairline firms to the interactive-boundary token. */
  interactive?: boolean;
  /**
   * Print/PDF-safe: drops the shadow, keeps a real hairline on paper and stops
   * the panel from splitting across pages. Every card inside an exported report
   * should set this instead of hand-rolling `print:` utilities.
   */
  printSafe?: boolean;
  /**
   * Note panel: the body copy inside reads at the small muted rung. This is the
   * supported way to get `text-sm text-muted-foreground` on a panel:passing
   * type utilities through className forks the type scale.
   */
  note?: boolean | "xs" | "plain" | "xs-plain";
}

const Surface = forwardRef<HTMLDivElement, SurfaceProps>(
  (
    {
      variant = "panel",
      tone = "default",
      padding = "md",
      as: As = "div",
      interactive,
      printSafe,
      note,
      className,
      ...rest
    },
    ref,
  ) => {
    return (
      <As
        ref={ref as never}
        className={cn(
          VARIANT[variant],
          TONE[tone],
          PADDING[padding],
          "rounded-xl",
          // Doctrine: a border means "you can act on this". `border-strong` is
          // the interactive-boundary token, so a quiet interactive surface
          // firms its hairline on hover instead of restating `border-border`.
          interactive && "transition-colors hover:border-border-strong cursor-pointer",
          note &&
            {
              true: "text-sm text-muted-foreground",
              xs: "text-xs text-muted-foreground",
              plain: "text-sm",
              "xs-plain": "text-xs",
            }[String(note)],
          printSafe && "print:shadow-none print:border print:break-inside-avoid break-inside-avoid",
          className,
        )}
        {...rest}
      />
    );
  },
);

Surface.displayName = "Surface";

export default Surface;
