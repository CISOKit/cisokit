# Envelope encryption and rotation

## Status

Accepted for local review.

## Context

A restored database may contain years of records alongside a bucket whose objects were last written under several key versions. A key change must leave an operator able to read an older audit attachment after an interrupted maintenance window. It must also preserve the ability to find records without storing contact values in a database index.

## Decision

Generate a random 32-byte tenant data encryption key (DEK). Store each version wrapped in `tenant_keys`. The wrapping key (KEK) comes from the local installation or KMS. The wrap context carries tenant, version as a string and purpose `cisokit-data`.

Seal record JSON with AES-256-GCM and associated data in the exact order `[tenant, kind, id, version]`. Evidence uses the kind `objects` and stores the key version ahead of the sealed box. Moving a box to another row changes the context used to authenticate it. The storage reader treats a legacy object without a version prefix as version 1.

Derive separate HMAC keys with HKDF-SHA-256 and the labels `directory-index` and `record-search-v1`. Changing the DEK requires rebuilding both lookups and search terms. A KEK rewrap instead opens and wraps each DEK again without rewriting record plaintext.

## Alternatives Considered

A single long-lived host key for all records would tie every ciphertext directly to host key replacement. Encrypting only the storage volumes would leave logical database exports without the application's row binding. Rewriting every object inside the SQL transaction would extend exclusive locks without making external uploads transactional.

## Consequences

The operator stops writers. Maintenance checks the expected version, locks the tables and clears transient state. Plan for fresh sign-ins and interrupted flows. A DEK rotation inserts the new version, authenticates old rows and updates ciphertext and indexes together. A missing or stale row aborts the transaction.

### Trade-offs

Object resealing follows commit. Keep older wrapped versions available and use the operator's resume procedure after an interruption. A current record opening successfully says little about the oldest attachment. Verify both, and rehearse a recovery copy made before the last rewrap. Earlier backups can still depend on the previous KEK. Automatic KMS rotation and advancing the application version are separate decisions.

## Code References

- [selfhost/crypto.mjs](../../selfhost/crypto.mjs) defines seal, open, index and wrapper.
- [selfhost/keyring.mjs](../../selfhost/keyring.mjs) implements reencryptAllPending and rewrap.
- [selfhost/key-maintenance.mjs](../../selfhost/key-maintenance.mjs) separates database work from object processing.
- [selfhost/storage.mjs](../../selfhost/storage.mjs) reads object versions and reseals files.
- [selfhost/kms.test.mjs](../../selfhost/kms.test.mjs) exercises key handling.
