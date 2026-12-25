# Cloud migration export development notes

Cloud import is not available. This export is experimental and is not a supported migration path. Do not create or transfer a bundle for import until a compatible Cloud importer and its recovery procedure are available.

The export contains confidential workspace records and unencrypted evidence. Free text and evidence may contain secrets. The field-name guard cannot detect secrets in values. Store any test bundle securely and delete it when no longer needed.

The bundle includes the existing archive record kinds and a directory roster. Roster roles may be empty. SCIM groups, invites, auditor and guest links, collector snapshot state, and identity provider and integration configuration are not carried over. The current Cloud data model has no destination for company, vendors, people, assets, access, trust, trust-requests, trust-rules, history, observations, acknowledgements, audit-samples, collection-playbooks, events, or integrations. No import or rollback behavior is available yet. Keep the Self-Hosted instance and a verified backup.

For development, upgrade the installation and running API image first. With Docker Compose running, use ./cisokit-export or ./cisokit-export.ps1 from the installation directory. Options are --out PATH, --env PATH and --compose-file PATH. Relative paths resolve from the installation directory. The CLI refuses to overwrite a file and prints its SHA-256 and counts. Compare the hash with a trusted copy using sha256sum or Get-FileHash. The checksum file covers payload entries; the manifest also covers the checksum file. These checksums are not signatures. Pause workspace writes during export because it is not snapshot-isolated. The ZIP must be at most 32 MiB and contain at most 4096 entries.

The CLI initializes the database and may run migrations or index backfills before export. Export also records an audit event.

Version 2 is provisional. Source identity derives from the configured tenant identifier and remains stable across key rotation. Copies using the same tenant identifier have the same identity. Records retain their source updated timestamps. A future importer must scope mappings by source identity, kind and record ID; skip unchanged records, and stop for explicit review when either source or destination changed since the last import. Do not silently overwrite changes. Evidence metadata must be taken from its source records when available, with missing filenames or media types explicitly reviewed before import. No such importer or conflict resolution is implemented.
