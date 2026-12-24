/**
 * Stack:vertical (or horizontal) rhythm primitive.
 *
 * Replaces ad-hoc `space-y-4 / space-y-6 / space-y-8` and `flex flex-col gap-*`
 * scattered through pages. One knob (`gap`) drives the whole vertical rhythm
 * scale, so a designer can retune spacing globally by editing the maps below.
 *
 * Accepts semantic tokens (`gap="md"`) or numeric Tailwind aliases (`gap={4}`)
 * so codemodded `space-y-{N}` migrations map 1:1 without a naming pass.
 */
import { forwardRef, HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type StackGapToken = "none" | "xs" | "sm" | "md" | "lg" | "xl" | "2xl";
type StackGapNumeric = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 8 | 10 | 12;
export type StackGap = StackGapToken | StackGapNumeric;
type StackDirection = "col" | "row";
type StackAlign = "start" | "center" | "end" | "stretch";
type StackJustify = "start" | "center" | "end" | "between" | "around";

const GAP_TOKEN: Record<StackGapToken, string> = {
  none: "gap-0",
  xs: "gap-1",
  sm: "gap-2",
  md: "gap-4",
  lg: "gap-6",
  xl: "gap-8",
  "2xl": "gap-12",
};

const GAP_NUMERIC: Record<StackGapNumeric, string> = {
  0: "gap-0",
  1: "gap-1",
  2: "gap-2",
  3: "gap-3",
  4: "gap-4",
  5: "gap-5",
  6: "gap-6",
  8: "gap-8",
  10: "gap-10",
  12: "gap-12",
};

function resolveGap(gap: StackGap): string {
  return typeof gap === "number" ? GAP_NUMERIC[gap] : GAP_TOKEN[gap];
}

const ALIGN: Record<StackAlign, string> = {
  start: "items-start",
  center: "items-center",
  end: "items-end",
  stretch: "items-stretch",
};

const JUSTIFY: Record<StackJustify, string> = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
  between: "justify-between",
  around: "justify-around",
};

export interface StackProps extends HTMLAttributes<HTMLElement> {
  direction?: StackDirection;
  gap?: StackGap;
  align?: StackAlign;
  justify?: StackJustify;
  wrap?: boolean;
  as?: "div" | "section" | "ul" | "ol" | "nav";
}

const Stack = forwardRef<HTMLElement, StackProps>(
  (
    { direction = "col", gap = "md", align, justify, wrap, as: As = "div", className, ...rest },
    ref,
  ) => (
    <As
      ref={ref as never}
      className={cn(
        "flex",
        direction === "col" ? "flex-col" : "flex-row",
        resolveGap(gap),
        align && ALIGN[align],
        justify && JUSTIFY[justify],
        wrap && "flex-wrap",
        className,
      )}
      {...(rest as HTMLAttributes<HTMLElement>)}
    />
  ),
);

Stack.displayName = "Stack";

export default Stack;
