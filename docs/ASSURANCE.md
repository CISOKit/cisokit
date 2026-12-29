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

## Owner evidence
