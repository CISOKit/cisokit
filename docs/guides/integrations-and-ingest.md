# Integrations and ingest

A team reports that every repository requires review. The connected reader checks two repositories and both pass. Your inventory lists three. Before you collect another screenshot, find out who owns the third repository and whether it ships production code. That difference in scope will matter more to an auditor than the green result.

## Before you start

Open **Integrations** and record the **Owner**, **System** and **Review date** for each source. Treat this as the register of accountable people. A saved row cannot supply credentials or activate a reader. Your operator configures the API and worker through their protected environment.

Agree on three things with the source owner.

1. List the organization, accounts, regions, repositories or directory domain covered. Keep an independent inventory so you can spot omissions.
2. Identify what the reader must observe and how the owner can verify it directly. Use dedicated read-only access. Keep tokens, raw provider responses and screenshots of configuration values out of the register.
3. Decide what to collect manually when a source is unavailable. Set a review date for the gap and name the person who will rerun the check.

For a one-off report, use **Evidence Vault** and select its control. A supplier response CSV belongs in the questionnaire's **Import answers** flow. For a recurring automated test, configure the corresponding reader. These paths produce different records. Uploading a CSV will not update a collector result.

## Check a connection

1. Ask the operator to confirm the intended settings reached both the API and the worker. A manual run uses the API's environment. Scheduled collection uses the worker's environment.
2. As an administrator, open **System health** and select **Run checks now**. Find the check by its label. Compare the result and count with the source owner's expectation. Some checks report organization-wide settings and others report repository counts.
3. Open **Controls** and locate the corresponding test. If the connection was added after onboarding, return to **Setup**, include Essentials again and select **Check and finish** to add the available starter bindings. Review the selected options before saving. Starter controls have stable IDs, so an existing starter record keeps its edits.
4. Check the next scheduled result. The worker waits a minute between collection cycles. Identical results can keep their previous timestamps. If manual and scheduled results disagree, compare the running configurations and source scope before rerunning repeatedly.

## What good looks like

Keep a short acceptance note. For example, "Engineering confirmed two in-scope repositories in the pilot organization on December 18. The review check reported one of two needing review. The source owner confirmed one default branch had no required approvals. The release repository is tracked separately pending onboarding."

Results use counts and fixed messages. Look up individual failures at the source with the authorized owner. A missing permission may produce Error even when other checks on that provider pass. **Not run** can mean no connection or an empty source register. Neither result supports a passing conclusion.

## Optional code hosting checks

Have the operator set `GITHUB_ORG`, `GITHUB_REPOS` and `GITHUB_TOKEN` in protected configuration. Supply up to 20 comma-separated repository names, without organization prefixes or URLs. A synthetic list might be `billing-api,release-tools`. Check the expected request volume against the provider budget before enabling the scheduled reader.

| Check | What the reader examines | Follow-up |
| --- | --- | --- |
| Organization MFA | Organization two-factor requirement | Confirm you selected the intended organization |
| Review | At least one required approval on each default branch | Inspect protection for the current default branch |
| Secret scanning | Whether the repository reports scanning enabled | Check visibility of the setting if the read errors |
| Dependency alerts | Whether alerts are enabled | Review actual unresolved alerts separately |

A passing review setting today cannot prove that a particular change was reviewed last month. For that claim, preserve the pull request decision and merge timestamps. If a repository moves or changes its default branch, review the scope again.

## Check coverage

Compare the [automated check catalog](automated-checks.md) with the controls you expect to test. Check **Control Crosswalk** for the requirement and follow it back to the procedure. A configured reader can run before any control is bound to it. A bound test still needs appropriate current evidence for coverage.

**Directory and cloud boundaries**

Okta sign-in and optional directory checks have separate jobs. The Okta reader requires the Okta provider and `OKTA_CHECKS_TOKEN`. It compares active accounts in the configured domain with active provisioned users. Review mismatches in both directions. For inactivity it uses last login, falling back to creation time, with a threshold of at least 90 days. Factor and administrator checks can fail independently if their permissions differ.

The AWS reader is enabled when both `AWS_REGION` and `KMS_KEY_ID` are present. Check regional results against the region being tested. The credential report check reads an existing report. Arrange report refresh with the account owner when needed. A regional detection result cannot establish coverage in every region you operate.

**Retire a source cleanly**

Before disconnecting a reader, inventory the controls and statements that rely on it. Save the last observation and agree a replacement test with each owner. Have the operator remove the connection and retire access at the provider. Rerun the checks, review any resulting gaps and update the register. Keep historical evidence under the same retention rules as the rest of the audit.
