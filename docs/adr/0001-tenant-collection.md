# 0001. Serialize evidence collection per tenant

Accepted for local release review, December 2026.

## Context

Imagine a control passed yesterday. Today a provider check fails just as an administrator starts a manual run. Two workers and the API could all read yesterday's pass before any of them saves today's failure. Each sees a transition worth investigating. Three observations and three open actions would describe a single change.

The same race affects evidence expiry. A worker decides whether to open a reminder by looking at actions already associated with the object. Checking for an existing action only helps if the next collector sees the first collector's decision.

## Decision

Use a PostgreSQL transaction-scoped advisory lock derived from the tenant with `hashtextextended($1, 1)`. The production repository takes it before running the collection callback and passes a repository bound to the same connection. Read results, update controls and test history, record observations and actions, and replace the singleton snapshot inside that transaction. Tenant context and row security still apply.

A transition from Passed to Failed or Error records drift for each bound control. An existing open action for that control suppresses another investigation action. Repeated unchanged results can refresh history after a day. A newly bound control can need its first test even when the snapshot already has a result.

For stale files, use upload time with the stored update time as the fallback for older data. Preserve that age across metadata edits. The earliest linked deadline drives the vault alert while individual controls retain their own cadence. The action carries `expiredObject`, so a replacement object can legitimately trigger a later reminder.

## Alternatives Considered

A process mutex covers only one replica. A single scheduled worker still leaves the manual path. Locking only the final snapshot write lets competing runs make decisions from stale input. A unique constraint on control ID would also prevent useful later actions after an earlier investigation closed.

## Consequences

The lock spans provider calls. Bound their duration and watch pool pressure during slow runs. The worker waits a minute after a collection and updates its heartbeat on completion. A long wait can therefore look like a stalled worker.

### Trade-offs

An interrupted transaction releases the lock and rolls back database writes. External reads and a storage canary can happen again. This design serializes participating collectors. It guarantees neither one provider request per minute nor exclusion of unrelated edits.

To review a change, race a manual run with a scheduled pass-to-failure transition on synthetic data. Compare control history, observation, open action and final snapshot together.

## Code References

- [selfhost/db.mjs](../../selfhost/db.mjs) implements tx and withCollectionLock.
- [selfhost/monitor.mjs](../../selfhost/monitor.mjs) coordinates collection, reminders and snapshot writes.
- [selfhost/collectors.mjs](../../selfhost/collectors.mjs) evaluates transitions in record.
- [selfhost/coverage.mjs](../../selfhost/coverage.mjs) calculates file deadlines.
- [selfhost/worker.mjs](../../selfhost/worker.mjs) schedules collection and writes the heartbeat.
