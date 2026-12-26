# Get started

Give yourself a concrete finish line for the first session. A second person should be able to sign in with the expected permissions, find one control, explain its latest result and open the evidence behind it. Start with a small review you can finish today. Five recent access grants work well.

This walkthrough assumes your operator has brought up the instance and an administrator can open **Setup**. If you just want to look around, try **Sample workspace** when available. Its records are synthetic and read only. Choose **Leave sample** to return to sign-in or your live workspace. Open **Sample workspace** again to restart the tour. No sample data carries over.

## 1. Company

Enter **Company name**. Choose a name staff will recognize, especially if you run a separate training instance. Confirm the intended environment and domain with the operator before uploading anything. An administrator can return to Setup later.

Agree who owns the first review, who can approve policies and who will handle access problems. Record those responsibilities somewhere the team can reach even during a sign-in outage.

## 2. Sign-in

For a local trial, keep the local operator. For staff access, choose the **Sign-in provider** and protocol that match the operator's configuration. Okta, Google Workspace and Microsoft Entra ID are available. Match the callback shown in Setup exactly, including the scheme, host and path.

Changing the preview does not configure the provider. Have the operator apply the matching server settings through protected configuration and restart the API. Keep credentials and certificates out of review notes. The operator can check configuration from the repository root in the configured shell.

```sh
node selfhost/config-check.mjs
```

Use **Check identity settings**, then **Test sign-in**. The test opens a separate tab so you can keep the current session. If the test fails, compare app assignment, callback and group mapping before changing permissions. A successful login still needs a role check.

## 3. Directory

With directory sync enabled, provision a test identity and verify its expected access. Deactivate it and try a fresh request from the existing session. Check a new sign-in too. Record the time and outcome of each step. Investigate any surviving access before assigning the app more widely.

For first sign-in provisioning, restrict app assignment at the provider first. Test a user with the intended group and another without it. Confirm the default role is acceptable for the second case. A People entry used for reviews and an identity allowed to sign in serve different purposes.

## 4. Storage and keys

Confirm the displayed key provider with the operator. Select **Check evidence storage**. The check exercises sealed storage. If the object cannot be read back, stop before adding real files. Record the time and failing stage for the operator and repeat the check after repair.

Ask where the encrypted backup is kept and when the last restore was tested. A successful storage probe answers whether this instance can use its store now. Recovery after a loss needs a separate drill.

## 5. Cloud checks (optional)

Select **Run starter checks**. Pick one result and ask the source owner whether the scope is correct. A Passed result for one configured account says nothing about a second account left outside the connection.

Treat Failed as a finding to investigate, Error as an incomplete check and Not run as missing information. Some checks need a populated register first. See [Automated checks](automated-checks.md) for the conditions behind each result.

## 6. Starter program

Choose **Policy approvals required**. Two approvals need two different administrators. Leave **Add the Essentials set** checked to add 18 baseline controls mapped to 20 requirements and 10 draft policies. For an empty workspace, clear Essentials and skip the picker. **Pick frameworks to load** offers 22 compliance frameworks plus Essentials. Loading a framework saves its controls immediately. Returning to Setup preserves existing records. Configured integrations can add more controls. Assign owners and review the drafts before relying on them.

For a rehearsal, select **Include a practice audit with Essentials**. Choose a synthetic written attestation or a sealed CSV. After setup, add a test auditor in Audit Manager. Follow [Run your first audit sample](first-audit-sample.md) to inspect the draw without sending an invite. Practice evidence stays out of ordinary draws and coverage.

## 7. Admit staff

Before broad assignment, review the test results with the operator. Check the default role, provider-managed groups, sign-in and deactivation. Start with one colleague who can read the workspace and one who can maintain the control. Confirm each can perform the intended tasks with their own account.

Use **Audit Manager** for an assigned auditor and **Trust Center requests** for a restricted reader. Neither needs a general staff account to review the material you chose for them.

## 8. Finish

Select **Check and finish**. Open **Overview** and use the initial counts as a work list. An untested starter control is a good place to begin. Keep the baseline date so you can explain later movement in coverage.

![Overview dashboard with readiness and evidence information](../screenshots/overview-dashboard.png)

Press **Ctrl+K** or **Cmd+K** on macOS. Search for Approve access requests. Try backup as a second search to see how matching guides and workspace records appear together. Search results depend on your access.

![Command palette for finding records, pages and guides](../screenshots/command-palette.png)

**Finish one review**

1. In **Controls**, open **Approve access requests**. Assign an owner and read the test procedure. Select five recent grants from a documented population.
2. Compare each approval time with the grant time. Record exceptions even if someone fixed them later. Use **Record test** for the observed result.
3. Save a dated review sheet in **Evidence Vault** with the control selected. In **Control Crosswalk**, follow Access approval back to the control and check its evidence.
4. Ask the second reviewer to find the same file and explain the result. If the control failed, give the follow-up an owner and due date in **Remediation**.

**Answer a customer questionnaire**

Administrators and editors can open **Security Questionnaires** under **Vendor risk**. Choose one of four standard sets with 54 questions in total, or import a customer CSV. Review the matched controls and evidence before approving each answer. Only approved replies are exported. See [Answer a customer questionnaire](vendors-and-risks.md#answer-a-customer-questionnaire).

Return to Overview. If coverage differs from what you expected, check the mapping, test and attachment age in [Controls and evidence](controls-and-evidence.md). Keep that first example as the pattern for the next owner.
