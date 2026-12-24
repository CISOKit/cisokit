/**
 * format:the single entry point for rendering dates, times, numbers,
 * currency and percentages anywhere in the app.
 *
 * Why this file is the only allowed path:
 *
 * 1. **Date-only strings must not shift a day.** `new Date("2026-08-07")` is
 *    parsed as UTC midnight, so `toLocaleDateString()` renders "Aug 6, 2026"
 *    for every user west of UTC (all of the Americas). Audit periods, due
 *    dates, attestation dates and report cover dates are stored as `date`
 *    columns, so raw `toLocaleDateString()` was silently off by one for most
 *    users. `toSafeDay()` parses `YYYY-MM-DD` in local time instead.
 * 2. **Invalid/null timestamps must not throw or print "Invalid Date".**
 * 3. **One vocabulary.** Client-facing reports, the app and exports render the
 *    same instant identically.
 *
 * Guarded by `npm run lint:date-format` (prebuild):raw
 * `toLocaleDateString` / `toLocaleTimeString` in `src/` fails the build.
 */
import { format, formatDistanceToNow, isValid, parseISO } from "date-fns";

const DASH = "-";
const LOCALE = "en-US";

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Coerce anything into a Date, treating bare `YYYY-MM-DD` as a *local* civil
 * day rather than UTC midnight. Returns null for null/empty/invalid input.
 */
export function toSafeDay(v: unknown): Date | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) return isValid(v) ? v : null;
  if (typeof v === "number") {
    const d = new Date(v);
    return isValid(d) ? d : null;
  }
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  if (DATE_ONLY.test(s)) {
    const [y, m, d] = s.split("-").map(Number);
    const local = new Date(y, m - 1, d);
    return isValid(local) ? local : null;
  }
  const parsed = s.includes("T") || s.includes(" ") ? parseISO(s) : new Date(s);
  return isValid(parsed) ? parsed : null;
}

type DateInput = string | number | Date | null | undefined;

function fmt(v: DateInput, pattern: string, fallback = DASH): string {
  const d = toSafeDay(v);
  if (!d) return fallback;
  try {
    return format(d, pattern);
  } catch {
    return fallback;
  }
}

/** "Aug 7, 2026":the default date rendering everywhere. */
export function formatDay(v: DateInput, fallback = DASH): string {
  return fmt(v, "MMM d, yyyy", fallback);
}

/** "Aug 7":compact, same-year contexts (timelines, sparkline axes). */
export function formatDayShort(v: DateInput, fallback = DASH): string {
  return fmt(v, "MMM d", fallback);
}

/** "August 7, 2026":cover pages and client-facing prose. */
export function formatDayLong(v: DateInput, fallback = DASH): string {
  return fmt(v, "MMMM d, yyyy", fallback);
}

/** "August 7":long month, no year. */
export function formatMonthDay(v: DateInput, fallback = DASH): string {
  return fmt(v, "MMMM d", fallback);
}

/** "Friday, August 7, 2026" */
export function formatWeekdayLong(v: DateInput, fallback = DASH): string {
  return fmt(v, "EEEE, MMMM d, yyyy", fallback);
}

/** "Fri" */
export function formatWeekdayShort(v: DateInput, fallback = DASH): string {
  return fmt(v, "EEE", fallback);
}

/** "August 2026":monthly rollups. */
export function formatMonthYear(v: DateInput, fallback = DASH): string {
  return fmt(v, "MMMM yyyy", fallback);
}

/** "Aug 2026" */
export function formatMonthShortYear(v: DateInput, fallback = DASH): string {
  return fmt(v, "MMM yyyy", fallback);
}

/** "Aug '26":dense chart axes. */
export function formatMonthYear2(v: DateInput, fallback = DASH): string {
  return fmt(v, "MMM ''yy", fallback);
}

/** "Aug" */
export function formatMonth(v: DateInput, fallback = DASH): string {
  return fmt(v, "MMM", fallback);
}

/** "Aug 7, 2026, 2:15 PM":audit trails and activity logs. */
export function formatDateTime(v: DateInput, fallback = DASH): string {
  return fmt(v, "MMM d, yyyy, h:mm a", fallback);
}

/** "Aug 7, 2:15 PM" */
export function formatDayTimeShort(v: DateInput, fallback = DASH): string {
  return fmt(v, "MMM d, h:mm a", fallback);
}

/** "Fri, Aug 7" */
export function formatWeekdayDay(v: DateInput, fallback = DASH): string {
  return fmt(v, "EEE, MMM d", fallback);
}

/** "Fri, Aug 7, 2:15 PM" */
export function formatWeekdayDayTime(v: DateInput, fallback = DASH): string {
  return fmt(v, "EEE, MMM d, h:mm a", fallback);
}

/** "14:15":24-hour clock (log tables, technical appendices). */
export function formatTime24(v: DateInput, fallback = DASH): string {
  return fmt(v, "HH:mm", fallback);
}

/** "14:15:09":24-hour clock with seconds. */
export function formatTimeSeconds24(v: DateInput, fallback = DASH): string {
  return fmt(v, "HH:mm:ss", fallback);
}

/** "2:15:09 PM" */
export function formatTimeSeconds(v: DateInput, fallback = DASH): string {
  return fmt(v, "h:mm:ss a", fallback);
}

/** "2:15 PM" */
export function formatTime(v: DateInput, fallback = DASH): string {
  return fmt(v, "h:mm a", fallback);
}

/** "3 days ago" / "in 2 months" */
export function formatRelative(v: DateInput, fallback = DASH): string {
  const d = toSafeDay(v);
  if (!d) return fallback;
  try {
    return formatDistanceToNow(d, { addSuffix: true });
  } catch {
    return fallback;
  }
}

/** "2026-08-07":machine/day keys, filenames, query params. Never for prose. */
export function isoDay(v: DateInput = new Date(), fallback = ""): string {
  return fmt(v, "yyyy-MM-dd", fallback);
}

/**
 * "Aug 1 to Aug 7, 2026" (collapses shared month/year).
 * Used for audit periods, QBR windows and coverage statements.
 */
export function formatDayRange(from: DateInput, to: DateInput, fallback = DASH): string {
  const a = toSafeDay(from);
  const b = toSafeDay(to);
  if (!a && !b) return fallback;
  if (!a) return formatDay(b, fallback);
  if (!b) return formatDay(a, fallback);
  const sameYear = a.getFullYear() === b.getFullYear();
  const sameMonth = sameYear && a.getMonth() === b.getMonth();
  if (sameMonth) return `${format(a, "MMM d")} to ${format(b, "d, yyyy")}`;
  if (sameYear) return `${format(a, "MMM d")} to ${format(b, "MMM d, yyyy")}`;
  return `${formatDay(a)} to ${formatDay(b)}`;
}

/**
 * Legacy entry point kept for call sites that pass a style name.
 * Prefer the named helpers above.
 */
export function formatDate(
  date: DateInput,
  style: "short" | "long" | "relative" = "short",
): string {
  switch (style) {
    case "long":
      return fmt(date, "MMMM d, yyyy 'at' h:mm a");
    case "relative":
      return formatRelative(date);
    default:
      return formatDay(date);
  }
}

/** "2 PM":hour buckets on charts. */
export function formatHour(v: DateInput, fallback = DASH): string {
  return fmt(v, "h a", fallback);
}

/**
 * Escape hatch for genuinely one-off `Intl` options (explicit `timeZone`,
 * non-US locales). Still null-safe and still day-shift-safe.
 */
export function formatDateIntl(
  v: DateInput,
  opts: Intl.DateTimeFormatOptions,
  locale: string = LOCALE,
  fallback = DASH,
): string {
  const d = toSafeDay(v);
  if (!d) return fallback;
  try {
    return d.toLocaleDateString(locale, opts);
  } catch {
    return fallback;
  }
}

/** Time-only escape hatch (explicit `timeZone`, non-US locales). */
export function formatTimeIntl(
  v: DateInput,
  opts: Intl.DateTimeFormatOptions,
  locale: string = LOCALE,
  fallback = DASH,
): string {
  const d = toSafeDay(v);
  if (!d) return fallback;
  try {
    return d.toLocaleTimeString(locale, opts);
  } catch {
    return fallback;
  }
}

/** Format a number with commas (e.g. 1,234,567) */
export function formatNumber(n: number | null | undefined): string {
  if (n == null || isNaN(n)) return DASH;
  return new Intl.NumberFormat(LOCALE).format(n);
}

/** Format currency consistently (e.g. $1,234,567) */
export function formatUSD(n: number | null | undefined): string {
  if (n == null || isNaN(n)) return DASH;
  return new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(n);
}

/** Format a percentage consistently (e.g. 73%) */
export function formatPercent(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return DASH;
  return `${Math.round(n)}%`;
}

/**
 * Escape hatch for one-off date+time `Intl` options (explicit `timeZone`,
 * weekday/second variants). Null-safe and day-shift-safe.
 */
export function formatDateTimeIntl(
  v: DateInput,
  opts: Intl.DateTimeFormatOptions,
  locale: string = LOCALE,
  fallback = DASH,
): string {
  const d = toSafeDay(v);
  if (!d) return fallback;
  try {
    return d.toLocaleString(locale, opts);
  } catch {
    return fallback;
  }
}

/**
 * Money with cents (e.g. $1,234.50). Use when the cents carry meaning
 * (invoices, rates); prefer `formatUSD` for KPI-scale figures.
 */
export function formatUSDCents(n: number | null | undefined): string {
  if (n == null || isNaN(n)) return DASH;
  return new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

/** Number with explicit `Intl` options (fraction digits, compact notation). */
export function formatNumberIntl(
  n: number | null | undefined,
  opts: Intl.NumberFormatOptions,
  locale: string = LOCALE,
  fallback = DASH,
): string {
  if (n == null || isNaN(n)) return fallback;
  try {
    return new Intl.NumberFormat(locale, opts).format(n);
  } catch {
    return fallback;
  }
}
