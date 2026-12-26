import { useState } from "react";
import { formatDay } from "@/lib/format";
import Stack from "@/components/primitives/Stack";
import Surface from "@/components/primitives/Surface";
import { Text } from "@/components/primitives/Typography";
import type { RiskRegisterItem as RegisterRow } from "@/hooks/use-risk-register";
import {
  riskScore,
  riskLevel,
  scaleValue,
  RISK_LEVELS,
  RISK_LEVEL_RANGES,
  type RiskLevel,
} from "@/lib/risk-register/scoring";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { AlertTriangle, Shield, User, Calendar, TrendingUp } from "lucide-react";

type RiskRegisterItem = Pick<
  RegisterRow,
  "id" | "title" | "status" | "inherent_likelihood" | "inherent_impact"
> &
  Partial<RegisterRow>;

// Rows run from the highest likelihood down so the top right corner is the worst cell.
const LIKELIHOODS = ["Very High", "High", "Medium", "Low", "Very Low"];
const IMPACTS = ["Very Low", "Low", "Medium", "High", "Very High"];

// One tint per level so the legend and the cells always agree. Every colour reads a risk token.
const LEVEL_FILL: Record<RiskLevel, string> = {
  Low: "bg-[rgb(var(--risk-low)/0.18)]",
  Medium: "bg-[rgb(var(--risk-medium)/0.22)]",
  High: "bg-[rgb(var(--risk-high)/0.22)]",
  Critical: "bg-[rgb(var(--risk-critical)/0.34)]",
};

const STATUS_STYLES: Record<string, string> = {
  open: "bg-[rgb(var(--risk-high)/0.15)] text-[rgb(var(--risk-high))] border-[rgb(var(--risk-high)/0.3)]",
  in_progress:
    "bg-[rgb(var(--risk-medium)/0.15)] text-[rgb(var(--risk-medium))] border-[rgb(var(--risk-medium)/0.3)]",
  mitigated:
    "bg-[rgb(var(--risk-low)/0.15)] text-[rgb(var(--risk-low))] border-[rgb(var(--risk-low)/0.3)]",
  closed: "bg-muted/30 text-muted-foreground border-border/60",
};

const STATUS_LABELS: Record<string, string> = {
  open: "Open",
  in_progress: "In treatment",
  mitigated: "Mitigated",
  closed: "Closed",
};

const LEVEL_COLORS: Record<RiskLevel, string> = {
  Critical: "text-[rgb(var(--risk-critical))]",
  High: "text-[rgb(var(--risk-high))]",
  Medium: "text-[rgb(var(--risk-medium))]",
  Low: "text-[rgb(var(--risk-low))]",
};

// Axis, caption and legend text stays at 12px or larger so the matrix reads at arm's length.
const AXIS = "text-xs text-muted-foreground font-medium";

function placement(risk: RiskRegisterItem, mode: "inherent" | "residual") {
  return mode === "inherent"
    ? { likelihood: risk.inherent_likelihood, impact: risk.inherent_impact }
    : {
        likelihood: risk.residual_likelihood ?? "Medium",
        impact: risk.residual_impact ?? "Medium",
      };
}

/** Risks per level for the matrix shown, highest level first. */
export function heatmapLevelCounts(
  risks: RiskRegisterItem[],
  mode: "inherent" | "residual",
): Record<RiskLevel, number> {
  const counts: Record<RiskLevel, number> = { Critical: 0, High: 0, Medium: 0, Low: 0 };
  for (const risk of risks) {
    const { likelihood, impact } = placement(risk, mode);
    counts[riskLevel(riskScore(likelihood, impact))] += 1;
  }
  return counts;
}

function RiskPopoverItem({ risk, mode, href, onOpen }: {
  risk: RiskRegisterItem; mode: "inherent" | "residual"; href?: string; onOpen?: (id: string) => void;
}) {
  const { likelihood, impact } = placement(risk, mode);
  const score = riskScore(likelihood, impact);
  const level = riskLevel(score);
  const inherent = riskScore(risk.inherent_likelihood, risk.inherent_impact);
  const showInherent = mode === "residual" && inherent !== score;
  const isOverdue =
    !!risk.due_date &&
    new Date(risk.due_date) < new Date() &&
    risk.status !== "closed" &&
    risk.status !== "mitigated";

  return (
    <Surface padding="none" className="p-2.5 space-y-1.5">
      <div className="flex items-start justify-between gap-2">
        {href ? (
          <a
            href={href}
            data-heatmap-risk={risk.id}
            onClick={(event) => {
              if (!onOpen || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              onOpen(risk.id);
            }}
            className="text-xs font-semibold text-primary leading-tight line-clamp-2 flex-1 underline-offset-2 hover:underline"
          >
            {risk.title}
          </a>
        ) : (
          <p className="text-xs font-semibold text-foreground leading-tight line-clamp-2 flex-1">
            {risk.title}
          </p>
        )}
        <Badge
          variant="outline"
          className={cn("text-[11px] px-1.5 py-0 h-5 shrink-0 border", STATUS_STYLES[risk.status] ?? "")}
        >
          {STATUS_LABELS[risk.status] ?? risk.status.replace(/_/g, " ")}
        </Badge>
      </div>
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className={cn("font-bold tabular-nums", LEVEL_COLORS[level])}>
          <TrendingUp aria-hidden className="inline h-3 w-3 mr-0.5 -mt-px" />
          {level} ({score})
        </span>
        {showInherent && <span className="tabular-nums">Inherent {inherent}</span>}
        {risk.category && (
          <span className="truncate">
            <Shield aria-hidden className="inline h-3 w-3 mr-0.5 -mt-px" />
            {risk.category}
          </span>
        )}
      </div>
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        {risk.owner_name && (
          <span className="truncate">
            <User aria-hidden className="inline h-3 w-3 mr-0.5 -mt-px" />
            {risk.owner_name}
          </span>
        )}
        {risk.due_date && (
          <span className={cn("truncate", isOverdue && "text-destructive font-medium")}>
            <Calendar aria-hidden className="inline h-3 w-3 mr-0.5 -mt-px" />
            Review {formatDay(risk.due_date)}
            {isOverdue && " (overdue)"}
          </span>
        )}
      </div>
      {risk.treatment && (
        <p className="text-xs text-muted-foreground italic">Treatment: {risk.treatment}</p>
      )}
    </Surface>
  );
}

/** Level swatches with their score ranges. Plain elements, not a table. */
export function RiskLevelLegend({ focus, onToggle, counts }: {
  focus?: RiskLevel | null; onToggle?: (level: RiskLevel) => void; counts?: Record<RiskLevel, number>;
} = {}) {
  if (onToggle) {
    return (
      <ul aria-label="Risk levels" className="flex flex-wrap gap-2 mt-2 text-xs text-muted-foreground list-none p-0">
        {[...RISK_LEVELS].reverse().map((level) => {
          const [low, high] = RISK_LEVEL_RANGES[level];
          const active = focus === level;
          return (
            <li key={level}>
              <button
                type="button"
                aria-pressed={active}
                data-legend-level={level}
                onClick={() => onToggle(level)}
                className={cn(
                  "!inline-flex !w-auto items-center gap-1.5 !rounded-full !border !px-2.5 !py-1 !text-xs !font-medium tabular-nums transition-colors",
                  active ? "!border-primary !bg-primary/10 !text-foreground" : "!border-border/60 !bg-card !text-muted-foreground hover:!text-foreground",
                  focus && !active && "opacity-60",
                )}
              >
                <span aria-hidden className={cn("inline-block h-3 w-3 rounded-sm border border-border/60", LEVEL_FILL[level])} />
                {level} {low} to {high}
                {counts && <span className="font-semibold text-foreground">({counts[level]})</span>}
              </button>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <ul
      aria-label="Risk levels"
      className="flex flex-wrap gap-3 mt-2 text-xs text-muted-foreground list-none p-0"
    >
      {[...RISK_LEVELS].reverse().map((level) => {
        const [low, high] = RISK_LEVEL_RANGES[level];
        return (
          <li key={level} className="flex items-center gap-1.5 tabular-nums">
            <span aria-hidden className={cn("inline-block h-3 w-3 rounded-sm border border-border/60", LEVEL_FILL[level])} />
            {level} {low} to {high}
          </li>
        );
      })}
    </ul>
  );
}

interface Props {
  risks: RiskRegisterItem[];
  mode: "inherent" | "residual";
  /** Link for one risk in a cell popover. Turns titles into links. */
  riskHref?: (id: string) => string;
  /** Opens a risk in place, for example the register drawer. */
  onOpenRisk?: (id: string) => void;
  /** Limits the register table to a cell. Adds "Show all N in table" to each popover. */
  onShowCell?: (ids: string[], label: string) => void;
  /** Legend levels become toggles that dim every other level. */
  legendToggles?: boolean;
  /** Called when the legend focus changes, with the IDs at that level, or none when cleared. */
  onFocusLevel?: (level: RiskLevel | null, ids: string[]) => void;
}

export default function RiskHeatmap({ risks, mode, riskHref, onOpenRisk, onShowCell, legendToggles, onFocusLevel }: Props) {
  const [focus, setFocus] = useState<RiskLevel | null>(null);
  // One open cell at a time, closed again once a choice moves the reader to the table or a drawer.
  const [openCell, setOpenCell] = useState<string | null>(null);
  const grid: Record<string, RiskRegisterItem[]> = {};
  risks.forEach((r) => {
    const { likelihood, impact } = placement(r, mode);
    const key = `${likelihood}|${impact}`;
    (grid[key] ??= []).push(r);
  });
  const label = mode === "inherent" ? "Inherent risk" : "Residual risk";
  const totals = heatmapLevelCounts(risks, mode);
  const toggleLevel = (level: RiskLevel) => {
    const next = focus === level ? null : level;
    setFocus(next);
    onFocusLevel?.(next, next ? risks.filter((r) => {
      const { likelihood, impact } = placement(r, mode);
      return riskLevel(riskScore(likelihood, impact)) === next;
    }).map((r) => r.id) : []);
  };

  return (
    <div className="relative overflow-x-auto" data-heatmap={mode}>
      <table className="w-full min-w-[26rem] border-collapse text-center">
        <caption className="text-xs text-muted-foreground text-left pb-2">
          {label}: likelihood by impact. Each number is the count of risks in that cell.
        </caption>
        <thead>
          <tr>
            <th scope="col" className={cn(AXIS, "w-24 pb-1.5 text-right pr-2 whitespace-nowrap")}>
              Likelihood
            </th>
            {IMPACTS.map((i) => (
              <th key={i} scope="col" className={cn(AXIS, "pb-1.5 px-1 leading-tight")}>
                {i} impact
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {LIKELIHOODS.map((l) => (
            <tr key={l}>
              <th scope="row" className={cn(AXIS, "pr-2 text-right whitespace-nowrap")}>
                {l}
              </th>
              {IMPACTS.map((i) => {
                const items = grid[`${l}|${i}`] ?? [];
                const score = scaleValue(l) * scaleValue(i);
                const level = riskLevel(score);
                return (
                  <td
                    key={i}
                    data-score={score}
                    data-level={level}
                    data-dimmed={focus && focus !== level ? "" : undefined}
                    className={cn("p-1 border border-border/60 h-11 w-14 rounded-sm transition-opacity", LEVEL_FILL[level],
                      focus && focus !== level && "opacity-25")}
                  >
                    {items.length > 0 ? (
                      <Popover open={openCell === l + "|" + i} onOpenChange={(next) => setOpenCell(next ? l + "|" + i : null)}>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            aria-label={`${items.length} ${items.length === 1 ? "risk" : "risks"}, ${l} likelihood, ${i} impact, score ${score}`}
                            className="flex items-center justify-center w-full h-full cursor-pointer tabular-nums hover:scale-110 transition-transform focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            <Text as="span" variant="small" weight="bold">
                              {items.length}
                            </Text>
                          </button>
                        </PopoverTrigger>
                        <PopoverContent className="w-[320px] p-0 overflow-hidden" align="center" sideOffset={8}>
                          <div className="bg-muted/30 px-3 py-2 border-b border-border/60 flex items-center justify-between">
                            <div className="flex items-center gap-1.5">
                              <AlertTriangle aria-hidden className="h-3.5 w-3.5 text-primary" />
                              <span className="text-xs font-semibold text-foreground">
                                {l} likelihood, {i} impact ({level} {score})
                              </span>
                            </div>
                            <Badge size="sm" variant="secondary" className="h-5 px-1.5">
                              {items.length} risk{items.length !== 1 ? "s" : ""}
                            </Badge>
                          </div>
                          <Stack gap={1} className="p-2.5 max-h-[280px] overflow-y-auto">
                            {items.slice(0, 10).map((r) => (
                              <RiskPopoverItem key={r.id} risk={r} mode={mode} href={riskHref?.(r.id)}
                                onOpen={onOpenRisk && ((id) => { setOpenCell(null); onOpenRisk(id); })} />
                            ))}
                            {items.length > 10 && !onShowCell && (
                              <p className="text-xs text-muted-foreground text-center py-1">
                                {items.length - 10} more risks in this cell
                              </p>
                            )}
                          </Stack>
                          {onShowCell && (
                            <div className="border-t border-border/60 bg-muted/20 px-3 py-2 flex items-center justify-between gap-2">
                              <span className="text-xs text-muted-foreground">
                                {items.length > 10 ? "Showing 10 of " + items.length + "." : "Select a title to open it."}
                              </span>
                              <button
                                type="button"
                                data-heatmap-show-all=""
                                onClick={() => { setOpenCell(null); onShowCell(items.map((r) => r.id), l + " likelihood, " + i + " impact"); }}
                                className="!w-auto !rounded-md !border !border-primary !bg-primary !px-2.5 !py-1 !text-xs !font-semibold !text-primary-foreground"
                              >
                                {(items.length > 10 ? "View all " : "Show all ") + items.length + " in table"}
                              </button>
                            </div>
                          )}
                        </PopoverContent>
                      </Popover>
                    ) : (
                      <span className="sr-only">No risks</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {legendToggles ? <RiskLevelLegend focus={focus} onToggle={toggleLevel} counts={totals} /> : <RiskLevelLegend />}
      <p data-heatmap-totals={mode} className="mt-1 text-xs text-muted-foreground tabular-nums">
        {label} by level: {RISK_LEVELS.map((level) => `${totals[level]} ${level.toLowerCase()}`).join(", ")}.
        {" "}Illustrative calibration, not a validated score.
      </p>
    </div>
  );
}
