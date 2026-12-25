# Move from Self-Hosted to CISOKit Cloud

Keep your Self-Hosted instance and a verified backup until you have checked your Cloud workspace. Pause writes during export so records and files stay consistent.

## 1. Export from Self-Hosted

As an admin, open **System health** and choose **Export for CISOKit Cloud** under **Backups and upgrades**. Save `cisokit-migration-YYYYMMDD.zip` and its SHA-256 separately.

You can also run `./cisokit-export` or, on Windows, `.\cisokit-export.ps1` from the installation directory with Docker Compose running. Upgrade the API image first. The CLI may run local database migrations or index backfills. It prints the checksum and counts and won't overwrite an existing file. Use `--out PATH`, `--env PATH` or `--compose-file PATH` to change the output, environment file or Compose file.

The ZIP contains confidential records and **unencrypted evidence**. Free text and files can include secrets. Store and transfer it securely, then delete it when finished. Compare the result of `sha256sum FILE.zip` or `Get-FileHash FILE.zip -Algorithm SHA256` with your trusted checksum. Checksums are not signatures. The limit is 32 MiB and 4096 ZIP entries.

## 2. Open your Cloud workspace

Sign in as the destination organization's owner or admin. Open **Team & Seats** and select **Import from Self-Hosted** (`/account/import-self-hosted`). Check that you're in the right workspace.

## 3. Review and import

Choose the ZIP and select **Preview**. Check the SHA-256 and counts for each kind. Preview makes no changes. Select **Confirm import** and review the results.

You can import again from the same instance. Unchanged records are skipped. Source changes update records only while their Cloud copies are untouched. Cloud edits and deletions are reported as conflicts and never overwritten. Compare conflicts with the original before deciding what to keep. Copies with the same tenant identifier share an import identity.

## What moves

Cloud keeps the complete records in an owner and admin import store. Where the required details are available, it also creates draft policies, risks, remediation actions, pending exceptions and vendors with an explicit valid domain. Review these entries before using them. Source approvals and assignments do not grant permissions in Cloud.

**Stored** counts records kept only in the import store. These include controls and crosswalks, evidence files and mappings, versions, history, audits, frameworks, settings, events, the directory roster and all other records without a safe module match. The roster creates no accounts or invitations. Plan to reconnect integrations and identity providers and issue new access links separately.
