# Vendors and risks

A storage supplier says it tests recovery every quarter. Your contract renews next week and nobody has seen a restore report. Use the questionnaire to establish what the supplier can demonstrate, then record the business decision separately so the renewal deadline cannot make the open question disappear.

## Before you start

Identify the supplier owner and review date. For example, ask a storage provider when it last tested recovery.

## Answer a customer questionnaire

1. As an administrator or editor, open **Security Questionnaires** in **Vendor risk** or follow the link from the Trust Center. Choose a question set or upload a UTF-8 CSV up to 1 MiB with a **Question** column. **Code** and **Domain** are optional. Use up to 5,000 questions, 32 columns and 4,096 characters per cell.
2. Select **Generate templated drafts**. Each run starts with drafts and leaves earlier approvals in their saved run. Compare each reply with the linked control status, approved policies and current Evidence Vault records. A gap means the search found no matching current control or evidence. A policy alone cannot fill a gap. Investigate before answering.
3. Edit the text, select **Save draft**, then **Approve reply**. Approval records your session identity and the time. Saving another edit clears that approval. **Export approved CSV** and **Export approved Markdown** include only signed-off replies.

Optional polishing is off by default. Set QUESTIONNAIRE_LLM_URL to a trusted HTTP or HTTPS chat completions endpoint and optionally set QUESTIONNAIRE_LLM_MODEL. For drafts with matched controls, use **Polish draft with configured model** before manual edits. It sends only recognized question and control topics plus control statuses. Check the result before approval. If the request fails or takes more than 20 seconds, the reply returns to the original template and stays in draft.

## Review a vendor

1. In **Vendor risk**, enter the supplier title, **Owner**, **Contact email**, **Tier** and **Review date**. Select **Save record**, then **Start questionnaire**. Open the current round, select **Download questionnaire** and share the CSV through an approved channel.
2. Import the returned Question and Answer columns. Check unmatched questions, link evidence and save the round. Accept each answer only after reviewing it, then record a decision.

**Reconcile a returned CSV**

Keep the original response. Use **Import answers** with a CSV under 1 MiB containing unique questions and the Question and Answer columns. Ask the supplier to keep the exported questions intact. Read the imported and unmatched counts before selecting **Save answers and review**. If only nine answers match, compare the tenth row with the outgoing file. A rewritten question may change the meaning of the answer. Get clarification before transferring it to the original wording.

Read the evidence for scope as well as date. A report on the supplier's office file server says little about the hosted service you buy. Check the product, region, test environment, backup age, elapsed time and failures. Keep any report in a restricted location appropriate to the supplier agreement.

## Ask for more evidence

If a supplier confirms a restore test without attaching the report, select Follow up and add a reviewer comment such as "Please attach the most recent restore report." Save the round. After the report arrives, link the file from Evidence Vault and review the answer before accepting it.

## What good looks like

Partial replies stay Sent. Ten answers move the round to Responded. Reviewed requires acceptance of every answer and a decision. Starting another round preserves previous answers.

## Track a risk

For a missing restore test, record likelihood, impact, owner and response in Risk register. Assign a due date in Remediation. Reassess residual risk after testing the fix. The matrix uses illustrative calibration.

Write the scenario so a successor can reassess it. For example, "If the supplier cannot restore the production archive within eight hours, Finance may miss the settlement deadline." Keep the contract reference, assumptions and basis for each rating with the assessment. Use **Mitigating controls** to identify the safeguards you intend to test.

Choose the response that reflects the funded decision.

| Response | Use it when | What CISOKit does |
| --- | --- | --- |
| Mitigate | You will change something to lower the risk | Saving a treatment creates a linked remediation action |
| Accept | You will live with the risk until a date | An administrator must approve the saved revision. It expires after the review date |
| Transfer | Another party carries the risk, such as an insurer or supplier | Records the response and treatment for review |
| Avoid | You will stop the activity that causes the risk | Records the response and treatment for review |

## Read the risk matrix

Likelihood and impact each use five levels, from Very Low (1) to Very High (5). The illustrative score is likelihood times impact, from 1 to 25. Scores of 20 and above show as Critical, 12 to 19 as High, 6 to 11 as Medium and below 6 as Low. These bands help you rank risks. They are not a loss estimate.

Use Inherent risk to see every risk before treatment. Use Residual risk to see only risks with both residual levels entered. The page reports how many risks are still unassessed. Select a populated cell to list its risks.

![Risk heatmap with the selected cell expanded to its risks](../screenshots/risk-heatmap-drilldown.png)

Try this in a test register. Set likelihood to 4 and impact to 5 for a score of 20. After witnessing a successful restore, the owner judges likelihood to be 2. An outage would still disrupt settlement, so impact stays at 5. Enter both residual levels and look for the risk at 10 in the residual view. Record why the test changed the first judgment and why the second stayed the same. If a risk disappears from the matrix, check for a missing residual value before reporting a reduction.

Each risk shows its linked treatment actions as a plan of action and milestones (POAM), with the number still open, each owner and due date. Open an action from the risk to update it.

## Schedule the next review

Enter the next review date or leave it blank to use the default interval after a completed questionnaire review. The default intervals are 180 days for Critical, 365 for High or Medium and 730 for Low. An overdue review opens one action per review date. Only an administrator can publish a vendor title as a subprocessor. Check that the title is suitable for public display first.

For a risk with a Mitigate response, enter a concrete treatment such as requiring a second reviewer. Saving the risk creates a linked remediation action.

At renewal, select **Start another round** and compare the new report with the prior answer. Look for changes in service scope, subcontractors and recovery targets. If the supplier missed a promised test, reopen the business decision with the risk owner even if all ten questionnaire fields contain text.

## Review an acceptance

Choose Accept and record the owner, the reason in Treatment and the last day of acceptance in Review date. An administrator opens the saved record and selects Approve risk acceptance. A change to the record requires another approval. Acceptance expires at the end of the review date in UTC. Search for the risk title to see an expired decision.

For mitigation, enter both residual levels after verifying the change. Compare the inherent and residual matrices. Follow the linked action to close it when the work is complete. A lower score alone leaves the action open.
