# Read-only collectors

## Status

Accepted for local review.

## Context

A directory check might need to examine account status to count inactive members. A person reviewing a control needs the count and a reason to investigate. Copying the provider response into a check result would also copy account details into staff views, test history and potentially a portable archive.

A second risk is false reassurance. An empty response, a missing permission and a real inventory with zero violations require different outcomes.

## Decision

Use registered checks and inject provider readers through the runtime context. Provider adapters read existing state. They do not change accounts, remediate findings or generate the IAM credential report. The operator arranges report generation separately. Missing content or a report more than 24 hours old yields an error.

For count checks require nonnegative safe integers with violations no greater than total. A missing source or zero total yields Not run. With a positive total, zero violations passes and a positive count fails. A thrown exception becomes Error with the fixed detail `Check could not complete`. Registration checks the ID, collector group, result choice and bounded detail. Reject details that redaction would change.

Keep signed push ingestion outside this build. Before adding it, define who authorizes a source for a tenant, how replay is prevented and which fields may enter retained history.

## Alternatives Considered

Keeping raw responses would simplify debugging at the cost of a second sensitive inventory. Treating unavailable data as zero violations would reward broken credentials. Combining observation with automatic remediation would require write permissions on the very systems under review.

## Consequences

The operator investigates details in the source system. A count establishes scope without naming people. Review Not run results individually because the snapshot's failing count includes Failed and Error only. A previous pass followed by an error can create a drift observation, even if the underlying provider setting never changed.

### Trade-offs

Read-only refers to the monitored provider. The application writes its own test history and reminders. The storage canary writes and reads a dedicated sealed object. Google session reconciliation is separate enforcement work. Never use a monitoring snapshot as a role grant.

## Code References

- [selfhost/collectors.mjs](../../selfhost/collectors.mjs) defines countCheck, defineCheck, runChecks and record.
- [selfhost/runtime.mjs](../../selfhost/runtime.mjs) supplies reader functions.
- [selfhost/aws-checks.mjs](../../selfhost/aws-checks.mjs) checks credential report freshness.
- [selfhost/storage.mjs](../../selfhost/storage.mjs) implements the canary.
- [selfhost/worker.mjs](../../selfhost/worker.mjs) separates session reconciliation from collection.
- [docs/guides/automated-checks.md](../../docs/guides/automated-checks.md) lists shipped checks.
