# Controls and evidence

Start with a question an auditor could repeat. For five recent payroll grants, did the system owner approve access before the grant took effect? You will need a procedure, a result and a dated artifact. Keep those three pieces together so another reviewer can reach the same conclusion.

## Before you start

Open **Controls** and find **Approve access requests** if you used Essentials. Check **Owner**, **Test procedure** and **Cadence days**. The starter procedure calls for five grants. Write down the source population, the selection rule and which time zone the approval and grant timestamps use. Agree what counts as approval before seeing the results.

![Control playbook drawer with the test and evidence actions](../screenshots/control-playbook-drawer.png)

Open the control row to use the playbook. Editors and administrators can use **Record test**, **Upload evidence** and **Create task**. For a manual test, compare the grant log with the approvals. A ticket created before access was granted may still have been approved afterward. Compare the decision timestamp itself.

| Grant | Approval UTC | Effective UTC | Finding |
| --- | --- | --- | --- |
| G01 | 09:03 | 09:17 | Approved first |
| G02 | 10:42 | 10:19 | Granted 23 minutes early |
| G03 to G05 | See review sheet | See review sheet | Approved first |

In this exercise, record a failed result and preserve all five rows. Keep a reference to the approval source and the original extract. A clean screenshot of four successful rows would leave out the only case the owner needs to investigate.

## Map evidence once

1. In **Evidence Vault**, select **Browse files** or drop files, up to 4 MB each. For one file, review the title, owner, primary control and description, then select **Save record**. For several files, optionally set a batch owner and control, use **Override batch settings** for exceptions, then select **Upload queued files**. Each filename becomes a title. Check the result beside each file. Use **Requeue failed uploads** to retry without sending saved files again. A failed file does not stop the others.
2. For a second control, open **Evidence Mapping**, choose **Evidence** and **Control**, and write a **Rationale**. Save the link. The second reviewer should know exactly which page, worksheet or rows to inspect.
3. In **Control Crosswalk**, connect each control to its **Requirement**. Explain why the procedure addresses that outcome. Return to **Overview** to inspect coverage and freshness.

A useful rationale reads, "Worksheet Grants, rows 2 to 6, pairs each owner decision with the effective time. Row 3 is the late approval under investigation." If the same workbook also contains the quarterly roster reconciliation, map that worksheet to **Review access each quarter**. Five grant approvals alone cannot demonstrate a review of all current accounts.

A description without an attachment can help organize the work. To use an observation as evidence, follow [Written evidence](written-evidence.md). Saving a mapping for an empty record can seal a receipt for follow-up. That receipt cannot satisfy the control.

## What good looks like

A single file can support several requirements. A link alone cannot prove a pass. Evidence Vault shows the earliest expiry across mapped controls. Editing a description leaves the upload date unchanged. Replace stale attachments before closing their actions in Remediation.

**Work out which deadline matters**

Suppose two controls share an upload. One has a 30-day cadence and the other 90 days. The vault uses 30 days to warn the owner. After 75 percent of that interval the file enters Due soon. Once the interval has passed it becomes Stale. At day 31, that same file can still be current for the 90-day control because coverage evaluates each control on its own cadence.

Check the underlying activity date too. Uploading an old report today gives it a recent upload time. It cannot show that this quarter's work happened. The review marks in the vault apply to this version in this browser tab only. Use the saved test and evidence for the audit trail.

## Check a framework reference

Open Control Crosswalk and choose a library in Crosswalk view. For example, select SOC 2 and find CC6.1. Follow the linked access approval control and check its latest test and evidence date. Use **Search crosswalk** to narrow the view and clear the search before comparing totals. The library contains selected examples. Return to CISOKit baseline for the full internal list. A covered example does not establish compliance with a whole standard.

## Review a failed test

Open Control details to inspect the last ten automated results and linked files. Compare the failure with the last passing run. Check **Remediation** for an existing investigation before creating another. Assign an owner to resolve the cause and someone to verify the next grant independently.

If the business needs a temporary exception, an administrator can enter **Reason** and **Expires**, then select **Approve exception**. Include the affected system, interim check and who will reassess it. An active exception gives partial coverage for an unmet requirement. It never turns a failed test into a pass.

## Maintain the vault

Select **Edit** to change the title, description, owner, tags, primary control or additional controls. Set **Cadence days** to require an earlier refresh. The earliest applicable deadline wins. Use **Upload new version** to replace an attachment. Open **File versions** to compare dates and digests.

An accepted item or one locked by a closed audit keeps its sealed history. Editing it creates a new version. Editing file metadata alone does not restart the freshness clock.

Use **Delete** on one row or filter the list and select the visible rows. Confirm **Reassign owner**, **Link to control** or **Delete** and check the counts. These actions skip locked items. Deleting a draft removes it and its links from the vault. Encrypted history and audit records remain.

For G02, find out how the operator bypassed the approval sequence. After the workflow changes, retest a new set of grants and keep the failed sample alongside the retest. If an auditor asks for the original period, show both dates. A later pass helps establish recovery while the earlier failure remains part of the period record.
