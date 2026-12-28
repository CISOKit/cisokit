import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { formatDay } from "@/lib/format";
import { api } from "../../api";
import { StatusChip } from "../../components/StatusChip";
import { EvidencePreview } from "./EvidencePreview";

type Row = Record<string, string>;
export type LineageReview = {
  decision: string; reviewer: string; reviewedAt: string | null; note: string;
  digest: string; version: number | null; reviewId: string; current: boolean;
};
export type Lineage = {
  id: string; current: boolean; supersededBy: string | null; records: string[];
  freshness: { state: string; expiresAt: string | null; startedAt: string | null; cadenceDays: number;
    basis: "evidence" | "control" | "default"; control: { id: string; title: string } | null };
  versions: { version: number; digest: string | null; uploadedAt: string | null; form: string; uploadedBy: string;
    filename: string; current: boolean; previewKind: "image" | "pdf" | null; reviews: string[] }[];
  reviews: LineageReview[];
};

/** One sentence that explains the validity window, shared by the lineage panel and the review sheet. */
export function freshnessText(f: { state?: string; expiresAt?: string | null; startedAt?: string | null; cadenceDays?: number | string;
  basis?: string; control?: { title: string } | null; controlTitle?: string }) {
  if (!f.state || f.state === "Missing" || !f.startedAt) return "No sealed file or attestation, so this record cannot be fresh.";
  const days = Number(f.cadenceDays);
  const source = f.basis === "evidence" ? "this record's cadence" : f.basis === "control"
    ? "the cadence of " + (f.control?.title || f.controlTitle || "a linked control") : "the default cadence";
  return f.state + ". Valid for " + days + (days === 1 ? " day" : " days") + " from the upload on " + formatDay(f.startedAt) +
    " using " + source + (f.expiresAt ? ", until " + formatDay(f.expiresAt) : "") + ". Review decisions do not extend this date.";
}

export function decisionLabel(review: LineageReview) {
  return review.decision === "Clear" ? "Decision cleared" : review.decision;
}

/** Lazy lineage request. A change to the record revision refetches it. */
export function useLineage(id: string, enabled: boolean, revision?: string) {
  const [lineage, setLineage] = useState<Lineage>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setFailed(false);
    api<Lineage>("evidence/" + encodeURIComponent(id) + "/lineage")
      .then(result => { if (live) setLineage(result); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [id, enabled, revision]);
  return { lineage, failed };
}

export function ReviewHistory({ reviews }: { reviews: LineageReview[] }) {
  if (!reviews.length) return <p className="!m-0 text-sm text-muted-foreground">No review decisions recorded yet.</p>;
  return <ol className="grid gap-1.5 text-sm">{[...reviews].reverse().map(review =>
    <li key={review.reviewId || review.reviewedAt} className="grid gap-0.5 border-l-2 border-border pl-3">
      <div className="flex flex-wrap items-center gap-2">
        <details className="compliance-list"><summary><StatusChip inline label={decisionLabel(review)}/></summary>
          <span className="block break-all text-xs">SHA-256 {review.digest || "not recorded"}</span>
          <span>{review.current ? "Applies to the current revision." : "Applies to an earlier revision."}</span>
        </details>
        <span>{review.reviewer || "Unknown reviewer"} on {formatDay(review.reviewedAt)}</span>
        {review.version && <span className="text-xs text-muted-foreground">Version {review.version}</span>}
        <span className="text-xs text-muted-foreground">{review.current ? "Current decision" : "History"}</span>
      </div>
      {review.note && <span className="whitespace-pre-wrap text-xs">{review.note}</span>}
    </li>)}</ol>;
}

/** Versions, freshness basis and every recorded review decision for one evidence record. */
export function EvidenceLineage({ row }: { row: Row }) {
  const [open, setOpen] = useState(false);
  const [previewing, setPreviewing] = useState<number>();
  const { lineage, failed } = useLineage(row.id, open, row.revision || row.updated);
  return <details className="rounded-lg border border-border p-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
      <History size={14} aria-hidden="true"/>Lineage and review history
    </summary>
    {open && !lineage && !failed && <p role="status" className="text-sm">Loading lineage...</p>}
    {failed && <p role="alert" className="text-sm">Could not load the lineage. Refresh and try again.</p>}
    {lineage && <div className="mt-3 grid gap-3">
      <p className="!m-0 text-sm">{freshnessText(lineage.freshness)}</p>
      <section aria-label="Version lineage" className="grid gap-1">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Versions</h4>
        {lineage.versions.length ? <ol className="grid gap-2">{[...lineage.versions].reverse().map(v =>
          <li key={v.version} className="grid gap-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <strong>Version {v.version}</strong>
              {v.current && <details className="compliance-list"><summary><StatusChip inline label="Current" tone="info"/></summary>
                <span>{freshnessText(lineage.freshness)}</span>
              </details>}
              <span>{v.form === "attestation" ? "Written attestation" : v.filename || "File"} · {formatDay(v.uploadedAt)}{v.uploadedBy && " · " + v.uploadedBy}</span>
              {!!v.reviews.length && <details className="compliance-list">
                <summary>{v.reviews.length} {v.reviews.length === 1 ? "decision" : "decisions"}</summary>
                <ReviewHistory reviews={lineage.reviews.filter(review => v.reviews.includes(review.reviewId))}/>
              </details>}
            </div>
            <code tabIndex={0} title="SHA-256 file fingerprint" className="text-xs [overflow-wrap:anywhere]">{v.digest || "No stored digest"}</code>
            {!v.current && v.previewKind && (previewing === v.version
              ? <EvidencePreview row={{ ...row, previewKind: v.previewKind, digest: v.digest || "" }} version={v.version} defaultOpen
                  onClose={() => setPreviewing(undefined)}/>
              : <span><button type="button" onClick={() => setPreviewing(v.version)}
                  className="!w-auto !rounded-md !border !border-border-strong !bg-card !px-2 !py-1 !text-xs !font-semibold !text-foreground hover:!bg-surface">
                  Preview version {v.version}</button></span>)}
          </li>)}</ol> : <p className="!m-0 text-sm text-muted-foreground">No sealed versions yet.</p>}
      </section>
      <section aria-label="Review decisions" className="grid gap-1">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Review decisions</h4>
        <ReviewHistory reviews={lineage.reviews}/>
      </section>
    </div>}
  </details>;
}
