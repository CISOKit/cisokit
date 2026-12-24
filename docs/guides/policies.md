# Policy versions and approvals

An auditor asks which recovery policy applied when the team ran its September exercise. Today's approved text says quarterly. The September version said annually. To answer well, you need the wording in force at the time, the approval trail and a separate record of what the team actually did.

## Before you start

Pick one change you can test. For example, Operations wants to move from an annual restore exercise to a quarterly one. Ask the service owner which backups are in scope, where a restore can safely run, how long recovery may take and who reviews a failure. Get agreement before you promise a schedule in writing.

In **Setup**, check **Policy approvals required**. The choices are 1 and 2. Line up a writer and enough administrators to cover the review. A signed-in identity provider user who edited the version cannot approve their own work. The local operator has an exception for self-approval and can count once. Two approvals still require two different administrators. For a two-person review, plan for a writer plus two independent reviewers.

Check the roster in **People** before asking for acknowledgements. Compare Email with the address each reader signs in under. Check recent hires, transfers and departures. A reminder list built from old addresses will send you looking for the wrong people.

## Review a policy

1. Open **Policies**. If you added Essentials, start with the relevant draft. Read the entire starter text with the owner and remove any promises your team cannot perform.
2. Set **Owner**, enter **Policy text**, choose Draft in **Review state** and select **Save record**. Give the policy a stable title. Changing the title or text creates a new version, even for a spelling correction.
3. Read the saved version back. When the writer is ready, set Review state to In review and save. Give reviewers the title and version number so they can spot an intervening edit.
4. Expand **Version history and approvals**. Compare added and removed lines with the previous version. Open **Full text** when available, especially if the comparison is too long to display. Look at the surrounding paragraphs for conflicting deadlines.
5. Each administrator reviews the same saved version, chooses Approved and saves without editing the title or text. With two approvals required, check the first approval in history and have the second administrator reopen the record before acting. Confirm the final state is Approved.
6. Ask readers to open the approved policy, read it and select **Acknowledge this version**. Record your communication deadline separately so the person following up knows when to escalate.

**A clause you can test**

Once each calendar quarter, Operations restores one production database backup into an isolated test environment. The service owner checks the restored data against a known transaction and records elapsed time, backup date and result. Operations opens a remediation item for a failed restore and repeats the exercise after repair.

Read that as the person collecting evidence. A successful backup job tells you that a backup ran. To test this clause, ask for the restore log, the transaction check and the owner's review. If the organization has a recovery time target, include the agreed target and how to start and stop the clock. Avoid inventing one during approval.

**When a reviewer asks for changes**

Return the policy to Draft. That clears approvals. Edit the wording, save and check the version before submitting again. An administrator cannot make a text change and approve it in the same save. If approval fails, check the prior state, the saved text, the editor's identity and whether this reviewer has already approved.

Keep a short explanation of the change in the review papers. For example, "Version 3 adds a restore each quarter beginning in October. September was assessed against version 2." An approval date alone may leave the effective date unclear. Spell out any transition in the policy itself.

## What good looks like

Open **Acknowledgement status** on the approved record when the People list is available. Check Acknowledged, Pending and Departed. The view compares the actor for this policy version with each person's email, ignoring case. People marked Left appear under Departed. An acknowledgement of version 2 does not satisfy version 3.

Select the acknowledgement count in the list to see pending readers. Use **Copy emails** for a short follow-up or **Download CSV** for a restricted tracking sheet. A person without an address can appear in the pending list while being absent from the copied addresses. Reconcile the list before contacting anyone. Protect the CSV as personnel data.

For a dry run, take five people. One has left, three acknowledged the current version and one acknowledged only the previous version. Expect three acknowledged, one pending and one departed. If the totals differ, compare the email and version on each side before asking anyone to repeat the step.

**Assemble the review record**

Keep the approved version, approval dates and actors, the population used for acknowledgement and any outstanding follow-up together. Add the dated restore evidence to [Controls and evidence](controls-and-evidence.md). For a historical audit, preserve the relevant version at review time. A newly downloaded [audit pack](audits-and-auditors.md) collects currently approved policies, so it may contain different wording later.

Close the review by asking someone outside the drafting group to find the applicable version and the result of one exercise. If they can identify the promise, the approvers, who still needs to read it and whether the exercise succeeded, the next audit conversation will be short.
