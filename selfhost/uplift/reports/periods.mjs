/**
 * Reporting periods for board snapshots. Shared by the server and the browser, so
 * this module has no Node imports.
 *
 * A period is a calendar month ("2026-06") or quarter ("2026-Q2") in UTC. A snapshot
 * records the program as it stood when it was sealed, so a period can be sealed
 * only while it is running or within the grace window after it ends. Older periods
 * cannot be sealed later from today's data, because that would misstate history.
 */

export const GRACE_DAYS = 45;
const DAY = 86400000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const iso = (time) => new Date(time).toISOString().slice(0, 10);
const lastDay = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const pad = (n) => String(n).padStart(2, "0");

/** Parses a period key. Returns null for anything that is not an exact month or quarter key. */
export function parsePeriod(key) {
  if (typeof key !== "string") return null;
  let match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(key);
  if (match) {
    const year = Number(match[1]), month = Number(match[2]);
    return { key, type: "month", label: MONTHS[month - 1] + " " + year,
      start: `${year}-${pad(month)}-01`, end: `${year}-${pad(month)}-${pad(lastDay(year, month))}` };
  }
  match = /^(\d{4})-Q([1-4])$/.exec(key);
  if (match) {
    const year = Number(match[1]), quarter = Number(match[2]), first = quarter * 3 - 2, last = quarter * 3;
    return { key, type: "quarter", label: "Q" + quarter + " " + year,
      start: `${year}-${pad(first)}-01`, end: `${year}-${pad(last)}-${pad(lastDay(year, last))}` };
  }
  return null;
}

/** Null when the period can be sealed on this day, otherwise an error code. */
export function sealWindow(period, today) {
  if (!period) return "invalid-period";
  if (today < period.start) return "period-not-started";
  if (Date.parse(today + "T00:00:00Z") - Date.parse(period.end + "T00:00:00Z") > GRACE_DAYS * DAY) return "period-closed";
  return null;
}

/** Keys of the month and quarter for a day. */
export function periodKeys(day) {
  const [year, month] = day.split("-").map(Number);
  return { month: `${year}-${pad(month)}`, quarter: `${year}-Q${Math.ceil(month / 3)}` };
}

/** Periods that can be sealed today, most recent first: current and just ended months and quarters. */
export function sealablePeriods(today) {
  const [year, month] = today.split("-").map(Number);
  const previousMonth = iso(Date.UTC(year, month - 2, 1));
  const previousQuarter = iso(Date.UTC(year, Math.floor((month - 1) / 3) * 3 - 3, 1));
  const keys = [periodKeys(today).month, periodKeys(today).quarter, periodKeys(previousMonth).month, periodKeys(previousQuarter).quarter];
  return [...new Set(keys)].map(parsePeriod).filter((p) => !sealWindow(p, today))
    .sort((a, b) => b.end.localeCompare(a.end) || (a.type === "quarter" ? -1 : 1));
}

/** Orders periods newest first: later end date, then quarter before the month that ends on the same day. */
export function comparePeriods(a, b) {
  return b.end.localeCompare(a.end) || a.start.localeCompare(b.start) || a.key.localeCompare(b.key);
}

/** Metrics shown in snapshots and movement, with the direction that counts as better. */
export const METRICS = [
  { key: "readiness", label: "Requirement readiness", unit: "%", better: "up" },
  { key: "operations", label: "Controls operating", unit: "%", better: "up" },
  { key: "evidenceFresh", label: "Evidence fresh", unit: "%", better: "up" },
  { key: "severeRisks", label: "High and critical risks", unit: "", better: "down" },
  { key: "risksToReview", label: "Risks due for review", unit: "", better: "down" },
  { key: "openActions", label: "Open remediation actions", unit: "", better: "down" },
  { key: "overdueActions", label: "Overdue remediation actions", unit: "", better: "down" },
  { key: "failedChecks", label: "Failing automated checks", unit: "", better: "down" },
  { key: "openAudits", label: "Open audits", unit: "", better: "none" },
];

export const OUTCOMES = ["Approved", "Deferred", "Declined", "Noted"];

/** Display text for a metric value. */
export function formatMetric(metric, value) {
  if (!Number.isFinite(value)) return "No data";
  return value + (metric.unit || "");
}

/** Display text for a movement row. */
export function formatDelta(row) {
  if (!Number.isFinite(row?.delta)) return row?.from === undefined ? "First snapshot" : "Not comparable";
  if (row.delta === 0) return "No change";
  return (row.delta > 0 ? "+" : "") + row.delta + (row.unit === "%" ? " pts" : "");
}
