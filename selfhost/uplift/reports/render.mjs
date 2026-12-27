/**
 * Board report exports rendered from a sealed snapshot only: a printable report, a
 * presentation deck (one slide per printed landscape page) and Markdown. Every value
 * comes from the sealed content and the stored movement, never from live records.
 * The HTML has no script and is served with a restrictive content security policy.
 */
import { METRICS, formatDelta, formatMetric } from "./periods.mjs";
import { COMPLIANCE_DISCLAIMER } from "../../model.mjs";

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const metric = (key) => METRICS.find((m) => m.key === key);
const day = (value) => String(value || "").slice(0, 10);

const PALETTE = `--ink:#172c40;--muted:#4f6577;--line:#adc0cc;--soft:#eef3f6;--good:#1f6f43;--bad:#a1302b;--brand:#1d4f73`;
const directionText = { better: "Better", worse: "Worse", flat: "Steady", unknown: "Not comparable", none: "" };

function movementRows(move) {
  return move.metrics.map((row) => {
    const m = metric(row.key);
    return `<tr><th scope="row">${escape(row.label)}</th><td>${escape(move.previous ? formatMetric(m, row.from) : "")}</td>` +
      `<td>${escape(formatMetric(m, row.to))}</td><td class="${row.direction}">${escape(move.previous ? formatDelta(row) : "First snapshot")}` +
      `${move.previous && directionText[row.direction] ? " (" + directionText[row.direction] + ")" : ""}</td></tr>`;
  }).join("");
}

function decisionCard(d, outcome) {
  return `<article class="decision ${escape(d.severity)}"><header><h3>${escape(d.title)}</h3>` +
    `<span class="tag">${d.severity === "high" ? "Needs a decision now" : "Decision requested"}</span></header>` +
    `<p class="ask"><strong>Ask.</strong> ${escape(d.ask)}</p>` +
    (d.context ? `<p>${escape(d.context)}</p>` : "") +
    (d.options.length ? `<ul class="options">${d.options.map((o) => `<li${o === d.recommendation ? ' class="recommended"' : ""}>${escape(o)}${o === d.recommendation ? " (recommended)" : ""}</li>`).join("")}</ul>` : "") +
    `<p class="meta">Owner: ${escape(d.owner || "Not assigned")}${d.dueDate ? " | Decide by " + escape(d.dueDate) : ""}</p>` +
    (outcome ? `<p class="outcome">Board outcome: <strong>${escape(outcome.outcome)}</strong>${outcome.note ? ". " + escape(outcome.note) : ""} (${escape(day(outcome.at))})</p>` : "") +
    `</article>`;
}

function riskMovement(move) {
  if (!move.risks) return "<p>No earlier snapshot of this period type to compare with.</p>";
  const list = (label, rows, from) => `<h3>${label} (${rows.length})</h3>` + (rows.length
    ? "<ul>" + rows.slice(0, 10).map((r) => `<li>${escape(r.title)}: ${from && r.from ? escape(r.from) + " to " : ""}${escape(r.band || "Unrated")}</li>`).join("") +
      (rows.length > 10 ? `<li>${rows.length - 10} more</li>` : "") + "</ul>"
    : "<p>None</p>");
  return list("New risks", move.risks.added) + list("Escalated", move.risks.escalated, true) +
    list("Improved", move.risks.improved, true) + list("Closed or removed", move.risks.resolved);
}

function frameworkTable(content) {
  if (!content.frameworks.length) return "<p>No framework coverage was recorded for this period.</p>";
  return `<table><thead><tr><th scope="col">Framework</th><th scope="col">Covered</th><th scope="col">Partial</th><th scope="col">Gaps</th><th scope="col">Readiness</th></tr></thead><tbody>` +
    content.frameworks.map((f) => `<tr><th scope="row">${escape(f.title)}</th><td>${f.Covered}</td><td>${f.Partial}</td><td>${f.Gap}</td><td>${f.value === null ? "No data" : f.value + "%"}</td></tr>`).join("") +
    "</tbody></table>";
}

function topRisks(content) {
  const rows = content.risks.filter((r) => r.band === "Critical" || r.band === "High").slice(0, 8);
  if (!rows.length) return "<p>No open high or critical risks at sealing.</p>";
  return `<table><thead><tr><th scope="col">Risk</th><th scope="col">Rating</th><th scope="col">Response</th><th scope="col">Owner</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><th scope="row">${escape(r.title)}</th><td>${escape(r.band)}</td><td>${escape(r.response || "None recorded")}</td><td>${escape(r.owner || "Not assigned")}</td></tr>`).join("") +
    "</tbody></table>";
}

function integrity(summary, state) {
  return `<p class="integrity">Sealed ${escape(day(summary.capturedAt))} by ${escape(summary.capturedBy || "an administrator")}. ` +
    `Content digest SHA-256 ${escape(summary.digest)}. Integrity check: ${state === "verified" ? "verified" : "FAILED, do not rely on this report"}.</p>`;
}

const headline = (content) => `<dl class="kpis">${["readiness", "operations", "severeRisks", "overdueActions"].map((k) =>
  `<div><dt>${escape(metric(k).label)}</dt><dd>${escape(formatMetric(metric(k), content.metrics[k]))}</dd></div>`).join("")}</dl>`;

/** Printable board report. */
export function reportHtml({ summary, content, move, outcomes = {}, state }) {
  const company = content.company || "";
  const title = "Board report " + content.period.label;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escape(title)}</title>
<style>:root{${PALETTE}}body{max-width:52rem;margin:2rem auto;padding:0 1rem;color:var(--ink);font:11pt/1.5 system-ui,sans-serif;overflow-wrap:anywhere}
h1{font-size:22pt;margin:0}h2{font-size:14pt;border-bottom:1px solid var(--line);margin-top:1.6rem;break-after:avoid}h3{font-size:11.5pt;margin:.2rem 0}
.cover{border-left:6px solid var(--brand);padding-left:1rem;margin-bottom:1.5rem}.cover p{margin:.2rem 0;color:var(--muted)}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:.5rem;margin:1rem 0}.kpis div{background:var(--soft);border-radius:6px;padding:.5rem}.kpis dt{font-size:9pt;color:var(--muted)}.kpis dd{margin:0;font-size:16pt;font-weight:700}
table{width:100%;border-collapse:collapse;font-size:10pt}th,td{text-align:left;padding:.3rem .4rem;border-bottom:1px solid var(--line)}tr{break-inside:avoid}
td.better{color:var(--good);font-weight:600}td.worse{color:var(--bad);font-weight:600}
.decision{border:1px solid var(--line);border-left:5px solid var(--brand);border-radius:6px;padding:.6rem .8rem;margin:.6rem 0;break-inside:avoid}.decision.high{border-left-color:var(--bad)}
.decision header{display:flex;justify-content:space-between;gap:1rem;align-items:baseline}.tag{font-size:9pt;color:var(--muted);white-space:nowrap}
.options{display:flex;flex-wrap:wrap;gap:.4rem;list-style:none;padding:0}.options li{border:1px solid var(--line);border-radius:999px;padding:.1rem .6rem;font-size:9.5pt}.options li.recommended{border-color:var(--brand);font-weight:700}
.meta,.integrity,.note{font-size:9pt;color:var(--muted)}.outcome{font-size:10pt}.summary{white-space:pre-wrap}
@media print{body{margin:0;padding:0;max-width:none}@page{margin:16mm}.page{break-before:page}}</style>
<section class="cover"><h1>${escape(title)}</h1><p>${escape(company)}${company ? " | " : ""}${escape(content.period.start)} to ${escape(content.period.end)}</p>
<p>State of the program as recorded on ${escape(content.asOf)}. Compared with ${escape(move.previous?.label || "no earlier snapshot")}.</p></section>
<h2>Summary</h2>${content.summary ? `<p class="summary">${escape(content.summary)}</p>` : "<p>No written summary was added at sealing.</p>"}
${headline(content)}
<h2>Decisions for the board</h2>${content.decisions.length ? content.decisions.map((d) => decisionCard(d, outcomes[d.id])).join("") : "<p>No decisions were requested this period.</p>"}
${move.decisions?.cleared.length ? `<p class="note">Resolved since ${escape(move.previous.label)}: ${move.decisions.cleared.map((d) => escape(d.title)).join("; ")}.</p>` : ""}
<h2 class="page">Movement since ${escape(move.previous?.label || "the first snapshot")}</h2>
<table><thead><tr><th scope="col">Measure</th><th scope="col">${escape(move.previous?.label || "Earlier")}</th><th scope="col">${escape(content.period.label)}</th><th scope="col">Change</th></tr></thead><tbody>${movementRows(move)}</tbody></table>
<h2>Risk movement</h2>${riskMovement(move)}
<h2>Top risks at sealing</h2>${topRisks(content)}
<h2>Framework coverage</h2>${frameworkTable(content)}
<h2>Priorities</h2>${content.priorities.length ? "<ol>" + content.priorities.map((p) => `<li>${escape(p.title)}: ${escape(p.action)}${p.owner ? " (" + escape(p.owner) + ")" : ""}</li>`).join("") + "</ol>" : "<p>None</p>"}
${integrity(summary, state)}<p class="note">${escape(COMPLIANCE_DISCLAIMER)} Coverage is not an audit opinion. The risk rating scale is illustrative.</p></html>`;
}

/** Presentation deck. On screen the slides stack; printed or saved as PDF each slide is one landscape page. */
export function slidesHtml({ summary, content, move, outcomes = {}, state }) {
  const company = content.company || "";
  const slide = (heading, body, extra = "") => `<section class="slide ${extra}"><h2>${escape(heading)}</h2>${body}<footer>${escape(content.period.label)} | CISOKit board snapshot</footer></section>`;
  const moved = move.metrics.filter((r) => r.direction === "better" || r.direction === "worse");
  const decisionSlides = content.decisions.map((d, i) => slide("Decision " + (i + 1) + " of " + content.decisions.length, decisionCard(d, outcomes[d.id])));
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escape("Board presentation " + content.period.label)}</title>
<style>:root{${PALETTE}}*{box-sizing:border-box}body{margin:0;background:#d9e2e8;color:var(--ink);font:16pt/1.4 system-ui,sans-serif}
.slide{position:relative;width:13.333in;height:7.5in;margin:.4in auto;padding:.6in .8in;background:#fff;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.15);break-after:page}
.slide h2{font-size:28pt;margin:0 0 .3in;color:var(--brand)}.title{background:var(--brand);color:#fff}.title h1{font-size:40pt;margin:1.4in 0 .2in}.title p{font-size:18pt;margin:.1in 0;opacity:.9}
footer{position:absolute;bottom:.3in;left:.8in;right:.8in;font-size:10pt;color:var(--muted)}.title footer{color:#fff}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:.25in}.kpis div{background:var(--soft);border-radius:10px;padding:.25in}.kpis dt{font-size:12pt;color:var(--muted)}.kpis dd{margin:0;font-size:34pt;font-weight:700}
table{width:100%;border-collapse:collapse;font-size:13pt}th,td{text-align:left;padding:.08in .1in;border-bottom:1px solid var(--line)}td.better{color:var(--good);font-weight:700}td.worse{color:var(--bad);font-weight:700}
.decision{border-left:8px solid var(--brand);padding-left:.3in}.decision.high{border-left-color:var(--bad)}.decision h3{font-size:22pt;margin:0 0 .15in}.tag{font-size:12pt;color:var(--muted)}
.options{display:flex;flex-wrap:wrap;gap:.15in;list-style:none;padding:0}.options li{border:2px solid var(--line);border-radius:999px;padding:.05in .25in;font-size:14pt}.options li.recommended{border-color:var(--brand);font-weight:700}
.meta,.integrity{font-size:12pt;color:var(--muted)}.summary{white-space:pre-wrap;font-size:15pt}
@media print{body{background:#fff}.slide{margin:0;box-shadow:none}@page{size:13.333in 7.5in;margin:0}}</style>
<section class="slide title"><h1>Board update ${escape(content.period.label)}</h1><p>${escape(company)}</p><p>${escape(content.period.start)} to ${escape(content.period.end)}, recorded ${escape(content.asOf)}</p><footer>CISOKit board snapshot</footer></section>
${slide("Where the program stands", headline(content) + (content.summary ? `<p class="summary">${escape(content.summary.slice(0, 600))}</p>` : ""))}
${slide("Decisions requested", content.decisions.length ? "<ol>" + content.decisions.map((d) => `<li>${escape(d.title)}</li>`).join("") + "</ol>" : "<p>No decisions are requested this period.</p>")}
${decisionSlides.join("")}
${slide("What moved since " + (move.previous?.label || "the first snapshot"), move.previous
    ? (moved.length ? `<table><tbody>${movementRows({ ...move, metrics: moved })}</tbody></table>` : "<p>No measure changed between the two snapshots.</p>")
    : "<p>This is the first snapshot of this period type. Movement appears from the next one.</p>")}
${slide("Top risks", topRisks(content))}
${slide("Framework coverage", frameworkTable({ ...content, frameworks: content.frameworks.slice(0, 8) }))}
${slide("Record of this snapshot", integrity(summary, state) + `<p class="meta">${escape(COMPLIANCE_DISCLAIMER)}</p>`)}
</html>`;
}

/** Markdown for pasting into board papers. */
export function reportMarkdown({ summary, content, move, outcomes = {}, state }) {
  const md = (value) => String(value ?? "").replace(/([\\`*_[\]|#<>])/g, "\\$1").replace(/\n/g, " ");
  const lines = [`# Board report ${md(content.period.label)}`, "", `Period ${content.period.start} to ${content.period.end}. Recorded ${content.asOf}.`, ""];
  lines.push("## Summary", "", content.summary ? md(content.summary) : "No written summary was added at sealing.", "");
  lines.push("## Decisions for the board", "");
  if (!content.decisions.length) lines.push("No decisions were requested this period.", "");
  for (const d of content.decisions) {
    lines.push(`### ${md(d.title)}`, "", `**Ask.** ${md(d.ask)}`, "");
    if (d.context) lines.push(md(d.context), "");
    if (d.options.length) lines.push("Options: " + d.options.map((o) => md(o) + (o === d.recommendation ? " (recommended)" : "")).join(", "), "");
    lines.push(`Owner: ${md(d.owner || "Not assigned")}${d.dueDate ? ". Decide by " + d.dueDate : ""}`, "");
    const o = outcomes[d.id];
    if (o) lines.push(`Board outcome: **${md(o.outcome)}**${o.note ? ". " + md(o.note) : ""} (${day(o.at)})`, "");
  }
  lines.push(`## Movement since ${md(move.previous?.label || "the first snapshot")}`, "", "| Measure | Earlier | This period | Change |", "| --- | --- | --- | --- |");
  for (const row of move.metrics) {
    const m = metric(row.key);
    lines.push(`| ${md(row.label)} | ${move.previous ? formatMetric(m, row.from) : ""} | ${formatMetric(m, row.to)} | ${move.previous ? formatDelta(row) : "First snapshot"} |`);
  }
  lines.push("", "## Framework coverage", "");
  for (const f of content.frameworks) lines.push(`- ${md(f.title)}: ${f.Covered} covered, ${f.Partial} partial, ${f.Gap} gaps`);
  if (!content.frameworks.length) lines.push("No framework coverage was recorded.");
  lines.push("", `Sealed ${day(summary.capturedAt)}. SHA-256 ${summary.digest}. Integrity ${state === "verified" ? "verified" : "FAILED"}.`, "", COMPLIANCE_DISCLAIMER, "");
  return lines.join("\n");
}
