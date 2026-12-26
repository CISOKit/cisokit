# Evidence and attachment management review

Reviewed the full change against `origin/main` on `feat/evidence-attachment-mgmt`, including the new files. The requested sibling implementation note was missing. I used `OSS_IMPLEMENTATION.md` in this clone and kept the report here to respect the clone-only boundary.

## Findings

| Finding | Status | Change and evidence |
| --- | --- | --- |
| Mixed batches needed exceptions for individual owners and controls. Removing a row could move its settings to another file. | Fixed | Each queued file has a stable identity and optional overrides. The browser test combines picker and drop input with different owners and a rejected file. |
| An interrupted read could leave the queue waiting. A lost response could lead to a duplicate retry. | Fixed for interruption and feedback | Aborted reads fail independently. An uncertain result tells the operator to check the vault before retrying. Saved rows stay out of retries. |
| File restrictions differed by entry point. A direct caller could omit the filename or send executable content with a different name. | Fixed for the supported type policy | The vault and both drawers share size, name and MIME checks. Both write routes verify canonical encoding, decoded size and content. Tests cover renamed binaries, scripts, invalid encoding, oversized input and direct replacements. |
| Read-only users saw editing advice. Replacement and primary control fields were ambiguous. | Fixed | Removed the duplicate instruction, highlighted Edit and clarified the attachment and primary control labels. The viewer workflow checks that mutation controls are absent. |
| Canceling a confirmation cleared the selection. Batch counts alone made it difficult to verify the targets. | Fixed | Confirmation lists titles and locks, explains the effect, and preserves selection on cancel. Summaries separate saved, locked, unchanged, changed and unconfirmed results. |
| A refreshed link list could replace the snapshot behind an open form. Concurrent writes could share a millisecond timestamp. | Fixed | Edits capture the original control list and revision. The server checks them under the row lock. Confirmations retain the reviewed records and reject stale changes. Mapping edits check the original evidence and mapping revision under lock. |
| Closed audit sample pins could be missed without a matching request. Lock detection differed between reads and mutations. | Fixed | Shared checks cover stored locks, accepted requests and closed sample selections. Closure takes evidence locks in sorted order. Tests cover direct writes, mapping moves and logged delete skips. |
| Practice setup could overwrite a stable evidence ID during concurrent initialization. | Fixed | Setup serializes creation, rechecks existing records and logs evidence creation. |
| Resealing unchanged statement text for tag or cadence edits could misattribute the author and reset freshness. | Fixed | A linked metadata revision retains the sealed content, original upload time and uploader. Changes to signed fields still seal a revised statement. |
| Older records could produce duplicate timeline entries, obsolete refresh tasks, mapping rows and search results. | Fixed | Current views exclude superseded records. Audit history, original mappings and sealed objects remain available to audit processing. |
| A zero-row delete could be counted as successful. | Fixed | The repository restricts removal to evidence and mappings, scopes the query to tenant, kind and ID, and fails the transaction on zero affected rows. |
| Existing tests did not exercise a complete browser workflow. | Fixed | Added a Chromium workflow using the built application, Express routes, isolated sessions and encrypted fixture storage. It covers upload, selection, cancellation, reassignment, linking, deletion, locked edits, replacement and viewer access. |

## Verification

- `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` passed. The default suite passed 459 tests across 36 files.
- The additional Chromium vault workflow passed with `CISOKIT_BROWSER_TEST=on`. Route tests also deny viewer, auditor and guest mutations and check that invalid or unavailable IDs cannot alter other records.
- Vite reported mixed static and dynamic imports and a large production chunk.

## Residual risks

- Content checks recognize common binary families and text. They do not scan malware, inspect every archive member or guarantee that text is harmless. Unrecognized binary formats can be rejected.
- Storage writes occur outside the database transaction. A rollback can leave an unreferenced encrypted object. A lost response still requires checking the vault before a retry. Deletion retains encrypted history and objects.
- The server enforces role and lock decisions. Repository methods are trusted internal primitives. The tests used local fixtures and tenant-scoped SQL assertions. Live PostgreSQL isolation, concurrent database sessions and production object storage were not exercised.
- Bulk reassignment and linking skip locked items. Use Edit on an individual locked item to create a linked version. Generic in-place writes to locked items return a conflict.
