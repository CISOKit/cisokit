# Portable recovery

## Status

Accepted for local review.

## Context

A replacement host can have a different tenant UUID, wrapping key and object store. A raw database copy preserves the old bindings. Moving those rows alone would leave the destination unable to open them. A useful portable copy must also carry previous evidence versions, including a file whose last reference is an audit request.

## Decision

Use the versioned [CSK1 archive](../ARCHIVE_FORMAT.md). The administrator chooses a separate passphrase. A random salt and scrypt derive the AES-256-GCM key for the payload. The archive context is `["cisokit-export",1]`. Never include the source key ring.

Collect the named record kinds, follow object references including `history.previous` and audit `objectId` pins, and include each file once. Verify the referenced set and any pinned digests. New archives carry an encrypted SHA-256 manifest and a versioned notice. Older archives without a manifest still undergo authentication and reference checks.

The local loader authenticates the archive before writing files. It locks the records table and refuses a destination containing anything except snapshot rows. Upload files with the destination ring, seal rows with `[tenant, kind, id, version]`, preserve IDs and update times, and recompute contact lookups and search terms.

## Alternatives Considered

Copying database ciphertext and bucket contents is useful for full recovery when the original keys and tenant are available. It cannot by itself migrate into another key ring. A plain JSON export would expose records during transfer. Merging into an active workspace would require conflict rules for IDs, historical references and permissions that this loader does not implement.

## Consequences

The 32 MiB export budget counts serialized rows and raw attachment bytes. The encoded file may be larger. Sequential reads can overlap live edits, so use a quiet window for exact comparisons. Maintain database and object backups independently.

### Trade-offs

A failed database transaction cannot roll back completed uploads. Retry on a clean isolated destination. Verify the final success message and file checksums as well as the manifest result. Reprovision directory access, review imported trust rules and reissue invitations. The new worker builds a fresh snapshot. Keep the passphrase and archive in separate custody.

## Code References

- [selfhost/archive.mjs](../../selfhost/archive.mjs) defines kinds, exportRecords, verifyAttachments and unpack.
- [selfhost/api.mjs](../../selfhost/api.mjs) limits export to administrators.
- [selfhost/restore.mjs](../../selfhost/restore.mjs) enforces destination restrictions and reseals data.
- [scripts/restore-local.ps1](../../scripts/restore-local.ps1) targets the local Windows drill project.
- [scripts/selfhost-e2e.mjs](../../scripts/selfhost-e2e.mjs) compares restored registers and synthetic evidence.
