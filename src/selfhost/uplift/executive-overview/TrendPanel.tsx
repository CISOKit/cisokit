import { useState } from "react";
import type { Trend, TrendPoint, Velocity } from "../../../../selfhost/uplift/executive-overview/metrics.mjs";
import { Panel, ViewToggle } from "./parts";
import { formatDate } from "./data";

const SERIES: { key: keyof Omit<TrendPoint, "date">; label: string; tone: string }[] = [
  { key: "readiness", label: "Readiness", tone: "info" },
  { key: "operations", label: "Operational health", tone: "success" },
  { key: "evidenceFresh", label: "Evidence fresh", tone: "warning" },
];
const W = 320, H = 120, PAD = 6;
const dayNumber = (d: string) => Date.parse(d + "T00:00:00Z") / 86400000;

/** Lines break where a day has no value, so a missing reading never looks like a real one. */
function paths(points: TrendPoint[], key: SERIES_KEY) {
  const first = dayNumber(points[0].date), span = Math.max(1, dayNumber(points.at(-1)!.date) - first);
  const x = (d: string) => PAD + ((dayNumber(d) - first) / span) * (W - 2 * PAD);
  const y = (v: number) => H - PAD - (v / 100) * (H - 2 * PAD);
  const runs: string[] = [];
  let run = "";
  let prev: number | null = null;
  for (const p of points) {
    const v = p[key];
    const day = dayNumber(p.date);
    // A gap of more than one day between observations also breaks the line.
    if (v === null || (prev !== null && day - prev > 1 && run)) { if (run) runs.push(run); run = ""; }
    if (v !== null) run += (run ? " L" : "M") + x(p.date).toFixed(1) + " " + y(v).toFixed(1);
    prev = day;
  }
  if (run) runs.push(run);
  const dots = points.filter((p) => p[key] !== null).map((p) => ({ cx: x(p.date), cy: y(p[key] as number), date: p.date, v: p[key] as number }));
  return { runs, dots };
}
type SERIES_KEY = (typeof SERIES)[number]["key"];

const signed = (n: number | null, unit: string) => (n === null ? "No comparison" : (n > 0 ? "+" : "") + n + " " + unit);

export function TrendPanel({ trend, velocity, sample }: { trend: Trend; velocity: Velocity; sample: boolean }) {
  const [table, setTable] = useState(false);
  const [velocityTable, setVelocityTable] = useState(false);
  const pts = trend.points;
  const maxWeek = Math.max(1, ...velocity.weeks.map((w) => Math.max(w.tests, w.uploads)));
  return (
    <Panel id="exo-trend" title="Trajectory" actions={trend.state === "ok" ? <ViewToggle table={table} onChange={setTable} label="trend" /> : undefined}>
      {trend.recorded === false && <p className="exo-warn" role="status">Today's reading could not be saved. The trend shows earlier days only.</p>}
      {trend.state === "ok" ? (
        <>
          <ul className="exo-deltas">
            <li>Readiness <strong>{signed(trend.change.readiness, "points")}</strong></li>
            <li>Operational health <strong>{signed(trend.change.operations, "points")}</strong></li>
            <li>High or critical risks <strong>{signed(trend.change.severeRisks, "")}</strong></li>
          </ul>
          <p className="exo-sub">Since {formatDate(trend.since ?? "")}, across {pts.length} observed days.</p>
          {table ? (
            <div className="exo-table-wrap">
              <table className="exo-table" data-trend-table="">
                <caption className="sr-only">Daily observations</caption>
                <thead><tr><th scope="col">Date</th>{SERIES.map((s) => <th key={s.key} scope="col">{s.label}</th>)}<th scope="col">High or critical risks</th><th scope="col">Open actions</th></tr></thead>
                <tbody>
                  {pts.slice().reverse().map((p) => (
                    <tr key={p.date}><th scope="row">{formatDate(p.date)}</th>
                      {SERIES.map((s) => <td key={s.key} className="tabular-nums">{p[s.key] === null ? "No data" : p[s.key] + "%"}</td>)}
                      <td className="tabular-nums">{p.severeRisks ?? "No data"}</td>
                      <td className="tabular-nums">{p.openActions ?? "No data"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <figure className="exo-trend">
              <svg viewBox={"0 0 " + W + " " + H} role="img" aria-label={"Daily readiness, operational health and evidence freshness from " + formatDate(pts[0].date) + " to " + formatDate(pts.at(-1)!.date) + ". Use Table for the values."}>
                {[0, 50, 100].map((g) => <line key={g} x1={PAD} x2={W - PAD} y1={H - PAD - (g / 100) * (H - 2 * PAD)} y2={H - PAD - (g / 100) * (H - 2 * PAD)} className="exo-grid" />)}
                {SERIES.map((s) => {
                  const { runs, dots } = paths(pts, s.key);
                  return (
                    <g key={s.key} data-tone={s.tone} className="exo-series">
                      {runs.map((d, i) => <path key={i} d={d} />)}
                      {dots.map((d) => <circle key={d.date} cx={d.cx} cy={d.cy} r={2.4}><title>{s.label} {d.v}% on {formatDate(d.date)}</title></circle>)}
                    </g>
                  );
                })}
              </svg>
              <figcaption className="exo-legend">
                {SERIES.map((s) => <span key={s.key} data-tone={s.tone}><span className="exo-dot" aria-hidden="true" />{s.label}</span>)}
              </figcaption>
            </figure>
          )}
        </>
      ) : (
        <p className="exo-empty" data-trend-state={trend.state}>
          {sample
            ? "The sample workspace does not keep history, so there is no trend to show."
            : trend.state === "insufficient"
              ? "First reading saved on " + formatDate(trend.since ?? "") + ". The trend appears after a second day. Earlier days are not estimated."
              : "No readings saved yet. A reading is saved each day someone opens the Overview."}
        </p>
      )}
      <div className="exo-velocity">
        <div className="exo-panel-head">
          <h4>Activity per week</h4>
          {velocity.state === "ok" && <ViewToggle table={velocityTable} onChange={setVelocityTable} label="weekly activity" />}
        </div>
        {velocity.state === "no-data" ? <p className="exo-empty">No dated tests or uploads in the last 12 weeks.</p> : velocityTable ? (
          <div className="exo-table-wrap">
            <table className="exo-table" data-velocity-table="">
              <caption className="sr-only">Control tests and evidence uploads per week</caption>
              <thead><tr><th scope="col">Week of</th><th scope="col">Tests recorded</th><th scope="col">Files uploaded</th></tr></thead>
              <tbody>{velocity.weeks.map((w) => <tr key={w.week}><th scope="row">{formatDate(w.week)}</th><td className="tabular-nums">{w.tests}</td><td className="tabular-nums">{w.uploads}</td></tr>)}</tbody>
            </table>
          </div>
        ) : (
          <>
            <div className="exo-bars" role="img" aria-label={"Tests recorded and files uploaded per week, last 12 weeks. " + velocity.weeks.reduce((n, w) => n + w.tests, 0) + " tests and " + velocity.weeks.reduce((n, w) => n + w.uploads, 0) + " uploads in total."}>
              {velocity.weeks.map((w) => (
                <span key={w.week} className="exo-bar-pair" title={"Week of " + formatDate(w.week) + ": " + w.tests + " tests, " + w.uploads + " uploads"}>
                  <span className="exo-bar" data-tone="info" style={{ height: (w.tests / maxWeek) * 100 + "%" }} />
                  <span className="exo-bar" data-tone="success" style={{ height: (w.uploads / maxWeek) * 100 + "%" }} />
                </span>
              ))}
            </div>
            <p className="exo-legend"><span data-tone="info"><span className="exo-dot" aria-hidden="true" />Tests recorded</span><span data-tone="success"><span className="exo-dot" aria-hidden="true" />Files uploaded</span></p>
          </>
        )}
      </div>
    </Panel>
  );
}
