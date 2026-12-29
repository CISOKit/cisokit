# Assurance

## Continuous policy monitoring

Open **Policy monitoring** beside **Policies**. An administrator can enable monitoring, choose 24, 72 or 168 hours, and save. Monitoring and AI enrichment both start off. Enabling monitoring queues a worker check. **Run now** requests another check, limited to two requests per minute per client IP. The page shows the last check, the next scheduled time and any pending change. The worker must be running for queued checks to finish.

The worker checks the catalog and loaded framework requirements in ID order, up to 300 per run. The page shows how many were checked out of the total. An approved policy counts through its review date. When a revision is in draft or review, the previous published text stays in force. Unpublished drafts do not count.

Policy saves queue a check after ten quiet minutes. The worker also checks for changes to the requirement IDs and effective policy versions, including policies that age out. It hashes the sorted IDs and policy content digests. If these inputs are unchanged when the delay ends, it skips the extra check. Scheduled and manual checks can still run on the same inputs.

### Reading the results

The baseline works locally without a provider. It splits paragraphs into passages of up to 300 characters. It ranks passages by distinct matching title terms, using a code match to break ties. It ignores short words and common connecting words.

- **Covered** means the best passage contains at least two title terms and at least two thirds of the distinct terms considered.
- **Partial** means the passage has weaker overlap or mentions the requirement code.
- **Gap** means no passage matched.

A shared term can appear in unrelated text, and a synonym can go undetected. Read the cited passage and check scope, exceptions and actual practice before relying on the result. This is advisory work.

The encrypted repository retains the latest 30 runs. The trend shows gap counts for up to ten runs, oldest first. After the first run, new gaps include newly added requirements with no match. Resolved gaps have gained at least partial support. Regressions were covered and became partial or gaps. A requirement leaving the checked set does not count as a resolution.

### Optional provider review

An administrator must enable **Use AI for gaps and partial matches**, allow AI content access separately and configure a provider on the API service. The worker needs no provider credentials. If a setting was off during a run, request another run after changing it.

The API sends one requirement ID, code and title plus up to three redacted excerpts and their policy IDs per request. It treats the text as untrusted data. It checks the returned policy ID and quoted passage against the supplied excerpt and source text after normalization. Without a verifiable citation, the baseline stands. A quote proves that the words appear in the source. A person must still judge whether they support the requirement.

Only the latest run receives enrichment, up to ten requirements per batch and 60 reservations per clock hour across API replicas. A failed batch can consume reservations. A pending review can change the counts and proposed wording. The API records call outcomes without logging prompts or policy text.

### Reviewing a gap

Administrators and editors can expand **Review suggestion**, read the proposed wording and choose a new draft, an existing draft or an approved policy. **Add to draft** appends the wording and records the decision. For an approved policy it starts a new draft version and preserves the publication. Policies in review cannot be selected. Use **Open draft** to edit the wording and follow the usual submission and approval process. Nothing publishes automatically.

**Dismiss** records who dismissed the suggestion. Suggestions apply to the current run. A later run may identify the same gap again while a draft is awaiting publication. Viewers can read results. Auditors and guests cannot access monitoring.
