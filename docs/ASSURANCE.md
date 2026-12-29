# Assurance checks

## Content boundary

One self-hosted installation is one tenant. In **Hosting**, an administrator can turn on **Allow AI to read file and policy content** for the instance. The switch starts off. Only an administrator can change it. Changing the switch records an audit event. The switch does not configure a provider or start an evidence assessment.

The operator configures the provider through `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY` and, where applicable, `AI_BASE_URL`. The assurance features use that destination. Review its access, retention and processing terms before enabling content. Turning the switch off does not recall prior requests or delete saved advice. It does not change the existing advisor routes.

For evidence verdicts, **Check with AI** can send redacted metadata even when content access is off. This includes the title, filename, upload time, description, rubric issue titles and up to four linked controls with their test procedures. A written attestation's description is excluded from this metadata. Do not put confidential details in metadata. **Save rubric check** sends nothing to a provider.

With content access on, assurance requests can also include redacted file text or policy passages. Evidence verdicts read only attached UTF-8 files ending in `.txt`, `.csv`, `.tsv`, `.log`, `.json`, `.md` or `.markdown`. The file limit is 512 KiB (524,288 bytes). Extraction uses at most the first 12,000 normalized characters. The panel notes truncation. Files over the byte limit, unsupported types, empty files, invalid UTF-8 and text containing null bytes fall back to metadata with a reason. PDF and DOCX have no safe text extractor here. Evidence verdicts skip the download if the recorded byte count or fingerprint is missing. A failed fingerprint comparison also excludes file text. A protected encryption state blocks the verdict entirely, including cached reads.

The shared redactor targets the configured provider key, private key and certificate blocks, JSON Web Tokens, URL credentials, Bearer and Basic credentials, password and secret assignments (including API keys, session values, cookies and connection strings), recognizable cloud and service tokens, email addresses, phone numbers, IPv4 addresses and opaque strings of 32 or more characters. Pattern matching can miss names, unusual formats and business-sensitive text. Review the material before sending it.

The provider receives instructions and randomly delimited data. The instructions tell it to ignore commands in the data. The server checks the reply structure, limits its size and discards extra fields. Advice is plain text. AI events record identifiers, actor, provider, model, outcome and whether content was involved. The audit event excludes prompts, file text and replies. A failed or invalid response may follow a successful transmission. The basis shown describes what contributed to the verdict.

## Customer keys and assurance features

All three AI features call the same encryption guard before reading content or calling the provider. The customer keys check registers with that guard when the API or worker starts. When the periodic key verification locks the data key (see [BYOK](BYOK.md)), every AI purpose is refused before any provider call, record reads and writes return HTTP 423, and nothing falls back to cached plaintext. When only the evidence key is locked, evidence verdict content reads and owner guides built from file content are refused, while policy monitoring and metadata views keep working. Recovery means restoring key access and restarting the processes.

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

## Continuous policy monitoring

Open **Policy monitoring** beside **Policies**. An administrator can enable monitoring, choose 24, 72 or 168 hours, and save. Monitoring and AI enrichment both start off. Enabling monitoring queues a worker check. **Run now** requests another check, limited to two requests per minute per client IP. The page shows the last check, the next scheduled time and any pending change. The worker must be running for queued checks to finish.

Each worker run checks up to 300 requirements. It includes the starter catalog and fills the remaining places with loaded requirements. New or edited entries come first, followed by those checked longest ago. ID order breaks ties. The page shows how many were checked this run and dates the last known results for earlier batches. A large library can take several runs to check in full. An approved policy counts through its review date. When a revision is in draft or review, the previous published text stays in force. Unpublished drafts do not count.

Policy saves queue a check after ten quiet minutes. A scheduled check still runs on time during a series of edits. The worker checks for changes to effective policy versions, including policies that age out, and to requirement IDs, codes and titles. It hashes these inputs in ID order using policy content digests. Idle polls read the inputs outside the collection lock. A worker rechecks under the lock before recording a change or running a check. If these inputs are unchanged when the delay ends, it skips the extra check. Scheduled and manual checks can still run on the same inputs.

### Reading the results

The baseline works locally without a provider. It splits paragraphs into passages of up to 300 characters. It ranks passages by distinct matching title terms, using a code match to break ties. It ignores short words and common connecting words.

- **Covered** means the best passage contains at least two title terms and at least two thirds of the distinct terms considered.
- **Partial** means the passage has weaker overlap or mentions the requirement code.
- **Gap** means no passage matched.

A shared term can appear in unrelated text, and a synonym can go undetected. Read the cited passage and check scope, exceptions and actual practice before relying on the result. This is advisory work.

The encrypted repository retains the latest 30 runs. The coverage totals include the last known result for each active requirement checked so far. The trend shows baseline gap counts for up to ten runs, oldest first. Both trend and drift use the baseline even when AI changes the displayed coverage. After the first run, new gaps include requirements checked for the first time with no match. Resolved gaps have gained at least partial support. Regressions were covered and became partial or gaps. A requirement leaving the checked set does not count as a resolution.

### Optional provider review

An administrator must enable **Use AI for gaps and partial matches**, allow AI content access separately and configure a provider on the API service. The worker needs no provider credentials. If a setting was off during a run, request another run after changing it.

The API sends one requirement ID, code and title plus up to three redacted matching excerpts and their policy IDs per request. With no match it sends just the requirement and can ask for original wording to address the gap. For partial matches it asks only for a coverage assessment. It treats the text as untrusted data. It checks the returned policy ID and quoted passage against the supplied excerpt and source text after normalization. Only a verified citation can increase coverage. A gap proposal needs no citation and leaves the gap open. An empty reply object keeps the existing result and wording. Each request counts toward the limit. A quote proves that the words appear in the source. A person must still judge whether they support the requirement.

Only the latest run receives enrichment, up to ten requirements per batch and 60 reservations per clock hour across API replicas. A failed batch can consume reservations. A pending review can change the counts and proposed wording. The API records call outcomes without logging prompts or policy text.

### Reviewing a gap

Administrators and editors can expand **Review suggestion**, read the proposed wording and choose a new draft, an existing draft or an approved policy. **Add to draft** appends the wording and records the decision. For an approved policy it starts a new draft version and preserves the publication. Policies in review cannot be selected. Use **Open draft** to edit the wording and follow the usual submission and approval process. Nothing publishes automatically.

**Dismiss** records who dismissed the suggestion. Only the current batch has actionable suggestions. Dismissal applies to that run. If a later check finds the same gap while the accepted wording is still in a draft or in review, **Draft pending** links to the working copy. Editing out the wording or publishing the draft allows a new suggestion at the next check if the gap persists. The repository retains decisions with the last 30 runs and keeps pending draft links while the wording remains in the working copy. Audit events also record decisions. Viewers can read results. Auditors and guests cannot access monitoring.

## Owner evidence: year over year

The Owner evidence page (`/owner-evidence`) shows, for every control, last year's evidence beside this year's, grouped by the control Owner field. Controls with no owner appear under Unassigned. The My controls switch shows only controls whose Owner equals your sign-in email (case is ignored).

**Periods.** By default this year is the 365 days ending today and last year is the 365 days before that. To compare two audits instead, open `/owner-evidence?audit=<current audit id>&prior=<prior audit id>`. Both audits need a valid Period start and Period end, any earlier non-practice audit can be chosen as long as it ends before the current audit starts and the pair does not form a prior audit cycle. The prior audit does not have to be linked to the current one.

**Which evidence counts.** Every sealed version of an evidence record: the current file plus earlier versions kept in record history. A version belongs to a period by its original upload date. A metadata-only revision reseals the same bytes and keeps that date, so it never moves an old file into this year; a genuine re-upload (even of identical bytes) is dated when it was uploaded. Superseded records are shown through the current record of their lineage, and archived records link to the archived vault view. Evidence links to a control through its Control field or through Evidence Mapping. Practice records and replayed sample rows never count. The newest version in each period is shown with its file name, upload date, review status for that exact version and a link to the evidence record. A review counts only while it still matches the version revision, digest and timestamp, as in the vault; otherwise the cell says Review outdated. Earlier versions show the latest review event bound to that version, or Earlier version, not reviewed. When two versions share an upload time the choice is fixed by record id and object, and the table, CSV and guide always use the same artifact.

**Status per control.**

| Status | Rule |
| --- | --- |
| Renewed | Evidence in both periods with the same digest, or the same file name family (only dates, quarters, halves, fiscal years and version markers are ignored; other letters and digits in any script count), extension, form, collection method and collector check. Names that reduce to nothing must match exactly |
| Changed | Evidence in both periods that does not meet the renewed rule, including a switch between upload, connector and written statement |
| Missing this year | Evidence last year only |
| New this year | Evidence this year only |
| No evidence | Neither period; listed but not counted |

Owners are grouped by their full normalized identity (never a truncated one); URLs use an opaque group id. Each owner section shows counts and an Export CSV button. The CSV quotes every cell and prefixes a single quote to any cell that starts with `=`, `+`, `-`, `@`, a tab, a carriage return or a newline, including after leading spaces or compatibility characters, using the same guard as inventory imports, so spreadsheet tools do not evaluate it.

**How to produce this again.** For each control that is missing evidence this year, the guide uses last year's artifact to describe the source system, steps, the period to cover, what must be visible and common pitfalls. Anything the artifact does not show is listed as "Unknown from the artifact".

- Without BYO AI, the guide is built from metadata rules: the source system is taken from a recorded connector or specific source field or from a well known system name in the file name or check (the generic word connector is not a system), the collection method (upload, written statement, or the named CISOKit collector and check) is shown separately, the steps follow a fixed template, and pitfalls come from what was recorded (no digest, a written attestation, a review that asked for changes, no recorded uploader).
- With BYO AI configured, the request goes only to the provider the operator configured, with control titles, test procedures and file metadata after redaction. The body of a written attestation is treated as content, not metadata, and is never sent unless content access is on. File text is added only when an administrator turned on content access in AI settings and the file is a plain text type (txt, csv, tsv, log, json, md). Every read checks the encryption guard; if the evidence key is locked at any point, including during the last read, the request returns 423 before anything is sent or stored. At most 4 files or statements are read per guide page, each capped at 1500 characters, redacted and fenced as untrusted data. PDF, Word, spreadsheets and images stay metadata only. At most 12 controls go to the provider per page; the rest use the metadata rules and the guide says so. Metadata fields are redacted, including the configured provider key.
- The reply must match a strict format. A reply that names a control that was not supplied, adds unknown fields, or has missing, mistyped or oversized fields or lists, is discarded and the metadata guide is used, with the reason shown. The period to cover always comes from the server, and the metadata checks for what must be visible and pitfalls are kept beside the AI additions.
- Guides cover every missing control in pages of 100; the panel shows the page count and lets you move between pages. Guides are stored per owner, period and page through the encrypted repository (kind `owner-guides`) with a hash of every input (control text, artifact metadata including description, collection method and review status, provider, model and the content setting). Asking again with unchanged inputs returns the stored guide without another AI call; any change marks the stored guide out of date. A fallback caused by a provider failure, a rejected reply or the hourly limit is reused for 15 minutes and can then be generated again. A guide built from file content is not shown while the evidence key is locked.
- Guide generation is limited to 20 AI calls per hour per API process and 6 requests per minute per client.

**Who can do what.** Administrators, editors and viewers can read the comparison, export CSV files and read stored guides. Administrators can generate a guide for any owner; editors only for the owner group that matches their own email. Auditors and guests receive 403 on every owner evidence route. When the encryption guard reports protected data as locked, guide routes return 423 and nothing is sent to the provider.

Guides are advisory only and need human review. They never change a control, evidence record or audit request.
