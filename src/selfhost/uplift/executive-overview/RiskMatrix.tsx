import { useState } from "react";
import type { Exposure, MatrixCell } from "../../../../selfhost/uplift/executive-overview/metrics.mjs";
import { Panel, ViewToggle, plural, type Drill } from "./parts";

const LIKELIHOOD = ["Very High", "High", "Medium", "Low", "Very Low"];
const IMPACT = ["Very Low", "Low", "Medium", "High", "Very High"];

/** Interactive five by five matrix. Inherent and residual views use the same illustrative bands as the Risk register. */
export function RiskMatrix({ exposure, onDrill, registerHref, reviewHref }: {
  exposure: Exposure; onDrill: (drill: Drill) => void; registerHref: string; reviewHref: string;
}) {
  const [mode, setMode] = useState<"residual" | "inherent">("residual");
  const [table, setTable] = useState(false);
  const matrix = exposure[mode];
  const cellAt = (l: string, i: string) => matrix.cells.find((c) => c.likelihood === l && c.impact === i) as MatrixCell;
  const open = (cell: MatrixCell) => onDrill({
    title: cell.likelihood + " likelihood, " + cell.impact + " impact",
    description: (mode === "residual" ? "Residual" : "Inherent") + " placement, " + cell.band.toLowerCase() + " band.",
    groups: [{ label: "Risks in this cell", bucket: { count: cell.count, records: cell.records, truncated: false } }],
    list: { label: "Open the risk register", href: registerHref },
  });
  const review = exposure.review;
  const reviewDrill = () => onDrill({
    title: "Risks to review",
    description: "Past their review date, missing a review date, or waiting on an acceptance decision. Automated monitoring flags the same records.",
    groups: [
      { label: "Acceptance expired or pending", bucket: review.segments.acceptance },
      { label: "No review date", bucket: review.segments.missing },
      { label: "Review date passed", bucket: review.segments.past },
    ],
    list: { label: "Open risks to review", href: reviewHref },
  });
  if (exposure.state === "no-data") {
    return (
      <Panel id="exo-risk" title="Risk exposure">
        <p className="exo-empty">No risks recorded yet. Add risks to place them on the matrix.</p>
        <a className="exo-cta" href={registerHref}>Open the risk register</a>
      </Panel>
    );
  }
  return (
    <Panel id="exo-risk" title="Risk exposure" actions={
      <div className="exo-actions">
        <div role="group" aria-label="Matrix view" className="exo-seg">
          {(["residual", "inherent"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>{m === "residual" ? "Residual" : "Inherent"}</button>
          ))}
        </div>
        <ViewToggle table={table} onChange={setTable} label="risk matrix" />
      </div>
    }>
      <p className="exo-sub">
        <button type="button" className="exo-link" onClick={() => onDrill({ title: "High and critical residual risks", groups: [{ label: "High or critical after controls", bucket: exposure.severe }], list: { label: "Open the risk register", href: registerHref } })}>
          <strong className="tabular-nums">{exposure.severe.count}</strong> high or critical after controls
        </button>
        {" · "}
        <button type="button" className="exo-link" onClick={reviewDrill} data-risk-review={review.due}>
          <strong className="tabular-nums">{review.due}</strong> to review
        </button>
      </p>
      {table ? (
        <div className="exo-table-wrap">
          <table className="exo-table" data-matrix-table="">
            <caption className="sr-only">{mode === "residual" ? "Residual" : "Inherent"} risks by likelihood and impact</caption>
            <thead><tr><th scope="col">Likelihood</th>{IMPACT.map((i) => <th key={i} scope="col">{i} impact</th>)}</tr></thead>
            <tbody>
              {LIKELIHOOD.map((l) => (
                <tr key={l}><th scope="row">{l}</th>
                  {IMPACT.map((i) => { const c = cellAt(l, i); return <td key={i} className="tabular-nums">{c.count ? <button type="button" className="exo-link" onClick={() => open(c)}>{c.count}</button> : 0}</td>; })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="exo-matrix" data-mode={mode}>
          <span className="exo-axis-y" aria-hidden="true">Likelihood</span>
          <div className="exo-matrix-grid" role="grid" aria-label={(mode === "residual" ? "Residual" : "Inherent") + " risk matrix"}>
            {LIKELIHOOD.map((l) => (
              <div role="row" key={l} className="exo-matrix-row">
                <span role="rowheader" className="exo-matrix-label">{l}</span>
                {IMPACT.map((i) => {
                  const c = cellAt(l, i);
                  return (
                    <span role="gridcell" key={i}>
                      <button type="button" className="exo-cell" data-band={c.band} data-count={c.count} disabled={!c.count}
                        onClick={() => open(c)} aria-label={l + " likelihood, " + i + " impact, " + c.band + " band: " + plural(c.count, "risk")}>
                        {c.count || ""}
                      </button>
                    </span>
                  );
                })}
              </div>
            ))}
            <div role="row" className="exo-matrix-row exo-matrix-foot">
              <span role="columnheader" />
              {IMPACT.map((i) => <span role="columnheader" key={i} className="exo-matrix-label">{i}</span>)}
            </div>
          </div>
          <span className="exo-axis-x" aria-hidden="true">Impact</span>
        </div>
      )}
      {matrix.unplaced.count > 0 && (
        <p className="exo-note">
          <button type="button" className="exo-link" onClick={() => onDrill({ title: "Risks not on the matrix", description: mode === "residual" ? "No residual likelihood and impact recorded." : "No likelihood and impact recorded.", groups: [{ label: "Not assessed", bucket: matrix.unplaced }], list: { label: "Open the risk register", href: registerHref } })}>
            {plural(matrix.unplaced.count, "risk")} without a {mode} assessment
          </button>{" "}are not placed and not counted as low.
        </p>
      )}
      <p className="exo-note">Illustrative bands. This shows where risks sit, not the chance of a breach.</p>
    </Panel>
  );
}
