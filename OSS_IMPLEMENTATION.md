# Evidence and attachment management

Implemented on `feat/evidence-attachment-mgmt`. Changes remain uncommitted in this clone. The requested sibling directory is outside the allowed workspace, so this summary is at the clone root.

## Practitioner workflow

- Drop files or use the multi-file picker. Assign an optional owner and control to the batch. Each file has its own status and failure reason. Retry failed uploads without resending saved files. A single valid file opens the existing editable form.
- Edit title, owner, description, tags, cadence and control links in the vault. The earliest applicable deadline determines freshness. Replace a file from Edit or Upload new version.
- Select visible rows and confirm deletion, reassignment or linking. Single deletion uses the same operation. Results distinguish saved, unchanged, locked and unsuccessful items.

## Integrity and access

- Existing role checks restrict writes to administrators and editors. The generic record and mapping APIs reject direct writes to locked or superseded evidence. The version route preserves the original, mappings and history. Metadata revisions of files retain the original upload date and uploader.
- Bulk requests accept up to 100 IDs each. The UI splits larger selections. Each item commits with its audit event. Locked skips are logged. Draft deletion removes the current record and mappings while retaining encrypted history and stored objects.
- Uploads use the existing encrypted storage and a 4,000,000 byte limit. Type checks reject common executable extensions, browser MIME types and executable signatures. These checks are not a malware scanner. No new outbound service is used.

## Verification

Typecheck, lint, all 456 Vitest tests in 36 files, and the production build passed. Vite warned about mixed static and dynamic imports and large chunks. Tests exercise the Express routes, queue, rendered role controls and encrypted repository with local fixtures. A live PostgreSQL and object storage deployment and a full browser workflow were not exercised.
