import { useRef, useState, type KeyboardEvent } from "react";
import Surface from "@/components/primitives/Surface";

/**
 * Semantic stacked bar chart.
 *
 * One horizontal bar split into one segment per status, a legend with
 * right aligned tabular counts and the percent of total, and an sr-only
 * table that repeats the counts in the same order.
 *
 * Browser test contract (scripts/selfhost-e2e.mjs, verifyChart):
 * - `svg[data-chart]` holds exactly one `text` per row whose last word is
 *   the count, in row order.
 * - each row draws one `g` whose last `rect` is the segment, 250 units wide
 *   at 100 percent.
 * - the sibling `table` lists only the counts in its `td` cells.
 *
 * Optional `hrefFor` wraps a row's `g` in an svg `a` (the segment stays the last
 * `rect` of its `g`) and turns its legend row into a link. Linked segments are
 * keyboard stops: Tab focuses them, and Enter or Space opens the link. Optional `tooltip`
 * shows an HTML tooltip on hover and focus, outside the svg.
 */

export type ChartTone = "success" | "warning" | "danger" | "info" | "neutral";

/** Status words mapped to a semantic tone. Keys are matched case-insensitively. */
const TONE_BY_STATUS: Record<string, ChartTone> = {
  fresh: "success",
  covered: "success",
  met: "success",
  pass: "success",
  passed: "success",
  ready: "success",
  approved: "success",
  current: "success",
  published: "success",
  low: "success",
  "due soon": "warning",
  partial: "warning",
  warning: "warning",
  pending: "warning",
  "in progress": "warning",
  untested: "warning",
  medium: "warning",
  stale: "danger",
  gap: "danger",
  gaps: "danger",
  fail: "danger",
  failed: "danger",
  failing: "danger",
  critical: "danger",
  high: "danger",
  expired: "danger",
  missing: "danger",
  overdue: "danger",
  info: "info",
  other: "info",
};

/** CSS custom property per tone, with the base token triplet as a fallback. */
export const TONE_COLOR: Record<ChartTone, string> = {
  success: "var(--color-success, rgb(var(--success)))",
  warning: "var(--color-warning, rgb(var(--warning)))",
  danger: "var(--color-danger, rgb(var(--destructive)))",
  info: "var(--color-info, rgb(var(--info)))",
  neutral: "var(--color-muted, rgb(var(--muted-foreground)))",
};

/** Text colour that reads on top of a filled segment of each tone. */
const TONE_ON: Record<ChartTone, string> = {
  success: "var(--color-on-success, rgb(var(--success-foreground)))",
  warning: "var(--color-on-warning, rgb(var(--warning-foreground)))",
  danger: "var(--color-on-danger, rgb(var(--destructive-foreground)))",
  info: "var(--color-on-info, rgb(var(--info-foreground)))",
  neutral: "var(--color-on-muted, rgb(var(--background)))",
};

export function statusTone(name: string): ChartTone {
  return TONE_BY_STATUS[name.trim().toLowerCase()] ?? "info";
}

/** Segment width in chart units. The full bar is 250 units. */
export const BAR_UNITS = 250;
/** Segments narrower than this share of the bar keep their label in the legend only. */
const LABEL_MIN_SHARE = 0.06;

export interface ChartSegment {
  name: string;
  count: number;
  start: number;
  width: number;
  percent: number;
  tone: ChartTone;
  fill: string;
}

function safeCount(n: number) {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Bar segments in row order. Zero totals give zero width segments, never NaN. */
export function chartSegments(counts: Record<string, number>, fills?: Record<string, string>): ChartSegment[] {
  const entries = Object.entries(counts).map(([name, n]) => [name, safeCount(n)] as const);
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  let start = 0;
  return entries.map(([name, count]) => {
    const width = total ? (BAR_UNITS * count) / total : 0;
    const tone = statusTone(name);
    const segment = {
      name,
      count,
      start,
      width,
      percent: total ? Math.round((100 * count) / total) : 0,
      tone,
      fill: fills?.[name] ?? TONE_COLOR[tone],
    };
    start += width;
    return segment;
  });
}

export interface ChartProps {
  title: string;
  counts: Record<string, number>;
  /** Optional fill per row label, for example a risk level token. Overrides the status tone. */
  fills?: Record<string, string>;
  /** Short line under the title, for example what was left out. */
  note?: string;
  /** Heading level. Defaults to h2 to match other panels. */
  heading?: "h2" | "h3" | "h4";
  /** Render without the surrounding panel, for use inside another card. */
  bare?: boolean;
  /**
   * Link for one row, for example the list filtered to that status. When set, the
   * bar segment and its legend row become links. Return undefined to keep a row static.
   */
  hrefFor?: (name: string, segment: ChartSegment) => string | undefined;
  /**
   * Hover and focus tooltip. `true` shows "Name: count (percent)". A function returns
   * the text for one row. Tooltips are HTML beside the svg, so the svg keeps one
   * `text` per row.
   */
  tooltip?: boolean | ((segment: ChartSegment, total: number) => string);
}

const defaultTip = (s: ChartSegment) => `${s.name}: ${s.count} (${s.percent}%)`;

interface ActiveTip {
  name: string;
  text: string;
  left: number;
  top: number;
}

export function ChartBody({ title, counts, fills, note, heading: Heading = "h2", hrefFor, tooltip }: Omit<ChartProps, "bare">) {
  const segments = chartSegments(counts, fills);
  const total = segments.reduce((sum, s) => sum + s.count, 0);
  const panel = useRef<HTMLDivElement>(null);
  const bar = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState<ActiveTip | null>(null);
  const tipText = (s: ChartSegment) =>
    typeof tooltip === "function" ? tooltip(s, total) : defaultTip(s);
  // Empty rows have no segment to click, so they keep no link.
  const hrefs = segments.map((s) => (hrefFor && s.count > 0 ? hrefFor(s.name, s) : undefined));
  const linked = hrefs.some(Boolean);
  const interactive = linked || !!tooltip;
  // Positions the tooltip over the middle of the segment, inside the panel.
  const show = (s: ChartSegment) => {
    if (!interactive) return;
    const box = panel.current?.getBoundingClientRect();
    const svg = bar.current?.getBoundingClientRect();
    if (!box || !svg) return;
    setActive({
      name: s.name,
      text: tipText(s),
      left: svg.left - box.left + (svg.width * (s.start + s.width / 2)) / BAR_UNITS,
      top: svg.top - box.top,
    });
  };
  const hide = () => setActive(null);
  // Enter and Space open a focused segment, matching a button press.
  const activate = (href: string) => (event: KeyboardEvent<Element>) => {
    if (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar") return;
    event.preventDefault();
    window.location.assign(href);
  };
  const handlers = (s: ChartSegment) =>
    interactive
      ? { onMouseEnter: () => show(s), onMouseLeave: hide, onFocus: () => show(s), onBlur: hide }
      : {};
  return (
    <div ref={panel} className={"grid gap-3" + (interactive ? " relative" : "")} data-chart-panel={title}
      data-chart-interactive={interactive ? "" : undefined}>
      <div className="flex items-baseline justify-between gap-3">
        <Heading>{title}</Heading>
        <span className="text-sm text-muted-foreground tabular-nums whitespace-nowrap">{total} total</span>
      </div>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      <svg ref={bar} data-chart={title} role={linked ? "group" : "img"} aria-label={title} width="100%" height="28" className="block overflow-visible">
        <svg x="0" y="2" width="100%" height="24" viewBox={`0 0 ${BAR_UNITS} 24`} preserveAspectRatio="none">
          <path d={`M0 0H${BAR_UNITS}V24H0Z`} fill="rgb(var(--muted))" />
          {segments.map((s, i) => {
            const dim = active && active.name !== s.name ? 0.45 : undefined;
            const row = (
              <g key={s.name} data-tone={s.tone} opacity={dim} {...(hrefs[i] ? {} : handlers(s))}>
                {!interactive && <title>{defaultTip(s)}</title>}
                {/* Every rect is a data segment in its semantic tone. The underlay keeps the
                    contract of two rects per row; neutral or white separators are not drawn. */}
                <rect data-segment-underlay="" x={s.start} y="0" width={s.width} height="24" fill={s.fill} />
                <rect data-segment={s.name} x={s.start} y="0" width={s.width} height="24" fill={s.fill} />
              </g>
            );
            // Linked charts are a group of focusable segments. Static charts stay role="img".
            return hrefs[i] ? (
              <a key={s.name} href={hrefs[i]} className="chart-segment-link" tabIndex={0} role="button"
                aria-label={`${tipText(s)}. Open ${s.name}`} data-segment-link={s.name}
                onKeyDown={activate(hrefs[i]!)} {...handlers(s)}>
                {row}
              </a>
            ) : row;
          })}
        </svg>
        {segments.map((s) => (
          <text
            key={s.name}
            x={`${((s.start + s.width / 2) / BAR_UNITS) * 100}%`}
            y="18"
            textAnchor="middle"
            fontSize="12"
            fontWeight="600"
            className="pointer-events-none tabular-nums"
            fill={fills?.[s.name] ? "rgb(var(--card))" : TONE_ON[s.tone]}
            visibility={s.width / BAR_UNITS >= LABEL_MIN_SHARE ? "visible" : "hidden"}
            aria-hidden="true"
          >
            {String(s.count)}
          </text>
        ))}
      </svg>
      {active && (
        <span role="tooltip" className="chart-tooltip" data-chart-tooltip=""
          style={{ left: "clamp(min(50%, 8rem), " + active.left + "px, max(50%, 100% - 8rem))", top: active.top + "px" }}>
          {active.text}
        </span>
      )}
      {/* The legend repeats the sr-only table, so it stays hidden from screen readers
          unless its rows are links, which must stay reachable. */}
      <ul aria-hidden={linked ? undefined : "true"} className="grid gap-1 text-sm list-none p-0 m-0" data-chart-legend="">
        {segments.map((s, i) => {
          const cells = (
            <>
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.fill }} />
              <span className="truncate">{s.name}</span>
              <span className="tabular-nums text-right font-semibold">{s.count}</span>
              <span className="tabular-nums text-right text-muted-foreground">{s.percent}%</span>
            </>
          );
          const grid = "grid grid-cols-[auto_1fr_auto_3.5rem] items-center gap-x-3";
          return (
            <li key={s.name} className={hrefs[i] ? undefined : grid}
              data-active={active?.name === s.name ? "" : undefined}
              {...(hrefs[i] ? {} : handlers(s))}>
              {hrefs[i] ? (
                <a href={hrefs[i]} className={grid + " chart-legend-link"} aria-label={`${tipText(s)}. Open ${s.name}`}
                  {...handlers(s)}>
                  {cells}
                </a>
              ) : cells}
            </li>
          );
        })}
      </ul>
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>
          {segments.map((s) => (
            <tr key={s.name}>
              <th scope="row">
                {s.name}, {s.percent} percent of {total}
              </th>
              <td>{s.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Chart({ bare, ...props }: ChartProps) {
  return bare ? <ChartBody {...props} /> : <Surface><ChartBody {...props} /></Surface>;
}

export default Chart;
