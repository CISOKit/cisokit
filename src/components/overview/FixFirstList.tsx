import type { ReactNode } from "react";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import Surface from "@/components/primitives/Surface";

type Row = Record<string, string>;

export type FixKind = "failed-test" | "expired-acceptance" | "stale-evidence" | "overdue-action" | "no-owner" | "untested";

export interface FixItem {
  /** Stable key, for example "failed-test:control-1". */
  key: string;
  kind: FixKind;
  recordId: string;
  title: string;
  /** Short reason chip, for example "Failed test". */
  reason: string;
  detail: string;
  href: string;
  /** Link text, for example "Open playbook". */
  action: string;
  tone: "danger" | "warning";
}

export interface FixFirstInput {
  controls?: Row[];
  /** Evidence Vault rows with `freshness` from the API. */
  evidence?: Row[];
  actions?: Row[];
  risks?: Row[];
  /** Today as YYYY-MM-DD. */
  today: string;
}

/** Builds a link to one record on a page, for example the Control Playbook for a control. */
export type RecordLink = (key: string, params: Record<string, string>, hash: string) => string;

/** Plain order, most urgent first. Failed tests and expired decisions lead because an auditor sees them first. */
export const FIX_ORDER: FixKind[] = ["failed-test", "expired-acceptance", "stale-evidence", "overdue-action", "no-owner", "untested"];

const closed = (status?: string) => /^(done|closed|complete|completed|resolved)$/i.test(status || "");
const owner = (row: Row) => (row.Owner ? "Owner " + row.Owner : "No owner");

/**
 * Prioritized fix list: one line per record, grouped in FIX_ORDER. Every line
 * links to the record itself, so the next click is the fix.
 */
export function fixFirstItems({ controls = [], evidence = [], actions = [], risks = [], today }: FixFirstInput, link: RecordLink): FixItem[] {
  const control = (id: string) => link("controls", { control: id }, id);
  const items: FixItem[] = [];
  const titleOf = (row: Row, fallback: string) => row.title || fallback;
  for (const c of controls)
    if (c["Test result"] === "Failed" || c["Test result"] === "Error")
      items.push({ key: "failed-test:" + c.id, kind: "failed-test", recordId: c.id, title: titleOf(c, "Control"),
        reason: "Failed test", detail: owner(c) + ". The last test did not pass.", href: control(c.id),
        action: "Open playbook", tone: "danger" });
  for (const r of risks)
    if (r.acceptance === "Expired")
      items.push({ key: "expired-acceptance:" + r.id, kind: "expired-acceptance", recordId: r.id, title: titleOf(r, "Risk"),
        reason: "Acceptance expired", detail: owner(r) + ". Reassess the risk before renewing.",
        href: link("risks", { record: r.id }, r.id), action: "Reassess", tone: "danger" });
  for (const e of evidence)
    if (e.freshness === "Stale" || e.freshness === "Missing")
      items.push({ key: "stale-evidence:" + e.id, kind: "stale-evidence", recordId: e.id, title: titleOf(e, "Evidence"),
        reason: e.freshness === "Missing" ? "No file" : "Stale evidence",
        detail: owner(e) + (e.freshness === "Missing" ? ". Upload the first file." : ". Past the control cadence."),
        href: link("evidence-vault", { record: e.id }, e.id), action: "Upload a version", tone: "danger" });
  const overdue = actions
    .filter((a) => !closed(a.Status) && !!a["Due date"] && a["Due date"] < today)
    .sort((a, b) => a["Due date"].localeCompare(b["Due date"]));
  for (const a of overdue)
    items.push({ key: "overdue-action:" + a.id, kind: "overdue-action", recordId: a.id, title: titleOf(a, "Action"),
      reason: "Overdue action", detail: owner(a) + ". Due " + a["Due date"] + ".",
      href: link("actions", { record: a.id }, a.id), action: "Open action", tone: "warning" });
  for (const c of controls)
    if (!c.Owner)
      items.push({ key: "no-owner:" + c.id, kind: "no-owner", recordId: c.id, title: titleOf(c, "Control"),
        reason: "No owner", detail: "Assign an owner so someone is accountable for the test.", href: control(c.id),
        action: "Assign owner", tone: "warning" });
  for (const c of controls)
    if (c["Test result"] !== "Passed" && c["Test result"] !== "Failed" && c["Test result"] !== "Error")
      items.push({ key: "untested:" + c.id, kind: "untested", recordId: c.id, title: titleOf(c, "Control"),
        reason: "Not tested", detail: owner(c) + ". Run the test procedure and record the result.", href: control(c.id),
        action: "Open playbook", tone: "warning" });
  return items.sort((a, b) => FIX_ORDER.indexOf(a.kind) - FIX_ORDER.indexOf(b.kind));
}

export interface FixFirstListProps {
  items: FixItem[];
  /** Lines shown before the rest are summarized. Defaults to 5. */
  limit?: number;
  /** Link for the full list of remaining work. */
  moreHref?: string;
  actions?: ReactNode;
}

export function FixFirstList({ items, limit = 5, moreHref, actions }: FixFirstListProps) {
  const shown = items.slice(0, limit);
  const rest = items.length - shown.length;
  return (
    <Surface as="section" aria-labelledby="fix-first-title" className="grid content-start gap-3" data-fix-first={items.length}>
      <div className="widget-head">
        <div className="grid gap-0.5">
          <h2 id="fix-first-title" className="!m-0">Fix these first</h2>
          <p className="!m-0 text-sm text-muted-foreground">
            {items.length ? "Most urgent first. Each line opens the record to fix." : "The most urgent work appears here."}
          </p>
        </div>
        {actions}
      </div>
      {items.length === 0 ? (
        <p className="fix-empty !m-0" data-fix-empty="">
          <CheckCircle2 size={18} aria-hidden="true" />
          Nothing urgent. Controls, evidence and actions are current.
        </p>
      ) : (
        <ol className="fix-list">
          {shown.map((item, i) => (
            <li key={item.key} data-fix={item.kind}>
              <a href={item.href} className="fix-row" data-tone={item.tone}
                aria-label={(i + 1) + ". " + item.title + ", " + item.reason + ". " + item.action + "."}>
                <span className="fix-rank" aria-hidden="true">{i + 1}</span>
                <span className="grid min-w-0 gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="fix-title">{item.title}</span>
                    <span className="fix-reason">{item.reason}</span>
                  </span>
                  <span className="text-sm text-muted-foreground">{item.detail}</span>
                </span>
                <span className="fix-action">
                  {item.action}
                  <ArrowRight size={14} aria-hidden="true" />
                </span>
              </a>
            </li>
          ))}
        </ol>
      )}
      {rest > 0 && moreHref && (
        <a href={moreHref} className="widget-more">
          {rest} more {rest === 1 ? "item" : "items"} to review
          <ArrowRight size={14} aria-hidden="true" />
        </a>
      )}
    </Surface>
  );
}

export default FixFirstList;
