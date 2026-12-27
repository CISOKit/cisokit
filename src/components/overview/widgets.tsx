import {
  Activity, BarChart3, LayoutDashboard, CalendarClock, Gauge, History, ListChecks, ListTodo, Network, Rocket, ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { WIDGET_IDS, type WidgetId } from "@/lib/dashboard-layout";

export { WIDGET_IDS, type WidgetId };

/** What each Overview widget is, for the customizer and the panel headers. */
export interface WidgetMeta {
  id: WidgetId;
  title: string;
  /** One plain line for the customizer. */
  description: string;
  icon: LucideIcon;
  /** Grid width on wide screens. Every widget is full width on narrow screens. */
  span: "full" | "half";
}

export const WIDGETS: Record<WidgetId, WidgetMeta> = {
  executive: {
    id: "executive", title: "Executive dashboard", icon: LayoutDashboard, span: "full",
    description: "Program health, readiness, risk matrix, evidence, next audit, trend and the top three priorities.",
  },
  kpis: {
    id: "kpis", title: "Key measures", icon: Gauge, span: "full",
    description: "Headline counts for controls, evidence, actions and risks.",
  },
  readiness: {
    id: "readiness", title: "Framework readiness", icon: ShieldCheck, span: "full",
    description: "SOC 2, NIST CSF, ISO 27001 and PCI DSS side by side, with the crosswalk preview.",
  },
  "fix-first": {
    id: "fix-first", title: "Fix these first", icon: ListTodo, span: "half",
    description: "The most urgent controls, evidence and actions, each linked to its record.",
  },
  attention: {
    id: "attention", title: "Needs attention", icon: Activity, span: "half",
    description: "Queues waiting for a review, an approval or a response.",
  },
  "since-last": {
    id: "since-last", title: "Since your last visit", icon: History, span: "half",
    description: "What changed in this browser since you last opened the Overview.",
  },
  setup: {
    id: "setup", title: "Workspace setup", icon: Rocket, span: "half",
    description: "Setup steps that remain. Shown to administrators only.",
  },
  freshness: {
    id: "freshness", title: "Evidence freshness", icon: CalendarClock, span: "half",
    description: "Evidence files that are fresh, due soon or stale.",
  },
  coverage: {
    id: "coverage", title: "Requirement coverage", icon: Network, span: "half",
    description: "Requirements that are covered, partial or a gap.",
  },
  checks: {
    id: "checks", title: "Automated checks", icon: BarChart3, span: "half",
    description: "The latest automated check run and what it found.",
  },
  "next-steps": {
    id: "next-steps", title: "Next steps", icon: ListChecks, span: "half",
    description: "Common tasks to move the program forward.",
  },
};

/**
 * Deep link with query parameters and an optional record hash. The hash keeps
 * today's highlight on the record, and the query opens a detail view where
 * the page supports one.
 */
export function deepLink(path: string, params: Record<string, string | undefined> = {}, hash?: string): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  const search = query.toString();
  return path + (search ? "?" + search : "") + (hash ? "#" + encodeURIComponent(hash) : "");
}
