# Written evidence

A reviewer watched an operator restore a backup, compared the restored transaction with the source and recorded the elapsed time. The application retained no printable report. A written attestation can preserve that observation if the auditor accepts it. Agree on the evidence format first. If the request calls for the original job log, keep looking for the log.

CISOKit gives you three useful ways to handle text. Pick one before you type sensitive details.

| What you have | What to save | What a sample can include |
| --- | --- | --- |
| A working note while you wait for a report | Description without an upload or confirmation | No evidence file. A separate mapping can produce a receipt |
| A first-hand observation accepted by the reviewer | Confirmed written attestation | A sealed copy of the statement and its identifying fields |
| An export or report | File upload | The selected version of the file |

Staff with access to the vault can read record descriptions. Keep credentials, customer identifiers and unrelated personnel details out of working notes too.

## Record a review

1. Open **Evidence Vault**. Give the record a title that identifies the activity and date, such as Payroll access review, December 18. Check that the title is safe for the assigned auditor to see even if you later request a missing upload.
2. Enter **Owner** and choose the **Control** you actually observed. Identify who performed the work and who checked it. If you are entering a colleague's account of events, attribute it and say what you verified yourself.
3. In **Description**, give the observation date and time zone, source, population, method, outcome and any exceptions. Distinguish the review date from a later correction. Include a stable reference to restricted supporting records when appropriate.
4. Read the entire record as an outside reviewer. Check **Seal the description as a written attestation** and select **Save record** without uploading a file.
5. Inspect **File versions**. In **Audit Manager**, expand **Eligible files** on a matching audit. Check for Written attestation, the expected title and version. If it is missing, compare the control, the save time and the audit cutoff before editing anything.

**A statement that survives a follow-up question**

"Access was reviewed and fixed" leaves the reader guessing how many accounts were checked and whether the fix was verified. Here is a worked example using fictional records.

On December 18 at 17:00 UTC, Finance compared all 12 enabled Payroll production accounts in export P18 with the approved roster and role list. Eleven matched. One transferred user still had payment release rights. Operations removed that grant under ticket R17. On December 19 at 09:00 UTC, Finance checked export P19 and confirmed that the user retained reporting access only. This review covered human accounts. Service identities are reviewed separately.

If the reviewer examined five of 12 accounts, say how the five were chosen and limit the conclusion to those five. If the operator has only promised a fix, replace the last verification sentence with the owner, due date and outstanding test. A clear open finding is more useful than an unsupported claim of closure.

Use this plain-text outline when collecting observations from a control owner.

```text
Observed on [date, time, zone] by [role].
System and environment [scope]. Excluded [items and reason].
Compared [source and reference] with [expected state].
Examined [count] of [population] using [selection method].
Found [result and exceptions]. Follow-up [owner, reference, due date].
Verified [method, date and result] or still awaiting [specific proof].
```

## What changes after saving?

CISOKit seals a JSON document containing the title, Owner, Description, Control identifier, editor and save time. It records a SHA-256 digest of those bytes. An assigned auditor can download the selected statement. The editor identity can be visible even if you used team names in the prose. Review all fields before the first save.

Changing the title, Owner, Description or Control on a confirmed statement creates a new sealed version. Saving those same four values again leaves the existing statement in place. When editing an attestation, keep the confirmation checked and a description present, or supply a file. Clearing the checkbox alone will not turn it back into an unsealed note.

**Correct an error without losing the history**

Suppose version 1 said 12 accounts and the reviewer later discovers a filtered row. Preserve the original export. Reconcile the extra account, explain the correction in the description and seal the revised statement. Check the new version and advise the audit lead which conclusion changed. A request already drawn against version 1 retains version 1.

Uploading a report on the same record replaces the current statement with a file. For locked statements, **Edit** and **Upload new version** preserve the sealed original. Bulk changes and deletion skip locked statements. Reassigning an unlocked statement seals the revised owner with the text.

If both the report and statement need to be independently selectable, save the report as a separate vault record and link both to the control. Recheck the population with the auditor because two records for one review can give that review two chances of selection.

A mapping receipt records a missing attachment. It omits the internal description and cannot stand in for a sealed observation. See [Run your first audit sample](first-audit-sample.md) for the two draw modes and pack verification.

For practice, include the practice audit with Essentials in **Setup**, choose the synthetic written attestation and add a test auditor in Audit Manager. Practice evidence stays outside regular draws and coverage. Check the selected version in that exercise before handling live review material.
