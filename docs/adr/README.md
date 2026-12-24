# Architecture decisions

These records explain why CISOKit behaves the way it does when two workers overlap, a key changes or an operator restores an older copy. Each decision is accepted for local review. The examples describe the self-host implementation and the trade-offs a change needs to preserve.

| Decision | What the code does | What to check when changing it |
| --- | --- | --- |
| [0001. Tenant collection](0001-tenant-collection.md) | Serializes collection on one tenant-bound connection | A manual run and a worker see one pass-to-failure transition |
| [0002. Envelope encryption and rotation](0002-envelope.md) | Wraps versioned tenant keys and binds ciphertext to its location | Older objects remain readable after a partial rotation |
| [0003. Tenant isolation](0003-tenant.md) | Sets transaction-local tenant context and forces row security | Missing context reveals no rows and writes cannot change tenant |
| [0004. Record search](0004-search.md) | Confirms keyed prefix matches after decryption | Renames remove stale hits and audit scope limits results |
| [0005. Sessions and sign-in](0005-sessions.md) | Shares short-lived flows and sessions through PostgreSQL | A callback is consumed once and deactivation ends access |
| [0006. Portable recovery](0006-archives.md) | Rebuilds records and attachments under the destination key ring | A historical audit pin survives the move |
| [0007. Shared behavior](0007-shared.md) | Keeps workflow rules separate from deployment adapters | Preview and draw agree at the audit period boundary |
| [0008. Read-only collectors](0008-collectors.md) | Reports bounded outcomes without copying provider records | Unavailable evidence cannot pass a control |
| [0009. Release contents](0009-release.md) | Packages selected files and checks the resulting tree | The reviewed source digest matches the staged package |

## Reading across decisions

For a **restore**, start with 0006. Use 0002 to distinguish an archive from a database copy that still depends on earlier keys. Then use 0004 and 0005 to check what search and access should look like on the destination. The [recovery handbook](../BACKUP_AND_DR.md) gives the operator sequence.

For a **new automated check**, read 0008 for acceptable result details and 0001 for what happens when the result changes. A test that only calls the provider adapter misses most of the consequences of a regression.

For a **schema or release change**, pair 0003 with 0009. Check both the policies created by a migration and the bytes that reach the image. Follow [Upgrade and maintenance](../UPGRADE.md) for rehearsal and rollback.
