# Workspace glossary

Use this guide when a reviewer asks, "What does Covered mean here?" The shortest useful answer names the outcome, the activity you tested, the result and the dated proof. A dashboard percentage leaves those details for the reviewer to guess.

## Before you start

Open **Control Crosswalk** and choose **CISOKit baseline** in **Crosswalk view**. Find Access approval with **Search crosswalk**. If you added Essentials, look for **Approve access requests**. Otherwise choose a requirement that already has a control and use your own example as you read.

| Term | Meaning in the workspace | Question to ask |
| --- | --- | --- |
| Requirement | An outcome you want to demonstrate | What should be true? |
| Control | A repeatable activity that supports an outcome | Who performs it and when? |
| Test procedure | Instructions for evaluating the activity | Could a colleague repeat the test? |
| Test result | The recorded outcome of a test | What did the reviewer actually check? |
| Evidence | A file or confirmed written statement supporting the work | Can I inspect the relevant version? |
| Rationale | An explanation of why a link applies | Which part of the artifact supports this claim? |

Two links often get confused. **Evidence Mapping** connects evidence to a control. **Control Crosswalk** connects a control to a requirement. If the file exists but the requirement has no linked control, uploading another copy will leave the same gap.

## Read a coverage result

1. Start with the requirement. For Access approval, the reviewer wants to know how you establish that access was authorized. Read the full requirement your organization adopted alongside the example in the library.
2. Follow each linked control and check the procedure. A quarterly roster review and a check of approvals before grants answer different questions, even when both contribute to the same requirement.
3. Read the test result. For a manual sample, check how the population and selections were chosen. For an automated check, confirm which source was connected and whether it returned a usable result.
4. Open **Evidence Vault**. Find the linked file, check the upload date and inspect the period covered inside it. Compare **File versions** if the owner replaced the attachment.
5. Return to the requirement and explain its status in terms of the controls you just reviewed.

**Covered, Partial and Gap**

**Covered** means at least one linked control qualifies. For that calculation, a qualifying control has a passing test and a current sealed artifact. Platform diagnostics alone cannot qualify. Other linked controls can still need attention. Read all of them before making a wider claim.

**Partial** usually means there is a link but no qualifying control. Look for an unpassed test, missing evidence or an active approved exception. An exception documents a temporary decision and leaves the original result visible.

**Gap** appears when no control is linked. It can also occur when none qualifies and all the linked controls have expired exceptions without an active one. Check the dates before assuming someone removed a mapping.

**Cadence, freshness and drift**

**Cadence days** sets the interval used to assess evidence age. **Fresh** covers the first 75 percent of that interval. **Due soon** applies after that point through the end of the interval. **Stale** means the interval has elapsed. **Missing** in the vault means there is no sealed object. A Due soon file can still support coverage.

For a file shared by two controls, the vault warns on the shorter deadline. The coverage calculation checks each control separately. A 40-day-old file can be stale for a 30-day control and current for a 90-day control. The date of the activity inside the file still needs a human check.

**Drift** in automated monitoring includes a previously passing bound check moving to Failed or Error. Inspect the source and the related work in **Remediation**. An Error may indicate that collection broke. A Failed result means the check found a problem. Not run means the check supplied no conclusion.

## What good looks like

Try answering with a specific observation.

The owner reviewed five payroll grants from the December register. Four had prior approval. One was approved 23 minutes late. The worksheet records all five decisions. The procedure failed, and the owner is testing a change to the grant workflow.

That explanation is still useful if a different linked control makes the requirement appear Covered. It tells the auditor what remains unresolved.

**Terms you will meet in Audit Manager**

- **Population** is the set of eligible records for a draw. A spreadsheet with 500 rows can be one record. A **sample** is the selected subset. The **seed** lets you repeat the selection with the saved population and size.
- **Period end** is the inclusive UTC cutoff used to choose a sealed version. An **upload date** tells you when the artifact was saved. An **observation date** describes when the work happened.
- A **written attestation** is a confirmed, sealed observation. A **mapping receipt** records that the attachment was missing when mapped. A receipt supports a follow-up request and contributes no control evidence.
- A **digest** is a checksum of the bytes. A **manifest** lists attached objects and their checksums. Matching bytes establish consistency with the manifest. They cannot establish whether the review was well designed.
- An **auditor** receives access to assigned audit requests. A **guest** receives scoped Trust Center access. Use the invitation that matches the work the recipient needs to do.

For a practical next step, [map one review](controls-and-evidence.md), [seal an observation](written-evidence.md) or [verify a sample](first-audit-sample.md). Ask a colleague to trace the result back to the original artifact without your help.
