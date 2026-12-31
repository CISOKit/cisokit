# Tamper-evident evidence capture records

## Overview

During a self-hosted audit, a reviewer may need to check which file was available when someone approved it. The capture records the file digest. A sign-off links a decision to a capture. The tenant's chain lets the reviewer check the order of those events and compare the history with a checkpoint saved outside CISOKit.

## Access and upgrades

Workspace staff (`admin`, `editor`, and `viewer`) can list records, retrieve the anchor, verify the chain, and export it. Only admins and editors can sign off. Auditors and guests cannot access these endpoints. Staff can give external auditors the full JSON export for offline verification and a CSV copy for spreadsheet review.

Fresh databases apply migration 005 automatically. Before starting this version on an existing installation, follow the [database owner procedure](UPGRADE.md#database-ownership) to apply `selfhost/migrations/005-evidence-capture-integrity.sql` after all earlier migrations in filename order.

## Capture and sign-off

Each row describes one event. To correct a file, add another capture. To correct a decision, append a sign-off for the relevant capture and explain the change in the note. Keep the earlier rows so the reviewer can follow the correction.

| Columns in the JSON export | Meaning |
| --- | --- |
| `tenant`, `seq`, `id` | Tenant, sequence number within that tenant and row identifier |
| `evidence_id`, `record_type`, `capture_id` | Evidence item, event kind (`capture` or `signoff`) and the referenced capture when applicable |
| `content_sha256`, `content_bytes` | SHA-256 of the file bytes and their length when available |
| `actor_id`, `actor_name`, `captured_at` | Recorded account, display name and event time |
| `policy_rules_hash`, `rubric_version` | Digest of the policy rules and version of the review rubric |
| `signoff_decision`, `note`, `metadata` | Decision (`approved`, `rejected` or `needs_revision`) when applicable, review text and details such as the filename |
| `prev_hash`, `record_hash` | Link to the preceding row and digest of this event |

## How the hash chain works

Sequence 1 starts with 64 zeros in `prev_hash`. Each later row carries the preceding `record_hash`. The verifier reads rows in export order and expects the sequence to increase by one each time.

The hash payload includes the columns above except `id` and `record_hash`. It uses numbers for sequence and byte count, UTC ISO timestamps, null for absent optional references, file fields or decisions, an empty string for a missing note and an empty object for missing metadata. Canonical JSON sorts object keys recursively, omits undefined object properties, preserves array order and uses JSON string escaping without extra whitespace. SHA-256 over the UTF-8 JSON gives the lowercase hexadecimal `record_hash`. The last digest is the head.

## Database protections

PostgreSQL append-only triggers block `UPDATE`, `DELETE` and `TRUNCATE` on the chain table. The application database role also has those privileges revoked. Tenant row-level security restricts reads and inserts to the tenant selected for the transaction. Keep the table owner and privileged database credentials separate from the application.

## External head-hash anchoring

1. At audit close and after important reviews, request `GET /api/evidence/integrity/anchor` in an authenticated session. An empty chain has no head to save.
2. Save the response with the tenant identity in an auditor-controlled location outside CISOKit. Retain the head hash, sequence, count and export time. Restrict write access separately from the instance.
3. Later, send `POST /api/evidence/integrity/verify` with `{"expectedHeadHash":"<saved hash>","verifyFiles":true}`. Replace the placeholder with the independently saved digest. Check `ok`, `breaks` and `anchorCheck.matchedAtSeq` against the saved sequence.

A current head match covers the whole chain up to that head. A historical match covers only the prefix through that checkpoint. Review later rows separately. If the anchor is absent, preserve the export and investigate the tenant, restore history and any missing records before accepting a new checkpoint.

## Independent auditor verification

Download the full tenant history with `GET /api/evidence/integrity/export?format=json`. Keep the original JSON. A filtered export can omit intervening rows. Use `?format=csv` for spreadsheet review. The verifier reads the JSON bundle with its original snake_case record fields.

Use a trusted copy of the script and Node.js on the review machine. No package install or server connection is required. Replace `<saved-hash>` with the 64 lowercase hex characters from the external checkpoint.

```sh
node scripts/verify-evidence-chain.mjs cisokit-evidence-chain.json
node scripts/verify-evidence-chain.mjs cisokit-evidence-chain.json --anchor <saved-hash> --files-dir ./evidence --json
```

Place original files directly in the evidence directory. For each recorded content digest the script looks first for a regular file named by `evidence_id`, then for the filename in `metadata.filename`. It skips missing matches. Compare `checkedFiles` and `skippedFiles` with the files you expected to review. Without `--files-dir`, no file bytes are checked.

Exit code 0 means the requested checks passed. An empty history reports `empty`. Exit code 1 means a check failed or the input could not be verified. Inspect the first break. For example, `seq_gap` can indicate an incomplete export and `file_hash_mismatch` means the local bytes differ from the capture.

## Limits and threat model

A database superuser or host root with direct PostgreSQL and disk access can drop triggers and rewrite the entire chain, including its head. A consistent rewrite can pass local checks unless you anchored the head externally before the change and compare against that external anchor during verification. A digest supplied alongside the same export offers no independent check. A compromised server can also misreport live results.

A checkpoint cannot establish that the original upload was accurate, that the recorded person controlled the account or that later events are complete. See the [threat model](THREAT_MODEL.md) for host access and operator responsibilities.
