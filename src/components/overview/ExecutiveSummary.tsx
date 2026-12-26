import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Printer } from "lucide-react";
import {
  SUMMARY_DISCLAIMER,
  buildExecutiveSummary,
  executiveSummaryFilename,
  executiveSummaryMarkdown,
  type ExecutiveSummary as Summary,
  type ExecutiveSummaryInput,
} from "@/lib/exec-summary";

export interface ExecutiveSummaryProps {
  /** Called on click, so the export always reflects what is on screen now. */
  build: () => ExecutiveSummaryInput;
}

function saveText(name: string, text: string) {
  const href = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
}

/** Print-only summary. It sits outside the app root and only exists while printing. */
export function ExecutiveSummaryPrint({ summary }: { summary: Summary }) {
  return (
    <article className="exec-print" data-exec-print="">
      <header>
        <p className="exec-print-brand">CISOKit</p>
        <h1>{summary.title}</h1>
        {summary.subtitle && <p className="exec-print-sub">{summary.subtitle}</p>}
      </header>
      {summary.sections.map((section) => (
        <section key={section.heading}>
          <h2>{section.heading}</h2>
          <ul>{section.lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
        </section>
      ))}
      <footer>{SUMMARY_DISCLAIMER}</footer>
    </article>
  );
}

/** One click exports: a Markdown file, or the browser print dialog with a clean one page view. */
export function ExecutiveSummary({ build }: ExecutiveSummaryProps) {
  const [downloaded, setDownloaded] = useState("");
  const [printing, setPrinting] = useState<Summary | null>(null);
  useEffect(() => {
    if (!printing) return;
    const root = document.documentElement;
    root.classList.add("exec-printing");
    const done = () => setPrinting(null);
    window.addEventListener("afterprint", done);
    // Wait one frame so the print view is in the document before the dialog opens.
    const frame = requestAnimationFrame(() => window.print());
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", done);
      root.classList.remove("exec-printing");
    };
  }, [printing]);
  const download = () => {
    const input = build();
    const name = executiveSummaryFilename(input.generatedAt);
    saveText(name, executiveSummaryMarkdown(buildExecutiveSummary(input)));
    setDownloaded(name);
  };
  return (
    <div className="exec-actions" role="group" aria-label="Executive summary">
      <button type="button" className="ov-button" onClick={download} data-exec-download="">
        <Download size={15} aria-hidden="true" />Download summary (Markdown)
      </button>
      <button type="button" className="ov-button" onClick={() => setPrinting(buildExecutiveSummary(build()))} data-exec-printview="">
        <Printer size={15} aria-hidden="true" />Print summary
      </button>
      {downloaded && <span role="status">Download started for {downloaded}</span>}
      {printing && createPortal(<ExecutiveSummaryPrint summary={printing} />, document.body)}
    </div>
  );
}

export default ExecutiveSummary;
