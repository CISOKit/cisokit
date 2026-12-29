# Assurance checks

## Content boundary

One self-hosted installation is one tenant. In **Hosting**, an administrator can turn on **Allow AI to read file and policy content** for the instance. The switch starts off. Only an administrator can change it. Changing the switch records an audit event. The switch does not configure a provider or start an evidence assessment.

The operator configures the provider through `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY` and, where applicable, `AI_BASE_URL`. The assurance features use that destination. Review its access, retention and processing terms before enabling content. Turning the switch off does not recall prior requests or delete saved advice. It does not change the existing advisor routes.

For evidence verdicts, **Check with AI** can send redacted metadata even when content access is off. This includes the title, filename, upload time, description, rubric issue titles and up to four linked controls with their test procedures. A written attestation's description is excluded from this metadata. Do not put confidential details in metadata. **Save rubric check** sends nothing to a provider.

With content access on, assurance requests can also include redacted file text or policy passages. Evidence verdicts read only attached UTF-8 files ending in `.txt`, `.csv`, `.tsv`, `.log`, `.json`, `.md` or `.markdown`. The file limit is 512 KiB (524,288 bytes). Extraction uses at most the first 12,000 normalized characters. The panel notes truncation. Files over the byte limit, unsupported types, empty files, invalid UTF-8 and text containing null bytes fall back to metadata with a reason. PDF and DOCX have no safe text extractor here. Evidence verdicts skip the download if the recorded byte count or fingerprint is missing. A failed fingerprint comparison also excludes file text. A protected encryption state blocks the verdict entirely, including cached reads.

The shared redactor targets the configured provider key, private key and certificate blocks, JSON Web Tokens, URL credentials, Bearer and Basic credentials, password and secret assignments (including API keys, session values, cookies and connection strings), recognizable cloud and service tokens, email addresses, phone numbers, IPv4 addresses and opaque strings of 32 or more characters. Pattern matching can miss names, unusual formats and business-sensitive text. Review the material before sending it.

The provider receives instructions and randomly delimited data. The instructions tell it to ignore commands in the data. The server checks the reply structure, limits its size and discards extra fields. Advice is plain text. AI events record identifiers, actor, provider, model, outcome and whether content was involved. The audit event excludes prompts, file text and replies. A failed or invalid response may follow a successful transmission. The basis shown describes what contributed to the verdict.

## Evidence verdict

In **Evidence Vault**, expand a row with **Show details**. Staff can see an advisory verdict and the human review state. Administrators and editors can save a rubric check or request AI assistance. Use **Start human review** or **Edit human review** to open the decision sheet when you have review access. A verdict never changes a review, accepts evidence or updates a control.

### Public rubric, version 1

Start at 100. Deduct 60 for each blocker, 20 for each major finding and 5 for each minor finding. The score cannot fall below zero.

| Check | How to interpret it |
| --- | --- |
| Presence | A missing record or a record with neither an attached object nor a written attestation is **missing**, with a blocker and a score of zero. An attestation with a blank statement counts as missing even if it has a sealed object. |
| Freshness | Use the shortest applicable evidence or linked control cadence, defaulting to 365 days. The clock starts at upload. Without an upload date, use the earliest available version date or historical timestamp for the same sealed object. A missing date earns a major finding. Editing metadata alone cannot restart the clock. The final quarter earns a minor finding. An expired, invalid or future date is a blocker and gives **stale**. |
| Period | For each dated audit linked by a request or control, a stated reporting range must fit entirely inside the audit dates, regardless of upload time. An incomplete, invalid or out-of-range period earns a major finding. Without a stated period, use the artifact date as a proxy. Uploads before the start or more than seven UTC calendar days after the end earn a major finding. This grace period does not change audit sampling. History identifies the sealed version. Check the audit's selected version separately. |
| Completeness | Missing description, owner, filename and digest each earn a minor finding. No direct or mapped control earns a major finding. |
| Relevance | Compare the title, description and filename with each control's title and test procedure. Look for at least one shared case-insensitive word of three or more letters or digits, excluding common filler words. Any unmatched control earns one major finding in total. A match alone cannot prove operation. |
| Provenance | An unknown uploader earns a minor finding. A matching uploader and current reviewer, practice or replay material, and an unsigned manual upload without a digest each earn a major finding. |

After missing and stale, any blocker means **insufficient**. A score of at least 80 with no major findings and no blockers means **sufficient**. All other results are **partial**. For example, one major finding gives 80 and partial. Four minor findings give 80 and sufficient.

AI can append up to eight findings and six supporting observations. Each finding contains severity, title, an audit concern and a remedy. AI cannot erase findings, raise the grade or change missing or stale. If the provider is unavailable, unconfigured, over budget or returns invalid advice, the rubric remains available. The panel shows the basis, provider or reason for skipping AI, and whether the result was saved.

### Access and storage

- `GET /api/evidence/:id/verdict` is available to administrators, editors and viewers. It returns the current saved result or an unsaved rubric check. Opening details does not trigger a provider call. Reads are limited to 60 per minute per user on each API process.
- `POST /api/evidence/:id/verdict` accepts `{"useAI":false}` or `{"useAI":true}` from an administrator or editor. Archived or superseded records reject saves with HTTP 409. Each save replaces the previous advisory for that evidence ID. Requests are limited to ten per minute per client IP. AI verdict calls share a limit of 30 per hour per API process.
- The encrypted repository stores the verdict with the evidence revision, fingerprint and update time. Changes to those values, the control context, the current review ID or the rubric result invalidate the saved assessment. A concurrent evidence edit can return HTTP 409. Refresh the vault before retrying. HTTP 423 means protected data is unavailable.

## Policy monitoring

## Owner evidence
