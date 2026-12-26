# Hosting and migration

Compare the responsibilities below before you move. If you configure `MANAGED_HOSTING_URL` with a valid HTTPS destination, hosting links add the entry point (`from`) and release (`v`) to the URL. Otherwise they open the local hosting page. Opening a link never uploads your workspace.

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

Pause writes and follow [Move from Self-Hosted to CISOKit Cloud](MIGRATE_TO_CLOUD.md). The migration ZIP contains confidential records and unencrypted evidence. Keep it private, compare its SHA-256 with the checksum saved at export and review the import preview before confirming. Delete the ZIP when you finish.

## Check the handoff

Compare counts by record kind and check file hashes. Some items stay in the Cloud import store. The roster creates no accounts and source approvals grant no Cloud permissions. Reconnect sign-in, issue fresh access links and verify staff, auditor and guest access before cutover. Keep the source available for rollback until you have checked the destination.

## Decide who owns recovery

Agree on backup retention, recovery time and who responds to failed backups. Ask when the last restore drill finished and how to request another.

## Before a handoff

Confirm the destination region, transfer channel and a way to export your data. Record who can authorize the move and who can roll it back.
