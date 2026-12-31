import { api } from "../../api";

export type Decision = "approved" | "rejected" | "needs_revision";
export type IntegrityRecord = {
  id: string;
  seq: number;
  evidenceId: string;
  recordType: "capture" | "signoff";
  captureId: string | null;
  contentSha256: string | null;
  contentBytes: number | null;
  actorId: string;
  actorName: string;
  policyRulesHash: string;
  rubricVersion: string;
  signoffDecision: Decision | null;
  note: string;
  metadata: Record<string, unknown>;
  capturedAt: string;
  prevHash: string;
  recordHash: string;
};

type Head = { headHash: string | null; headSeq: number; totalRecords: number };
type Summary = Head & { status: "intact" | "tampered" | "empty" };
export type Integrity = Summary & { records: IntegrityRecord[] };
export type Anchor = Head & { exportedAt: string; verifyCommand: string };
export type Verification = Summary & {
  ok: boolean;
  checkedFiles: number;
  anchorCheck?: {
    supplied: string;
    matched: boolean;
    matchedAtSeq: number | null;
    isCurrentHead: boolean;
    message: string;
  } | null;
  breaks: {
    seq: number;
    id: string | null;
    evidenceId: string | null;
    reason: "record_hash_mismatch" | "prev_hash_mismatch" | "seq_gap" | "file_hash_mismatch" | "anchor_mismatch";
    expected: string | number | null;
    actual: string | number | null;
  }[];
};

const path = "evidence/integrity";

export function fetchEvidenceIntegrity(evidenceId?: string) {
  return api<Integrity>(path + (evidenceId ? "?evidenceId=" + encodeURIComponent(evidenceId) : ""));
}

export function fetchIntegrityAnchor() {
  return api<Anchor>(path + "/anchor");
}

export function verifyEvidenceIntegrity(options: {
  evidenceId?: string; expectedHeadHash?: string; verifyFiles?: boolean;
} = {}) {
  return api<Verification>(path + "/verify", options);
}

export function submitEvidenceSignoff(evidenceId: string, signoff: {
  captureId?: string; decision: Decision; note?: string;
}) {
  return api<{ record: IntegrityRecord }>("evidence/" + encodeURIComponent(evidenceId) + "/signoff", signoff);
}

export function buildExportUrl(format: "json" | "csv", evidenceId?: string) {
  const query = new URLSearchParams({ format });
  if (evidenceId) query.set("evidenceId", evidenceId);
  return "/api/" + path + "/export?" + query;
}
