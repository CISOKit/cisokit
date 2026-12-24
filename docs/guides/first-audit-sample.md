# Run your first audit sample

In Audit Manager, choose a control and enter the auditor email. Check Eligible files before drawing a sample. Download the audit pack to keep the selection and its checksums.

**Rehearse with three records**

Use synthetic material in a test workspace. Setup can add a practice audit with Essentials. Add a test auditor to that audit for a quick tour. For this exercise, use an ordinary test audit and ordinary test records together. Practice evidence stays separate.

1. In Evidence Vault, save three records on one test control, one per monthly review. Attach a different small test file to each. Replacing one attachment twice gives you one candidate with three versions.
2. Set **Auditor email** to reviewer@example.org, **Frequency** to Monthly and **Scope** to the three test reviews. Leave the period blank for this rehearsal. Save the audit. You can inspect the draw without issuing an invitation.
3. Expand **Eligible files** and compare all three titles. Select **Draw a reproducible sample** once. Expand the recorded sample and expect two selections from three.
4. In **Auditor Portal**, compare both requests with the recorded titles and method. Download the pack. Replace one selected file in the vault and check that the original request retains its selection.

The illustrative targets are one for Annual, two for Quarterly or Monthly, five for Weekly, 25 for Daily and 40 for Many per day. The draw stops at the number of distinct eligible records. One CSV containing 500 grants is one candidate. Sampling grants inside it requires a separate procedure.

## Why is the button disabled?

| Reason | Next step |
| --- | --- |
| no-control | Edit the audit and choose the control being tested. |
| no-auditor | Add the email of the person who will review the requests. |
| invalid-period | Set both dates in order or clear both for the latest files. |
| no-evidence | In Evidence Mapping, link a record to the same control as the audit. |
| no-file | Open Evidence Vault and attach a file or confirm a written attestation. |
| after-period | Check the cutoff and find an upload from the period. Keep the agreed audit dates. |

## Which upload counts?

Suppose you uploaded a review on December 18 and replaced it on December 22. A period ending December 20 uses version 1. The cutoff includes the full day in UTC. Linking the same record twice still gives it one place in the draw.

Version selection uses the end cutoff. An upload from before Period start can still appear. Check the dates inside the document. If November's report is the latest available at the end of December, eligibility alone cannot establish that a December review took place.

## Mixed evidence

If two items have sealed versions and a third has only notes, the draw uses the two eligible items. Review the exclusions before sharing the pack. Read [Written evidence](written-evidence.md) before sealing any notes.

## Verify the audit pack

Compare each decoded file with its SHA-256 digest in the manifest. For new draws, use the saved populationIds, seed and size to repeat the selection. A later upload cannot change an existing request. Only administrators can draw a sample or download the whole pack.

**Check the bytes locally**

From the repository root with Node available, run this in PowerShell, substituting your restricted download path. It reads the pack in memory and reports counts without extracting files.

```powershell
@'
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { drawSample, populationDigest } from "./selfhost/sampling.mjs";
const pack = JSON.parse(readFileSync(process.argv[2], "utf8"));
const entries = pack.manifest.files;
assert.ok(entries.length, "No attachments to verify");
for (const entry of entries) {
  const data = Buffer.from(pack.files[entry.id].base64, "base64");
  assert.equal(data.length, entry.bytes);
  assert.equal(createHash("sha256").update(data).digest("hex"), entry.sha256);
}
let repeated = 0;
for (const s of pack.samples) {
  if (!Array.isArray(s.populationIds)) continue;
  assert.equal(populationDigest(s.populationIds), s.populationSha256);
  assert.deepEqual(drawSample(s.seed, s.populationIds, s.size), s.selected);
  repeated++;
}
console.log("Attachments verified", entries.length);
console.log("Selections repeated", repeated, "of", pack.samples.length);
'@ | node --input-type=module - 'C:\Restricted\audit.json'
```

For the fresh rehearsal, expect two verified attachments and one repeated selection. Older samples may lack population IDs. Record that limitation and never substitute today's vault list. A matching digest checks consistency with this manifest. Retain the original download in controlled storage to preserve its provenance.

If an assertion fails, preserve the download, confirm the audit and release, and involve the operator before sharing. Drawing again would give you a new seed and a different question to answer.

## Request a missing file

When you map an item without an upload or sealed statement, CISOKit seals a dated receipt with the control ID, evidence ID, title and attachment status. Check that the title is suitable for the assigned auditor. The receipt excludes internal descriptions and owner details.

If no files are eligible and only missing uploads block the draw, choose Sample requests for missing files. The portal and pack identify each receipt. The control still lacks evidence. Upload the requested files and draw a new file sample. The original request keeps its receipt. Older mappings without receipts need a file or a new mapping save.

## Two draw modes

Every sample records one mode, and the two never mix in one draw.

| Detail | Evidence sample | Requests for missing files |
| --- | --- | --- |
| Saved `mode` | `files` | `requests` |
| Population | Sealed uploads and sealed statements linked to the control within the period | Mapping receipts for linked records that have no sealed file |
| Each request's `form` | `file` or the sealed statement form | `receipt` |
| What the auditor gets | The selected evidence | A dated receipt for follow-up with the control owner |
| Counts as control evidence | Yes | No. Coverage does not change |

In the pack, `manifest.files` lists one entry per attached object with its `form`, `sample`, byte count and SHA-256. Check the `form` of each entry before you share the pack. A `receipt` entry is proof that a request was made, not evidence that the control works. Check the number of manifest entries even when the download looks small.
