# Access and people

A payroll review starts with two lists. People tells you whom the business expects to see. Payroll tells you who can actually get in. Keep both lists until you can explain every difference. The account you most want to find may belong to someone who left six months ago and never appears in the campaign.

## Before you start

Agree on a cutoff with the system owner. For this exercise, use Payroll production at 17:00 UTC on December 18. Ask for an account export that includes disabled accounts, assigned roles, local administrators and accounts used by integrations. Record the filters, time zone and total count. If the owner can only export one role at a time, keep each report and reconcile overlapping accounts.

1. In **Assets**, check the system's **Owner**, **Location** and **Status**. Identify who can confirm business need and who can actually remove a grant. Those may be different people.
2. In **People**, check **Email**, **Team** and **Status** against the roster for the cutoff. Use the address that identifies the person. Keep an alias-to-account lookup in your restricted working papers if the application uses different identifiers.
3. Resolve blank addresses and duplicates before starting. The campaign skips missing emails and people marked Left, Inactive or Departed, regardless of case. A blank status does not exclude a person. Use Left consistently for departures so the policy acknowledgement view also groups them correctly.
4. Ask the owner how contractors, shared logins, service accounts and emergency access are tracked. Give each an accountable human reviewer. Keep their review alongside the campaign even if they have no People entry.

Changing a People record is bookkeeping. For a real departure, follow your identity and application removal procedures immediately. Check existing sessions and local sign-in paths separately.

## Review access

An administrator opens **Access reviews**, selects **Start a review campaign**, enters Payroll production in **System to review** and selects **Start review**. Reload the list and compare the number created with your expected roster.

The campaign creates Pending entries with an empty Reviewer. It compares email addresses without regard to case and skips accounts that already have a pending or undecided entry for that exact system name. Keep the spelling stable. Payroll and Payroll production can produce separate work. Running the campaign again after decisions have been made can create new entries for those accounts.

Use a small reconciliation before you divide up the queue. Suppose you have 12 active people and 11 enabled payroll accounts. Ten people match one account each. That leaves two people with no account and one account with no match. A difference of one in the totals hid three cases.

| Finding | Ask the owner | Keep with the review |
| --- | --- | --- |
| Matched user | Does the role still fit the current job? | Role, business reason and decision |
| Person only | Is access unnecessary, disabled or under an alias? | Search performed and confirmed absence |
| Account only | Is this a former worker, service or alternate login? | Sponsor, last use and removal or retention decision |
| Extra privilege | Can the user keep basic access without this role? | Exact grant to remove and remaining rights |

For each entry, check **Account** and **System**, fill **Reviewer**, choose a **Decision** and select **Save record**. Use Approved for access the owner can justify. Use Rejected when access should be removed. Leave an unresolved decision Pending and assign someone to investigate. The choices do not include a separate no-account outcome. Document confirmed absences in the reconciliation and agree how to handle them with the review lead before signing off.

**Follow a rejection through to removal**

A change to Rejected opens an item in **Remediation**. It starts Open, takes its Owner from Reviewer and gets a due date seven days out. Check the assignment right away. An urgent privileged account may need containment today.

For example, a transferred employee needs payroll reporting but can still release payments. Give the operator the exact role to remove. Obtain a fresh role listing, check inherited access through groups and confirm that reporting still works. Keep the original rejection and the follow-up together. Saving the rejection again while it remains Rejected does not create another task.

## What good looks like

Use this handoff note in your working papers. Replace the example numbers with reconciled totals and reference the restricted source files instead of copying the full roster into the note.

Payroll production, December 18, 17:00 UTC. Compared 12 active people with 11 enabled accounts. Ten matched, two had no login and one was a scheduled export service. Finance confirmed the service owner. One matched user retained payment release rights after transfer. Operations removed the grant on December 19. A second reviewer checked direct and inherited roles against export R2.

Save the approved review artifact in [Evidence Vault](controls-and-evidence.md) and link it to the control you tested. Include the original population, exceptions and verification dates in the review package. Limit personal data to what the reviewer needs.

The automated access review check looks for decisions. A completed decision can coexist with an open removal task. Before you report completion, check pending entries, unmatched accounts and open tasks separately. If the audit asks for the state on December 18, disclose the outstanding grant on that date even though it was removed the next day.
