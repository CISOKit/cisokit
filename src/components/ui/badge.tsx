import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/90",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/80",
        outline: "text-foreground",

        // ── Semantic status variants ──────────────────────────────
        success: "border-success/30 bg-success/10 text-success",
        warning: "border-warning/30 bg-warning/10 text-warning",
        info: "border-info/30 bg-info/10 text-info",

        // ── Accent:for primary-colored highlights ──────────────
        accent: "border-primary/30 bg-primary/10 text-primary",

        // ── Muted:for metadata, IDs, time estimates ────────────
        muted: "border-border/40 bg-secondary/40 text-muted-foreground",

        // ── Risk-level variants ──────────────────────────────────
        "risk-critical": "border-risk-critical/30 bg-risk-critical/10 text-risk-critical",
        "risk-high": "border-risk-high/30 bg-risk-high/10 text-risk-high",
        "risk-medium": "border-risk-medium/30 bg-risk-medium/10 text-risk-medium",
        "risk-low": "border-risk-low/30 bg-risk-low/10 text-risk-low",
      },
      /**
       * Badge type scale. Three steps only:status chips used to carry
       * one-off `text-[8px]` / `text-[10px]` overrides at 1,000+ call sites,
       * which is what made badges look different on every screen.
       */
      size: {
        xs: "text-3xs",
        sm: "text-2xs",
        md: "text-xs",
        lg: "text-sm",
        xl: "text-base",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "md",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

/**
 * Forward ref so `<Badge>` can be used as the child of Radix `asChild` triggers
 * (Tooltip, Popover, Dialog, etc.) without React emitting
 * "Function components cannot be given refs" warnings.
 */
const Badge = React.forwardRef<HTMLDivElement, BadgeProps>(
  ({ className, variant, size, ...props }, ref) => {
    return <div ref={ref} className={cn(badgeVariants({ variant, size }), className)} {...props} />;
  },
);
Badge.displayName = "Badge";

export { Badge, badgeVariants };
