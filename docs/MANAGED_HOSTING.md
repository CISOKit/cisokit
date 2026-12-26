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

Use the [encrypted CSK1 archive](ARCHIVE_FORMAT.md) for Self-Hosted recovery. Keep its passphrase separate and verify a [local restore](BACKUP_AND_DR.md#restore-drill) before moving data.

## Prepare a migration

Pause writes and follow [Move from Self-Hosted to CISOKit Cloud](MIGRATE_TO_CLOUD.md). The migration ZIP contains unencrypted evidence. Protect the file, verify its checksum and review the import preview. Opening a hosting link does not upload the ZIP.

## Check the handoff

Compare record counts and file hashes. Verify staff sign-in, auditor assignments and guest access before cutover. Keep the source available for rollback until you have checked the destination.

## Decide who owns recovery

Agree on backup retention, recovery time and who responds to failed backups. Ask when the last restore drill finished and how to request another.

## Before a handoff

Confirm the destination region, transfer channel and a way to export your data. Record who can authorize the move and who can roll it back.
