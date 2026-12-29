# Assurance features

## Owner evidence: year over year

The Owner evidence page (`/owner-evidence`) shows, for every control, last year's evidence beside this year's, grouped by the control Owner field. Controls with no owner appear under Unassigned. The My controls switch shows only controls whose Owner equals your sign-in email (case is ignored).

**Periods.** By default this year is the 365 days ending today and last year is the 365 days before that. To compare two audits instead, open `/owner-evidence?audit=<current audit id>&prior=<prior audit id>`. Both audits need a valid Period start and Period end, the prior audit must be in the current audit's prior chain and it must end before the current audit starts.

**Which evidence counts.** Every sealed version of an evidence record: the current file plus earlier versions kept in record history. A version belongs to a period by its upload date. Evidence links to a control through its Control field or through Evidence Mapping. Practice records and replayed sample rows never count. The newest version in each period is shown with its file name, upload date, review status for that version and a link to the evidence record.

**Status per control.**

| Status | Rule |
| --- | --- |
| Renewed | Evidence in both periods with the same digest, or the same file name family (dates, quarters and version numbers ignored), extension and form |
| Changed | Evidence in both periods that does not meet the renewed rule |
| Missing this year | Evidence last year only |
| New this year | Evidence this year only |
| No evidence | Neither period; listed but not counted |

Each owner section shows counts and an Export CSV button. The CSV quotes every cell and prefixes a single quote to any cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return, so spreadsheet tools do not evaluate it.

**How to produce this again.** For each control that is missing evidence this year, the guide uses last year's artifact to describe the source system, steps, the period to cover, what must be visible and common pitfalls. Anything the artifact does not show is listed as "Unknown from the artifact".

- Without BYO AI, the guide is built from metadata rules: the source system is taken from recorded connector or source fields or from a well known system name in the file name, the steps follow a fixed template, and pitfalls come from what was recorded (no digest, a written attestation, a review that asked for changes, no recorded uploader).
- With BYO AI configured, the request goes only to the provider the operator configured, with control titles, test procedures and file metadata after redaction. File text is added only when an administrator turned on content access in AI settings and the file is a plain text type (txt, csv, tsv, log, json, md). At most 4 files are read per guide, each capped at 1500 characters, redacted and fenced as untrusted data. PDF, Word, spreadsheets and images stay metadata only. At most 12 controls go to the provider per guide; the rest use the metadata rules.
- The reply must match a strict format. A reply that names a control that was not supplied, or has missing or oversized fields, is discarded and the metadata guide is used, with the reason shown.
- Guides are stored per owner and period through the encrypted repository (kind `owner-guides`) with a hash of their inputs. Asking again with unchanged inputs returns the stored guide without another AI call; a changed artifact marks the stored guide out of date.
- Guide generation is limited to 20 AI calls per hour per API process and 6 requests per minute per client.

**Who can do what.** Administrators, editors and viewers can read the comparison, export CSV files and read stored guides. Administrators can generate a guide for any owner; editors only for the owner group that matches their own email. Auditors and guests receive 403 on every owner evidence route. When the encryption guard reports protected data as locked, guide routes return 423 and nothing is sent to the provider.

Guides are advisory only and need human review. They never change a control, evidence record or audit request.
