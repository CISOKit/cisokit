import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { Drawer } from "@/components/ui/drawer";
import type { Bucket, RecordRef } from "../../../../selfhost/uplift/executive-overview/metrics.mjs";
import { formatDate } from "./data";

export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

/** What a drilldown shows: the records behind one number, grouped, plus the full list page. */
export interface Drill {
  title: string;
  description?: string;
  groups: { label: string; bucket: Bucket }[];
  list?: { label: string; href: string };
}

export const plural = (n: number, one: string, many = one + "s") => n + " " + (n === 1 ? one : many);

/** Radial gauge. A null value draws an empty track and says why, instead of showing zero. */
export function Gauge({ label, value, caption, tone, empty, onOpen, inverse, size }: {
  label: string; value: number | null; caption: string; tone: Tone; empty: string; onOpen?: () => void;
  /** True when a higher number is worse, for the accessible description. */
  inverse?: boolean;
  /** Compact rings for the summary row. */
  size?: "sm";
}) {
  const r = 34, c = 2 * Math.PI * r;
  const shown = value === null ? 0 : Math.max(0, Math.min(100, value));
  const name = label + ": " + (value === null ? "no data. " + empty : value + " percent. " + caption) + (inverse && value !== null ? ". Lower is better." : "");
  const body = (
    <>
      <svg viewBox="0 0 80 80" className="exo-gauge-ring" role="img" aria-label={name} data-empty={value === null ? "" : undefined}>
        <circle cx="40" cy="40" r={r} className="exo-gauge-track" />
        {value !== null && (
          <circle cx="40" cy="40" r={r} className="exo-gauge-value" data-tone={tone}
            strokeDasharray={(shown / 100) * c + " " + c} transform="rotate(-90 40 40)" />
        )}
        <text x="40" y="44" textAnchor="middle" className="exo-gauge-text" aria-hidden="true">{value === null ? "No data" : value + "%"}</text>
      </svg>
      <span className="exo-gauge-label">{label}</span>
      <span className="exo-gauge-caption">{value === null ? empty : caption}</span>
    </>
  );
  return onOpen ? (
    <button type="button" className="exo-gauge" onClick={onOpen} data-gauge={label} data-size={size} aria-label={name + " Show the records behind this measure."}>{body}</button>
  ) : <div className="exo-gauge" data-gauge={label} data-size={size}>{body}</div>;
}

/** Chart and table switch. The table carries the same numbers as the chart. */
export function ViewToggle({ table, onChange, label }: { table: boolean; onChange: (table: boolean) => void; label: string }) {
  return (
    <button type="button" className="exo-toggle" aria-pressed={table} onClick={() => onChange(!table)}
      aria-label={(table ? "Show chart for " : "Show table for ") + label}>
      {table ? "Chart" : "Table"}
    </button>
  );
}

/** Horizontal stacked bar whose segments open their records. */
export function StackedBar({ label, segments, onOpen }: {
  label: string;
  segments: { name: string; count: number; tone: Tone }[];
  onOpen: (name: string) => void;
}) {
  const total = segments.reduce((n, s) => n + s.count, 0);
  if (!total) return null;
  return (
    <div className="exo-stack" role="group" aria-label={label}>
      {segments.filter((s) => s.count > 0).map((s) => (
        <button key={s.name} type="button" className="exo-stack-seg" data-tone={s.tone} style={{ flexGrow: s.count }}
          onClick={() => onOpen(s.name)} aria-label={s.name + ": " + s.count + " of " + total + ". Show records."} title={s.name + ": " + s.count} />
      ))}
    </div>
  );
}

/** Legend that doubles as the drilldown list for a stacked bar. */
export function Legend({ items, onOpen }: { items: { name: string; count: number; tone: Tone }[]; onOpen: (name: string) => void }) {
  return (
    <ul className="exo-legend">
      {items.map((s) => (
        <li key={s.name}>
          <button type="button" className="exo-link" onClick={() => onOpen(s.name)} data-tone={s.tone}>
            <span className="exo-dot" aria-hidden="true" />{s.name} <strong className="tabular-nums">{s.count}</strong>
          </button>
        </li>
      ))}
    </ul>
  );
}

function RecordTable({ records, hrefFor }: { records: RecordRef[]; hrefFor: (r: RecordRef) => string }) {
  return (
    <div className="exo-table-wrap">
      <table className="exo-table">
        <thead><tr><th scope="col">Record</th><th scope="col">Owner</th><th scope="col">Detail</th><th scope="col">Date</th></tr></thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.kind + ":" + r.id}>
              <th scope="row"><a href={hrefFor(r)}>{r.title}</a></th>
              <td>{r.owner || <span className="exo-muted">Unassigned</span>}</td>
              <td>{r.detail}</td>
              <td className="tabular-nums">{r.date ? formatDate(r.date) : <span className="exo-muted">None</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DrillDrawer({ drill, onClose, hrefFor }: { drill: Drill | null; onClose: () => void; hrefFor: (r: RecordRef) => string }) {
  const total = drill?.groups.reduce((n, g) => n + g.bucket.count, 0) ?? 0;
  return (
    <Drawer open={!!drill} title={drill?.title ?? ""} onClose={onClose} size="lg" className="exo-drill"
      description={drill ? (drill.description ? drill.description + " " : "") + plural(total, "record") + "." : undefined}
      footer={drill?.list ? <a href={drill.list.href} className="exo-drill-list">{drill.list.label}</a> : undefined}>
      {drill && (total === 0 ? <p className="exo-muted">No records contribute to this measure right now.</p> : drill.groups.filter((g) => g.bucket.count > 0).map((g) => (
        <section key={g.label} className="exo-drill-group" aria-label={g.label}>
          <h3>{g.label} <span className="exo-muted tabular-nums">({g.bucket.count})</span></h3>
          <RecordTable records={g.bucket.records} hrefFor={hrefFor} />
          {g.bucket.truncated && <p className="exo-muted">Showing the first {g.bucket.records.length}. Open the full list for the rest.</p>}
        </section>
      )))}
    </Drawer>
  );
}

export function Panel({ id, title, children, actions, className = "" }: { id: string; title: ReactNode; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={"exo-panel " + className} aria-labelledby={id} data-exo-panel={id}>
      <div className="exo-panel-head">
        <h3 id={id}>{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

/**
 * One headline number. It opens the records behind it in the drilldown drawer, or follows
 * a link when there is nothing to list yet (for example "Add a risk"). Never a dead card.
 */
export function KpiTile({ id, label, value, caption, tone = "neutral", onOpen, href, action }: {
  id: string; label: string; value: ReactNode; caption: string; tone?: Tone;
  onOpen?: () => void;
  /** Used when there is no drilldown, usually the page where the first record is added. */
  href?: string;
  /** Short call to action shown on empty tiles. */
  action?: string;
}) {
  const body = (
    <>
      <span className="exo-kpi-label">{label}</span>
      <span className="exo-kpi-value tabular-nums">{value}</span>
      <span className="exo-kpi-caption">{caption}</span>
      {action && <span className="exo-kpi-action">{action}<ArrowRight size={12} aria-hidden="true" /></span>}
    </>
  );
  const common = { className: "exo-kpi", "data-tone": tone, "data-exo-tile": id, "data-empty": action ? "" : undefined };
  if (onOpen) return <button type="button" {...common} onClick={onOpen}>{body}</button>;
  return <a {...common} href={href}>{body}</a>;
}

/** Header link to the page that owns a panel. */
export function OpenPage({ href, label }: { href: string; label: string }) {
  return <a className="exo-open" href={href}>{label}<ArrowRight size={13} aria-hidden="true" /></a>;
}
