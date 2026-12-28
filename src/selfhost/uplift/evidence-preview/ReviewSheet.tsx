import { useState } from "react";
import { FormValidationError, RecordSheet } from "@/components/ui/sheet";
import { api, RequestError } from "../../api";
import { EvidencePreview } from "./EvidencePreview";
import { freshnessText, ReviewHistory, useLineage } from "./Lineage";

type Row = Record<string, string>;

/**
 * Durable evidence review with the sealed file in view. The decision binds to
 * the revision, update time and fingerprint shown here, so a concurrent
 * upload or edit is rejected instead of inheriting this decision.
 */
export function ReviewSheet({ row, close, refresh }: { row: Row; close: () => void; refresh: () => void }) {
  const [decision, setDecision] = useState(row.decision || "Reviewed");
  const independent = String(row.independent) === "true";
  const { lineage } = useLineage(row.id, true, row.revision || row.updated);
  const current = lineage?.versions.find(v => v.current);
  return <RecordSheet title="Review evidence" onClose={close} submitLabel="Save review"
    description={<><strong>{row.title}</strong>
      <p>Check the scope, date and linked controls. A review leaves the upload date and audit locks unchanged.</p>
      {row.reviewState === "Review outdated" && <p>An earlier version was reviewed. This version needs its own decision.</p>}
    </>}
    onSave={async data => {
      try {
        await api("evidence/" + encodeURIComponent(row.id) + "/review", {
          decision, note: data.get("note") || "", revision: row.revision || "",
          updated: row.updated, reviewId: row.reviewId || "",
        });
        refresh();
      } catch (error) {
        if (error instanceof RequestError && error.status === 409)
          throw new FormValidationError("The evidence or its review changed. Refresh before reviewing again.");
        if (error instanceof RequestError && error.status === 403)
          throw new FormValidationError("Only the reviewer or an administrator can change this review. Adequacy requires an independent reviewer.");
        throw error;
      }
    }}>
    {row.Description && <p>{row.Description}</p>}
    <p className="text-sm">{freshnessText({ state: row.freshness, expiresAt: row.expiresAt, startedAt: row.freshnessStart,
      cadenceDays: row.cadenceDays, basis: row.freshnessBasis, control: lineage?.freshness.control })}</p>
    {current && <p className="text-sm">Reviewing version {current.version}
      {current.digest && <> · <code className="text-xs [overflow-wrap:anywhere]">SHA-256 {current.digest}</code></>}</p>}
    {row.previewKind ? <EvidencePreview row={row} defaultOpen compact/>
      : (row.object || String(row.inline) === "true") && <p className="text-sm">Inline preview is available for images and PDFs. Download this version to inspect it.</p>}
    {(row.object || String(row.inline) === "true") && <a className="compliance-download" href={"/api/file/" + encodeURIComponent(row.id)}>Download this version</a>}
    <label>Decision<select value={decision} onChange={e => setDecision(e.target.value)}>
      <option>Reviewed</option>
      <option disabled={!independent}>Adequate</option>
      <option>Needs changes</option>
      {row.reviewId && <option value="Clear">Clear review</option>}
    </select></label>
    {!independent && <p className="text-sm">Adequacy requires a sealed item and a reviewer other than the recorded uploader.</p>}
    {decision !== "Clear" && <label>Reason or requested changes<textarea name="note" maxLength={2000}
      defaultValue={row.note} required={decision !== "Reviewed"}/></label>}
    {!!lineage?.reviews.length && <details className="compliance-list">
      <summary className="cursor-pointer text-sm font-semibold">Decision history ({lineage.reviews.length})</summary>
      <ReviewHistory reviews={lineage.reviews}/>
    </details>}
  </RecordSheet>;
}
