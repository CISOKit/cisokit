# Search records and guides

Use Search to open a page, find a record or jump to a section of a guide. Viewers, editors and administrators can search the workspace.

## Try a search

1. Select Search or press Ctrl+K or Command+K. The slash key also works outside a form field.
2. Type `backup`. With the starter policies installed, look for Backup and recovery policy under Records and Backup and disaster recovery under Guides.
3. Use the arrow keys and Enter to open a result. Press Escape to close Search.

## Find a blocked audit

Search for **audit pack**. Open [Run your first audit sample](guides/first-audit-sample.md) for the steps or choose a record marked **Not ready to sample**. Check the suggested fix in Audit Manager. Search results also flag stale files and overdue vendor or risk reviews. These labels describe the result when you search.

## Narrow the results

Try `controls access` to find controls with a word starting with access in the title or owner. Record search combines word prefixes of at least two characters. The five most recent matches appear first. Add a more specific word if you need an older record.

You can find controls, evidence, mappings, crosswalk entries, policies, vendors, risks, actions, audits, auditor requests, assets, access reviews, people, Trust Center statements and integrations. Incoming Trust Center access requests stay out of the index. Search skips file contents, long descriptions, policy text and separate contact fields. Auditors can search their assigned requests and guides. An audit invite limits results to that audit. Guests can search guides only.

## Search by status

Try `failed controls` for a failed test or `critical vendors` for a supplier in the Critical tier. You can also search by policy review state or questionnaire status. Check the label beside the result before opening it.

## Find a guide

For example, try `vendors north` after adding a vendor called North Studio. Open the result to review the questionnaire. To find instructions instead, search for `questionnaire` and choose a guide. Search only opens results. It cannot save answers, approve a policy or start an export.

Open Help and choose a topic. Use the links under its title to jump to a section. Bookmark [Restore drill](BACKUP_AND_DR.md#restore-drill) for a recovery exercise. The guides ship with the app. If record search fails, you can still read them in the open tab.

## Before sign-in

Visitors can search bundled guides without a session. With the sample enabled, search for `crosswalk` on Help to open the read-only example. Set `PUBLIC_GUIDES=false` to hide guide navigation until sign-in. Guide text ships in the public SPA bundle. Keep private operating notes elsewhere. Record searches always require a signed-in session with access to those records.

## When a result is missing

Try a short title prefix such as `vendor`. If you can open the vendor but cannot find its contact address, search by title or owner. Contact fields are excluded. A guest who searches for backup can read the guide without seeing workspace policies. After a role change, sign in again and verify which records are available.

For a record result, select How this works to open the related guide. In the sample workspace, Search only returns guides. Leave the sample and sign in to search your own records.

## Find written evidence

Search for **attestation**. Staff see matching statements alongside the guide. Only record titles, types and other indexed fields are matched. A phrase inside a private description will not find that record. Try a title word instead. Auditors can search their assigned requests and guests can search guides.
