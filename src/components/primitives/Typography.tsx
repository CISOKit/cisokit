/**
 * Heading & Text:the ONLY primitives that emit text nodes with
 * size/weight/tracking baked in. Replaces raw `text-{size} font-{weight}`
 * chosen per page.
 *
 * Change the type scale here → every heading in the app follows.
 * Underlying values still come from the fluid type tokens in
 * src/styles/tokens/type.css, so a designer can retune globally.
 */
import { createElement, forwardRef, HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/* ------------------------------ Heading ------------------------------ */

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;
type HeadingVariant =
  | "display"
  | "page"
  | "utility"
  | "section"
  | "sub"
  | "micro"
  | "eyebrow"
  /* Flat (non-responsive) rungs for dense app chrome:see note below. */
  | "screen"
  | "hero"
  | "block"
  | "panel"
  | "card"
  | "tile"
  | "row"
  | "label";

/**
 * `display`…`micro` are the editorial rungs: they carry a responsive `md:` step
 * plus leading/tracking, so they set the type rhythm of a page.
 *
 * `screen`…`label` are FLAT rungs for dense in-app surfaces (dialog sections,
 * table group headers, tiles inside a grid, inline field groups). They emit
 * size + weight only: no responsive step, no leading, no tracking, so a panel
 * heading never resizes out from under a fixed-height row. The flat ladder runs
 * screen(4xl) → hero(3xl) → block(2xl) → panel(xl) → card(lg) → tile(base) →
 * row(sm) → label(xs).
 */
const HEADING_VARIANT: Record<HeadingVariant, string> = {
  display: "font-serif text-5xl md:text-6xl leading-[1.05] tracking-tight",
  page: "font-serif text-3xl md:text-4xl leading-tight tracking-tight",
  /**
   * Utility surfaces:auth cards, checkout confirmations, status pages, share
   * links, gates. Sans, not serif: these screens are chrome around a task, so
   * they should not read as editorial like `page` does.
   */
  utility: "text-2xl md:text-3xl font-semibold tracking-tight leading-tight",
  section: "text-xl md:text-2xl font-semibold leading-snug tracking-tight",
  sub: "text-base md:text-lg font-semibold leading-snug",
  /** Panel / card labels inside dense surfaces:smallest heading rung. */
  micro: "text-sm font-semibold leading-snug tracking-tight",
  eyebrow: "font-mono text-xs uppercase tracking-[0.14em] text-primary",
  screen: "text-4xl font-semibold",
  hero: "text-3xl font-semibold",
  block: "text-2xl font-semibold",
  panel: "text-xl font-semibold",
  card: "text-lg font-semibold",
  tile: "text-base font-semibold",
  row: "text-sm font-semibold",
  label: "text-xs font-semibold",
};

/**
 * Weight is an axis, not a fork: a bold panel heading is still the `panel` rung.
 * Passing `font-bold` through className trips `check-primitive-overrides`.
 */
type HeadingWeight = "semibold" | "bold" | "black";

const HEADING_WEIGHT: Record<HeadingWeight, string> = {
  semibold: "font-semibold",
  bold: "font-bold",
  black: "font-black",
};

export interface HeadingProps extends HTMLAttributes<HTMLHeadingElement> {
  level?: HeadingLevel;
  variant?: HeadingVariant;
  weight?: HeadingWeight;
  balance?: boolean;
  spacing?: "normal";
}

export const Heading = forwardRef<HTMLHeadingElement, HeadingProps>(
  ({ level = 2, variant = "section", weight, balance, spacing, className, style, ...rest }, ref) =>
    createElement(`h${level}`, {
      ref,
      className: cn(
        HEADING_VARIANT[variant],
        weight && HEADING_WEIGHT[weight],
        balance && "text-balance",
        className,
      ),
      ...rest,
      style:
        spacing === "normal" ? { ...style, letterSpacing: "normal", wordSpacing: "normal" } : style,
    }),
);

Heading.displayName = "Heading";

/* -------------------------------- Text ------------------------------- */

type TextVariant =
  "body" | "editorial" | "smallToBase" | "meta" | "lead" | "small" | "caption" | "micro" | "mono";
type TextTone =
  "default" | "onPrimary" | "muted" | "subtle" | "danger" | "warning" | "success" | "primary";

const TEXT_VARIANT: Record<TextVariant, string> = {
  body: "text-base leading-relaxed",
  /** Editorial body rung (15px):homepage and report prose set below base. */
  editorial: "text-[15px] leading-relaxed",
  /** Small on narrow screens, body from md up: hero support lines. */
  smallToBase: "text-sm md:text-base leading-relaxed",
  /** Editorial meta rung (13px):card sublines, source stamps, shelf captions. */
  meta: "text-[13px] leading-snug",
  lead: "text-lg md:text-xl leading-relaxed",
  small: "text-sm leading-snug",
  caption: "text-xs leading-snug",
  /** Dense metadata rung (11px):table meta, provenance stamps, chart axes. */
  micro: "text-[11px] leading-snug",
  mono: "font-mono text-sm",
};

const TEXT_TONE: Record<TextTone, string> = {
  default: "text-foreground",
  /** Text sitting on a filled primary surface (badges, filled chips). */
  onPrimary: "text-primary-foreground",
  muted: "text-muted-foreground",
  subtle: "text-muted-foreground",
  danger: "text-destructive",
  warning: "text-warning",
  success: "text-success",
  primary: "text-primary",
};

/**
 * Weight is a primitive-owned axis. Callers must NOT pass `font-medium` /
 * `font-semibold` through className:that forks the type system and trips
 * `check-primitive-overrides`. Use `weight` instead.
 */
type TextWeight = "normal" | "medium" | "semibold" | "bold";

const TEXT_WEIGHT: Record<TextWeight, string> = {
  normal: "",
  medium: "font-medium",
  semibold: "font-semibold",
  bold: "font-bold",
};

export interface TextProps extends HTMLAttributes<HTMLElement> {
  variant?: TextVariant;
  tone?: TextTone;
  weight?: TextWeight;
  as?: "p" | "span" | "div" | "label";
}

export const Text = forwardRef<HTMLElement, TextProps>(
  (
    { variant = "body", tone = "default", weight = "normal", as: As = "p", className, ...rest },
    ref,
  ) =>
    createElement(As, {
      ref,
      className: cn(TEXT_VARIANT[variant], TEXT_TONE[tone], TEXT_WEIGHT[weight], className),
      ...rest,
    }),
);
Text.displayName = "Text";

/* -------------------------------- Stat ------------------------------- */

/**
 * Stat:the big emphasised value in a metric readout, WITHOUT the card.
 *
 * `MetricTile` is the full KPI card (label + value + delta + footer). Plenty of
 * surfaces need only the number itself: a value inside a table cell, a score
 * beside a ring, a count in a dialog header. Those were reaching for raw
 * `text-3xl font-bold`, which forks the display scale one page at a time.
 *
 * The ladder is flat on purpose (no responsive step): a stat sits in a fixed
 * row or tile and must not reflow at a breakpoint.
 */
type StatSize = "xs" | "sm" | "md" | "lg" | "xl";

const STAT_SIZE: Record<StatSize, string> = {
  xs: "text-lg",
  sm: "text-xl",
  md: "text-2xl",
  lg: "text-3xl",
  xl: "text-4xl",
};

type StatWeight = "semibold" | "bold" | "black";

const STAT_WEIGHT: Record<StatWeight, string> = {
  semibold: "font-semibold",
  bold: "font-bold",
  black: "font-black",
};

export interface StatProps extends HTMLAttributes<HTMLElement> {
  size?: StatSize;
  weight?: StatWeight;
  tone?: TextTone;
  /** Lock digit widths so a counting/refreshing value does not jitter. */
  tabular?: boolean;
  as?: "p" | "span" | "div" | "dd";
}

export const Stat = forwardRef<HTMLElement, StatProps>(
  ({ size = "md", weight = "bold", tone, tabular, as: As = "div", className, ...rest }, ref) =>
    createElement(As, {
      ref,
      className: cn(
        STAT_SIZE[size],
        STAT_WEIGHT[weight],
        tone && TEXT_TONE[tone],
        tabular && "tabular-nums",
        className,
      ),
      ...rest,
    }),
);
Stat.displayName = "Stat";
