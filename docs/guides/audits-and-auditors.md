# Audits and auditors

Treat the first audit as a handoff. Your team knows what "Q4 access" means. An outside reviewer needs a system, population, date range and test they can repeat. Write those down before drawing anything. The most expensive mistake here is sending a correct sample of the wrong population.

## Before you start

Ask the reviewer to confirm the assignment and mailbox through an established channel. Use one control for the first exercise. Here is a scope note you can adapt.

Payroll production, October 1 through December 31 UTC. Review owner approval before each human access grant. Include direct and group-based grants. Emergency access is tested separately. The population consists of dated grant review files. The auditor will inspect individual transactions within the selected files.

Agree on the unit of selection. If the auditor expects 25 individual grants and you have one spreadsheet of 500 grants, the vault has one selectable record. Settle how to sample the rows before issuing an invitation.

In **Control Crosswalk**, locate the requirement, follow its mapped control and read the procedure. Check for any other control with a similar name. A requirement can have several supporting activities while the audit selects one control.

![Crosswalk and auditor drawer showing the path from a requirement to review work](../screenshots/crosswalk-auditor-drawer.png)

## Prepare an audit

1. As an administrator, open **Audit Manager** and select **New audit**. Enter a specific **Title**, **Auditor email**, **Scope** and **Control**. Choose **Frequency** based on how often the activity runs. Set **Due date** for the handoff and both period dates for the evidence cutoff. Select **Save record**.
2. Upload the review file in **Evidence Vault** or link an existing file through **Evidence Mapping**. Expand the audit and read **Audit readiness**. Compare the test result, active exceptions, open requests and files expiring during the period. A file can be eligible while the test itself has failed.
3. Read **Eligible files** line by line. Compare titles, forms and versions with the agreed inventory. Resolve unexpected inclusions and explain exclusions. Select **Draw a reproducible sample** once and compare the recorded selection with the requests in **Auditor Portal**.
4. In Audit Manager, select Invite the auditor. Share the link privately. It grants access to this audit for 45 days. A second audit for the same address requires its own link.
5. Under Issued invitations, find the audit and address. Select Revoke access to end access on the next request. Trust Center invitations have a separate list on Trust Center requests.

**Answer a request without widening access**

Open the request in Auditor Portal. Check **Due date**, **Status**, **Evidence request**, **Sample** and **Method**. A **Download mapping receipt** link means you have a record of missing evidence. **Download sealed evidence** opens the selected artifact. Resolve the difference before telling the auditor the file is ready.

When responding as an editor or administrator, **Link control**, **Link evidence** and **Upload evidence** can add references to the draft. Read the entire **Response** before selecting **Send response**. The auditor sees the titles and staff links. Those links grant no extra file access and the original sample stays fixed.

A useful response might read, "In the December review, row 3 shows approval 23 minutes after the grant. The owner confirmed the exception. We changed the workflow on January 4 and tested five later grants on January 8." Keep customer names, invitation links and private ticket text out of the reply.

## Review assigned requests

Check the engagement, period and scope in **Auditor Portal**. **Needs my review** shows submitted responses awaiting a decision. **Submitted** includes responses even when the audit is closed. **Open** means staff have yet to respond. Choose **All** to include open, returned and accepted requests. Search by title, sample or hash. Use **Previous** and **Next** or the left and right arrow keys to move through the results.

**Preview as text** shows the beginning of a UTF-8 file. Download binary files for inspection. Compare the downloaded file with the recorded SHA-256 when available. A mapping receipt documents missing evidence. Use **Accept evidence** for eligible files or enter what needs to change and select **Return with reason**. The next pending response opens within your results. **Add comment** shares a message without changing status.

**Download PBC CSV** and **Print PBC summary** cover all assigned requests in the selected engagement, regardless of filters. They omit discussion and response text.

## What good looks like

Only linked files within the cutoff appear in the sample. Administrators can download the audit pack and compare the SHA-256 of each decoded file with its manifest entry. Auditors can read assigned requests and download their selected files. Protect downloaded CSV files and printouts.

**Decide what to hand over**

**Download audit pack** produces an audit.json file. It includes the audit, its requests and samples, attached objects and the workspace's currently approved policies. Review those policy texts before any external transfer. The assigned portal view is narrower. Use it when a reviewer only needs their requests and selected files.

The pack stores attachment bytes as Base64. Anyone holding the download can decode them. Protect it in transit and at rest, limit access and agree a disposal date. Multiple requests can reference one object, so compare request object IDs with the manifest before assuming a file is missing. The server limits distinct downloaded attachment bytes to 32 MiB per pack. If you hit that limit, agree on a narrower handoff with the audit lead.

Use [Run your first audit sample](first-audit-sample.md) to verify the downloaded bytes and repeat the selection. Preserve the original pack with the date it was generated. A later download may include newer responses or different approved policies.

## Select evidence for a period

Enter both dates or leave both blank. A sample for a period ending December 31 uses the latest upload through that day in UTC. A January replacement stays out of that pack. The request keeps its selected file. Create another audit if the period changes after requests exist.

Period start describes the review window. An older upload can still be the latest available at the end cutoff. Open the artifact and confirm which activity dates it covers. A January upload describing December work needs an explicit late-evidence discussion with the reviewer.

At closeout, reconcile unanswered requests with the auditor, record remaining findings and owners, then revoke the invitation. Check the audit title as well as the address. Revoke any other active links for the same engagement. Revocation prevents subsequent access through those links and leaves previously downloaded copies with their recipients.
