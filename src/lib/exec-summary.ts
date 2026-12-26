/**
 * Executive summary of the Overview, as Markdown for download and as plain
 * sections for the print view. It repeats only counts the workspace already
 * shows. Readiness is the share of mapped requirements met, never a score.
 */

export interface SummaryFramework {
  title: string;
  percent: number;
  met: number;
  partial: number;
  gaps: number;
  total: number;
  /** True when too few requirements are mapped for the percent to mean much. */
  lowData?: boolean;
}

export interface SummaryMetric {
  label: string;
  value: string;
  detail?: string;
}

export interface SummaryItem {
  title: string;
  detail?: string;
}

export interface ExecutiveSummaryInput {
  company?: string | null;
  /** ISO time the summary was generated. */
  generatedAt: string;
  frameworks: SummaryFramework[];
  metrics: SummaryMetric[];
  fixFirst: SummaryItem[];
  attention: SummaryItem[];
  program?: ExecutiveSummarySection[];
  /** Optional note, for example that the data is synthetic. */
  note?: string;
}

export interface ExecutiveSummarySection {
  heading: string;
  lines: string[];
}

export interface ExecutiveSummary {
  title: string;
  subtitle: string;
  sections: ExecutiveSummarySection[];
}

export const SUMMARY_DISCLAIMER =
  "Readiness is the share of mapped requirements with a passing control and current evidence. It is not a formal certification or audit opinion.";

// Built from char codes so this source file never contains a long dash itself.
const DASHES = new RegExp("[" + String.fromCharCode(0x2013, 0x2014) + "]", "g");

/** Keeps copy plain: no long dashes, no line breaks inside one value. */
export function plainText(value: unknown): string {
  return String(value ?? "")
    .replace(DASHES, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Escapes characters that would change the meaning of a Markdown line or table cell. */
export function markdownText(value: unknown): string {
  return plainText(value).replace(/([\\`*_[\]|<>#])/g, "\\$1");
}

export function summaryDate(iso: string): string {
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return "";
  return at.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

function frameworkLine(f: SummaryFramework): string {
  if (!f.total) return f.title + ": no requirements mapped yet";
  if (f.lowData) return f.title + ": " + f.total + " requirements mapped, not enough for a readiness reading";
  return f.title + ": " + f.percent + "% ready (" + f.met + " met, " + f.partial + " partial, " + f.gaps + " gaps of " + f.total + ")";
}

export function buildExecutiveSummary(input: ExecutiveSummaryInput): ExecutiveSummary {
  const company = plainText(input.company);
  const date = summaryDate(input.generatedAt);
  const sections: ExecutiveSummarySection[] = [
    { heading: "Framework readiness", lines: input.frameworks.map((f) => plainText(frameworkLine(f))) },
    {
      heading: "Key measures",
      lines: input.metrics.map((m) => plainText(m.label + ": " + m.value + (m.detail ? ". " + m.detail : ""))),
    },
    {
      heading: "Fix these first",
      lines: input.fixFirst.length
        ? input.fixFirst.map((item) => plainText(item.title + (item.detail ? ": " + item.detail : "")))
        : ["Nothing urgent. Controls, evidence and actions are current."],
    },
    {
      heading: "Needs attention",
      lines: input.attention.length
        ? input.attention.map((item) => plainText(item.title + (item.detail ? ": " + item.detail : "")))
        : ["Nothing needs attention right now."],
    },
    ...(input.program || []),
  ];
  return {
    title: (company ? company + " " : "") + "security program summary",
    subtitle: [date && "Generated " + date, input.note && plainText(input.note)].filter(Boolean).join(". "),
    sections,
  };
}

export function executiveSummaryMarkdown(summary: ExecutiveSummary): string {
  const out = ["# " + markdownText(summary.title), ""];
  if (summary.subtitle) out.push(markdownText(summary.subtitle), "");
  for (const section of summary.sections) {
    out.push("## " + markdownText(section.heading), "");
    for (const line of section.lines) out.push("- " + markdownText(line));
    out.push("");
  }
  out.push("_" + markdownText(SUMMARY_DISCLAIMER) + "_", "");
  return out.join("\n");
}

/** File name such as cisokit-summary-2026-12-23.md. */
export function executiveSummaryFilename(iso: string): string {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(iso)?.[0] ?? "latest";
  return "cisokit-summary-" + day + ".md";
}
