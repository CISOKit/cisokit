# Hosting and migration

Use the hosting comparison from system health, Help or Hosting and support. Configure MANAGED_HOSTING_URL with an approved HTTPS start page. Without a reviewed destination the prompt stays local. Opening the link does not upload data. Migration is a separate operator decision. Both editions share the core readiness and evidence workflows. Features, scoring calibration, integrations, support and who operates the service differ by edition.

| Area | Self-hosted | Ask the hosted team to confirm |
| --- | --- | --- |
| Backups | Schedule copies and rehearse recovery | Retention, recovery points and restore ownership |
| Upgrades | Review the lockfile, test and schedule maintenance | Maintenance windows and rollback handling |
| Sign-in | Maintain assignments and signing configuration | Supported connections and required directory permissions |
| Keys | Protect local volumes or manage KMS permissions | Key custody and access boundaries |
| Monitoring | Watch the health endpoint and latest successful probe | Alert routing and incident notification |
| Support | Own diagnosis and response | Paid support scope and response hours |
| Data location | Select infrastructure and backup regions | Storage region and transfer terms |

## Choose an operating model

If your team can run upgrades but has nobody assigned to test restores, name a recovery owner or confirm the managed service will perform and document a drill. Ask who will handle a failed restore before moving data.

## Archive format and import checks

A .cskx file contains three dot-separated parts. CSK1 identifies the version, followed by a base64 salt and authenticated ciphertext. Use the shared archive reader in selfhost/archive.mjs. Reject unknown versions, failed authentication and missing files. The payload holds a versioned readiness notice, records by kind and file bytes by object ID. The export limit is 32 MiB of records and raw files before encoding. Sessions, invites, directory accounts and wrapping keys stay behind.

For a supported transfer, agree on a secure intake channel and a separate passphrase channel with the receiving operator. Require an empty target, new tenant keys, a comparison of record counts and file hashes, and fresh identity configuration. Verify auditor and NDA access before cutover. Keep the source read-only until acceptance. If the comparison fails, discard the incomplete target and resume on the source.

## Prepare a migration

To prepare a move, pause writes and create an encrypted archive. Verify a [local restore](BACKUP_AND_DR.md), compare counts and audit recipient grants. No transfer to an external service is implemented or authorized. Do not send the bundle or passphrase during review.

After download, compare the displayed byte count and SHA-256 checksum with the file on disk. The checksum can detect transfer errors. Store the passphrase separately. Opening the configured link sends only the entry point and release version in the query. It does not upload the archive.

## Check the handoff

Administrators can download the encrypted file from System health, Hosting and support, or the backup, hardening, upgrade and runbook guides. If the intake link is unavailable, keep the file locally and use the comparison above.

Before a transfer, confirm the [archive format](ARCHIVE_FORMAT.md), region, retention period and rollback owner. Ask who notices a missed backup, who can restore it and when the last drill finished. For example, a team without overnight coverage can use the answers to decide whether it needs managed support.

## Decide who owns recovery

For example, a team with a tested restore procedure may keep backups in house. A team without on-call coverage should confirm who responds to a failed backup, how often restores are tested and where copies reside. Record those answers before transferring any archive. A hosting link carries only from and v.

## Before a handoff

For example, if your team can run upgrades but cannot cover overnight restores, ask who responds, what recovery time is agreed and how to request a restore test. Confirm the destination region and a return path for your data before sharing an archive. Opening the comparison sends no archive.
