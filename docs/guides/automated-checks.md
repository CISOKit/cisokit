# Automated check catalog

## Reading the results

Start with the question the check actually answers. "Access review entries have decisions" can pass while a rejected account still works. Pair the check with the removal task and a fresh account report before telling the auditor that access is gone.

As an administrator, open **System health** and select **Run checks now**. Read the individual rows, including the ones you expected to run. The summary counts Failed and Error results. You can see a reassuring summary even when an important source returned Not run.

| Result | What you know | What to do next |
| --- | --- | --- |
| Passed | The measured condition held for the observed scope | Compare the scope and count with your inventory |
| Failed | The check found a condition that needs attention | Reproduce it in the source and assign a follow-up |
| Error | The reader could not complete the check | Check configuration, permissions and source availability |
| Not run | The reader had no usable source or population | Confirm whether the source is required and whether records exist |

**Follow a result back to work**

Try an access review in a test workspace. With no entries the check returns Not run. Start a campaign for a test person and rerun the checks. A pending decision produces Failed. Complete the review and run again. The check looks across the access register, so an undecided entry for another system can keep it failing. Follow [Access and people](access-and-people.md) to verify any removals.

Open **Controls** and inspect **Control details** for the bound control. A result change can add a test immediately. An unchanged result normally keeps its timestamp until more than a day has elapsed. A minute-by-minute worker schedule does not imply a new history row every minute.

When a bound check moves from Passed to Failed or Error, the monitor records the change and opens an investigation if the control has no open action. A first-ever failure has no earlier pass to regress from. Look in **Remediation** and assign work yourself if needed. Keep the initial finding, repair date and subsequent result together.

A passing storage or key diagnostic helps the operator assess the instance. Coverage treats platform checks separately from business control tests. For the evidence behind a process, review the actual procedure and its linked artifact.

## Recorded samples

The sample workspace replays checks using synthetic registers and saved responses. For example, an account remains active after its owner leaves. The access removal check fails and the related evidence appears in Crosswalk. An unavailable source shows Not run. Only a check against your configured system can tell you its current state.

## Credential report

The AWS reader uses the latest existing report. It counts active root keys and console users without MFA. A report more than a day old cannot pass. The reader never requests report generation.

If the report is old, ask the account owner to refresh it through the established AWS process. Record the report time and rerun the check. Avoid treating a stale report as proof that an individual user still lacks MFA. Use the protected source to identify affected accounts. Check results are visible to staff and intentionally carry counts and fixed messages.

**Prepare the audit note**

Record the check ID, configured scope, observation date, expected population, reported count and any limitation. For example, "github-review examined two configured repositories. One needed review. The release repository was outside the connection and was tested separately." Attach the dated supporting review if the auditor needs it. See [Integrations and ingest](integrations-and-ingest.md) for scope checks.

## Automated check catalog

Each row describes a check available in this release. A source that is off cannot supply a passing result.

| ID | Group | Check | Requirement |
| --- | --- | --- | --- |
| asset-inventory | program | Every asset has an owner and a location | See linked control |
| directory-inactive-members | directory | Directory group members have active accounts | See linked control |
| instance-sealed | instance | Evidence objects are sealed with the current data key | See linked control |
| storage-private | instance | Evidence bucket blocks public access | See linked control |
| storage-versioned | instance | Evidence bucket keeps object versions | See linked control |
| key-rotation | instance | Data keys are rotated within a year | See linked control |
| export-recent | instance | An encrypted export was made in the last 30 days | See linked control |
| directory-deactivated | directory | People who left have no active directory account | See linked control |
| access-review-current | program | Access review entries have decisions | See linked control |
| vendors-reviewed | program | Suppliers have a reviewed questionnaire and a decision | See linked control |
| actions-overdue | program | No remediation item is past due | See linked control |
| policies-approved | program | Every policy has an approved version | See linked control |
| policies-acknowledged | program | People acknowledged the current policy versions | See linked control |
| risks-reviewed | program | Open risks have a current review date | See linked control |
| aws-credential-report | aws | Recent credential report has no active root keys or console users without MFA | Privileged access |
| aws-cloudtrail | aws | A multi-region trail is recording events | Logging and monitoring |
| aws-root-mfa | aws | Root sign-in requires a second factor | Privileged access |
| aws-root-access-keys | aws | Root has no access keys | Privileged access |
| aws-password-policy | aws | Account passwords require at least 14 characters | Privileged access |
| aws-console-mfa | aws | IAM console users have an MFA device | Privileged access |
| aws-access-key-age | aws | Active user access keys are at most 90 days old | Key management |
| aws-s3-account-block | aws | Account storage blocks public access | Data protection |
| aws-ebs-default-encryption | aws | New block volumes use encryption by default | Data protection |
| aws-guardduty | aws | Threat detection is enabled in this region | Logging and monitoring |
| aws-admin-ports | aws | Security groups restrict remote administration ports | Secure configuration |
| aws-rds-encrypted | aws | Database instances use encrypted storage | Data protection |
| github-mfa | github | Organization requires two-factor sign-in | Privileged access |
| github-review | github | Default branches require approval | Change review |
| github-scanning | github | Secret scanning is enabled | Secure configuration |
| github-alerts | github | Dependency alerts are enabled | Secure configuration |
| idp-mfa-enrolled | idp | Active accounts have a second factor | See linked control |
| idp-admin-count | idp | Administrator count is within the configured limit | See linked control |
| idp-stale-accounts | idp | Active accounts have recent sign-in activity | See linked control |
| idp-directory-drift | idp | Active directory accounts match provisioned users | See linked control |
| entra-conditional-access | entra | At least one conditional access policy is enabled | See linked control |
| entra-mfa-registration | entra | Users have registered for multifactor authentication | See linked control |
| entra-privileged-roles | entra | Global administrator count is within the configured limit | See linked control |
| entra-security-defaults | entra | Security defaults are enabled | See linked control |
| entra-guest-access | entra | Guests have the restricted guest role | See linked control |
| google-2sv | google | Active users have enrolled in 2-Step Verification | See linked control |
| google-admin-roles | google | Administrator count is within the configured limit | See linked control |
| google-devices | google | Managed mobile devices synced in the last 30 days | See linked control |
