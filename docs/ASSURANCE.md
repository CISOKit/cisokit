# Assurance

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
