# Trust Center

A customer asks how you review access and wants to see the last review. Split that into two decisions. You might publish the review frequency, share a summary under confidentiality and keep the account list inside the company. Decide which question each statement answers before choosing an audience.

## Before you start

Ask an administrator to review the wording and intended audience. Start with a private statement.

## Share a statement

Draft two records in **Trust Center**. In **Statement**, write the public claim in plain language, for example, "Each quarter, system owners review human access to production payroll." In the second record, describe the latest review date, population and follow-up without naming employees. Keep both Private while the system owner checks the facts.

| Audience | Use it for | Check before saving |
| --- | --- | --- |
| Private | Draft or internal wording | Remove secrets even from the draft |
| Public | A claim any visitor may read | Review title, statement and linked test together |
| NDA approved | A restricted summary | Check Readers and the intended recipient |

For a single customer contact choose **Named reader** and enter the exact **Approved email**, such as reviewer@example.org. **Every approved reader** broadens eligibility. Use it only for material suitable for that whole group. A named statement with an empty address cannot be read by a guest.

1. For example, choose Public for a statement about scheduled access reviews. Optionally bind a control to share its test state and date. Select Save record.
2. Open Public Trust Center while signed out. Confirm the NDA separately before approving restricted access.

## Read the area summary

Only controls linked to public statements contribute. An area needs attention if a linked check failed or went stale. Otherwise, an untested control makes the area Not monitored. Passing means every included control has a current passing result. Last checked is the newest check date in the area.

**Check what a customer can infer**

Suppose one linked check passed today and another went stale last week. The area can show today's date and still need attention. Inspect each linked control before explaining the result. A test for completed review decisions cannot establish that every rejected grant has been removed. Narrow the claim or collect the missing proof.

![Trust Center and Weekly Owner Digest views](../screenshots/trust-center-owner-digest.png)

Use the **Weekly Owner Digest** internally to find who can investigate a failed check or aging evidence. Keep the digest with the review team. Its work list can expose owners and unrelated issues that were never approved for customer disclosure.

## What good looks like

Only intended public statements appear. An unbound statement shares no test data. A named NDA reader with a blank address cannot see the statement.

## Review restricted access

Verify the requesting mailbox independently. In Trust Center requests, add exact email or administrator-approved domain rules for known customers. Company matches require manual review. Manual rules take priority. Preapproval never returns a link to the public form. An administrator selects the statements and a term of 30 or 90 days, then shares the link privately with the verified recipient. Revoke a rule to stop access through its linked invites.

**Work a request from receipt to expiry**

Open **Trust Center requests** and compare the reason and requested documents with the verified business need.

1. Read the rule match and, if configured, the CRM check label. Customer, Qualified prospect, No match or Unavailable are possible outcomes. A rule or CRM match cannot establish who controls the mailbox.
2. Inspect every checked statement. Eligible statements start selected. Clear everything outside the request. If none appear, check the audience and named address on the restricted statement first.
3. Select **Approve for 30 days** or **Approve for 90 days**. Pick the shortest term that covers the review. Copy the link once and deliver it privately to the verified mailbox. Select **Deny** to close the request without access.
4. To end access later, select **Revoke access** on the active invite or **Revoke approved request** on the request. To retire an entire rule, select Revoke rule and linked access on the rule.

Two administrators deciding the same request cannot both succeed. The second sees that the request was already reviewed.

Guests must acknowledge confidentiality before opening restricted statements. Access checks apply to each view and download. New statements stay outside existing invites. An invite issued before document scopes were introduced must be replaced. Review the recorded events for the actor, time and statement ID.

**Test a narrow grant**

With synthetic statements and a controlled test mailbox, approve one of two eligible statements. Use a separate browser session to exercise the guest flow. Confirm the approved statement opens after acknowledgement and the excluded one stays absent. Add a third statement and check that it remains outside the original grant. Revoke the test invite, then try a fresh view and download.

Keep the request, selected titles, decision time, expiry and revocation evidence in your review notes. Never paste the invitation link into a ticket. If a link reaches the wrong person, revoke it immediately, inspect the recorded activity and follow your disclosure process. Revocation cannot retrieve a copy already downloaded.

## Optional CRM review

Leave TRUST_CRM_URL empty for local review. If enabled, a lookup shares the requester domain with the configured service. Put TRUST_CRM_TOKEN only in protected configuration. For salesforce, supply the HTTPS instance origin and an exact TRUST_QUALIFIED_STAGE. The adapter checks opportunities by account website. A won opportunity indicates a historical customer relationship. Confirm current status separately. For webhook, use a fixed HTTPS endpoint accepting a JSON domain and returning a match of Customer or Qualified prospect. An unavailable lookup leaves the decision with the administrator.
