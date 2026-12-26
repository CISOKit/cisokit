import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import Surface from "@/components/primitives/Surface";

type Row = Record<string, string>;

export type AttentionSeverity = "critical" | "high" | "medium" | "low";

export type AttentionKind =
  | "stale-evidence"
  | "due-evidence"
  | "failing-checks"
  | "failed-tests"
  | "expired-acceptances"
  | "expiring-acceptances"
  | "pending-acceptances"
  | "auditor-requests"
  | "trust-requests";

/** One actionable line in the Needs attention queue. */
export interface AttentionItem {
  id: AttentionKind | string;
  severity: AttentionSeverity;
  title: string;
  detail: string;
  count: number;
  href: string;
  /** Link text, for example "Review evidence". */
  action: string;
}

/** Live workspace data the queue is derived from. Every field is optional. */
export interface NeedsAttentionInput {
  /** Evidence freshness totals from `/api/coverage` (`summary.freshness`). */
  freshness?: Partial<Record<"Fresh" | "Due soon" | "Stale", number>>;
  /** Automated check results, for example `/api/checks`. A result containing "fail" counts as failing. */
  checks?: { result: string; label?: string }[];
  /** Control records. "Test result" of Failed counts as a failed test. */
  controls?: Row[];
  /** Risk records with `acceptance` and `Review date`. */
  risks?: Row[];
  /** Auditor evidence requests. Status Open counts as open. */
  auditorRequests?: Row[];
  /** Trust Center access requests. Pending, New or empty Status counts as open. */
  trustRequests?: Row[];
  /** Days ahead that count as expiring for an approved risk acceptance. Defaults to 30. */
  expiringWithinDays?: number;
  now?: number;
  /**
   * Route overrides, for example sample workspace paths. A key per item kind, such as
   * "stale-evidence", wins over its area key, so each line can open a filtered list.
   */
  hrefs?: Partial<Record<"evidence" | "checks" | "controls" | "risks" | "auditor" | "trust" | AttentionKind, string>>;
}

const DAY = 86_400_000;
const RANK: Record<AttentionSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

const plural = (n: number, one: string, many = one + "s") => n + " " + (n === 1 ? one : many);

/** Needs attention items, most severe first. Items with a zero count are left out. */
export function attentionItems({
  freshness,
  checks = [],
  controls = [],
  risks = [],
  auditorRequests = [],
  trustRequests = [],
  expiringWithinDays = 30,
  now = Date.now(),
  hrefs = {},
}: NeedsAttentionInput): AttentionItem[] {
  const href = {
    evidence: "/evidence-vault",
    checks: "/system",
    controls: "/controls",
    risks: "/risks",
    auditor: "/auditor",
    trust: "/trust-requests",
    ...hrefs,
  };
  const items: AttentionItem[] = [];

  const failing = checks.filter((c) => /fail/i.test(c.result));
  if (failing.length)
    items.push({
      id: "failing-checks",
      severity: "critical",
      title: "Failing checks",
      count: failing.length,
      detail:
        plural(failing.length, "automated check") +
        " failing" +
        (failing[0]?.label ? ", including " + failing[0].label : ""),
      href: href.checks,
      action: "Review checks",
    });

  const stale = freshness?.Stale ?? 0;
  if (stale)
    items.push({
      id: "stale-evidence",
      severity: "high",
      title: "Stale or expired evidence",
      count: stale,
      detail: plural(stale, "file") + " past the control cadence. Upload a current version.",
      href: href.evidence,
      action: "Refresh evidence",
    });

  const failedTests = controls.filter((c) => ["Failed","Error"].includes(c["Test result"]));
  if (failedTests.length)
    items.push({
      id: "failed-tests",
      severity: "high",
      title: "Failed control tests",
      count: failedTests.length,
      detail: plural(failedTests.length, "control") + (failedTests.some(c => c["Test result"] === "Error")
        ? " with a failed test or a check error." : " failed the last test."),
      href: href.controls,
      action: "Open controls",
    });

  const expired = risks.filter((r) => r.acceptance === "Expired");
  if (expired.length)
    items.push({
      id: "expired-acceptances",
      severity: "high",
      title: "Expired risk acceptances",
      count: expired.length,
      detail: plural(expired.length, "acceptance") + " past the review date. Reassess before renewal.",
      href: href.risks,
      action: "Reassess risks",
    });

  const horizon = now + expiringWithinDays * DAY;
  const expiring = risks.filter((r) => {
    if (r.acceptance !== "Approved") return false;
    const at = Date.parse(r["Review date"]);
    return Number.isFinite(at) && at >= now && at <= horizon;
  });
  if (expiring.length)
    items.push({
      id: "expiring-acceptances",
      severity: "medium",
      title: "Risk acceptances expiring",
      count: expiring.length,
      detail: plural(expiring.length, "acceptance") + " due for review within " + expiringWithinDays + " days.",
      href: href.risks,
      action: "Review risks",
    });

  const pending = risks.filter((r) => r.acceptance === "Pending");
  if (pending.length)
    items.push({
      id: "pending-acceptances",
      severity: "medium",
      title: "Risk acceptances awaiting approval",
      count: pending.length,
      detail: plural(pending.length, "acceptance") + " waiting for an administrator.",
      href: href.risks,
      action: "Approve or return",
    });

  const due = freshness?.["Due soon"] ?? 0;
  if (due)
    items.push({
      id: "due-evidence",
      severity: "medium",
      title: "Evidence due soon",
      count: due,
      detail: plural(due, "file") + " in the last quarter of the cadence.",
      href: href.evidence,
      action: "Plan uploads",
    });

  const auditor = auditorRequests.filter((r) => (r.Status || "Open") === "Open");
  if (auditor.length)
    items.push({
      id: "auditor-requests",
      severity: "medium",
      title: "Open auditor requests",
      count: auditor.length,
      detail: plural(auditor.length, "request") + " waiting for a response.",
      href: href.auditor,
      action: "Respond",
    });

  const trust = trustRequests.filter((r) => !r.Status || ["Pending", "New", "Preapproved"].includes(r.Status));
  if (trust.length)
    items.push({
      id: "trust-requests",
      severity: "low",
      title: "Trust Center access requests",
      count: trust.length,
      detail: plural(trust.length, "request") + " waiting for a decision.",
      href: href.trust,
      action: "Decide",
    });

  return items
    .map((item) => ({ ...item, href: hrefs[item.id as AttentionKind] ?? item.href }))
    .sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.count - a.count);
}

const BADGE: Record<AttentionSeverity, string> = {
  critical: "bg-destructive text-destructive-foreground border-destructive",
  high: "bg-destructive/10 text-destructive border-destructive/30",
  medium: "bg-warning/10 text-warning border-warning/30",
  low: "bg-info/10 text-info border-info/30",
};

const SEVERITY_LABEL: Record<AttentionSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export function SeverityBadge({ severity }: { severity: AttentionSeverity }) {
  return (
    <span
      data-severity={severity}
      className={
        "inline-flex min-w-[4.5rem] justify-center rounded-full border px-2 py-0.5 text-xs font-semibold whitespace-nowrap " +
        BADGE[severity]
      }
    >
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

export interface NeedsAttentionProps extends NeedsAttentionInput {
  /** Precomputed items. When set, the input fields are ignored. */
  items?: AttentionItem[];
  /** Maximum lines before the rest collapse. Defaults to 6. */
  limit?: number;
  title?: string;
  /** Optional controls on the panel header, for example a widget menu. */
  actions?: ReactNode;
}

export function NeedsAttention({ items, limit = 6, title = "Needs attention", actions, ...input }: NeedsAttentionProps) {
  const queue = items ?? attentionItems(input);
  const visible = queue.slice(0, limit);
  const rest = queue.slice(limit);
  // The whole row is one link, so the target is large and the action reads as part of it.
  const line = (item: AttentionItem) => (
    <li key={item.id} data-attention={item.id} className="border-b border-border/60 last:border-b-0">
      <a
        href={item.href}
        className="attention-row grid grid-cols-[auto_1fr_auto] items-center gap-3 rounded-lg px-2 py-3 !text-foreground !no-underline"
      >
        <SeverityBadge severity={item.severity} />
        <span className="grid gap-0.5 min-w-0">
          <span className="font-medium">
            {item.title} <span className="tabular-nums text-muted-foreground">({item.count})</span>
          </span>
          <span className="text-sm text-muted-foreground">{item.detail}</span>
        </span>
        <span className="attention-action inline-flex items-center gap-1 text-sm font-semibold whitespace-nowrap">
          {item.action}
          <ArrowRight size={14} aria-hidden="true" />
        </span>
      </a>
    </li>
  );
  return (
    <Surface as="section" aria-labelledby="needs-attention-title" className="grid gap-2" data-needs-attention={queue.length}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="needs-attention-title">{title}</h2>
        <span className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground tabular-nums">{plural(queue.length, "item")}</span>
          {actions}
        </span>
      </div>
      {queue.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing needs attention right now. Checks, evidence and approvals are current.</p>
      ) : (
        <>
          <ul className="list-none p-0 m-0">{visible.map(line)}</ul>
          {rest.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm">Show {plural(rest.length, "more item")}</summary>
              <ul className="list-none p-0 m-0">{rest.map(line)}</ul>
            </details>
          )}
        </>
      )}
    </Surface>
  );
}

export default NeedsAttention;
