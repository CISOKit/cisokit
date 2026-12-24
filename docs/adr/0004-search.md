# Record search

## Status

Accepted for local review.

## Context

A staff member may remember a policy owner and only the beginning of its title. Searching a plaintext copy of every record would expose fields that the encrypted store was designed to protect. Searching every decrypted row on each keystroke would grow expensive as history accumulates.

An auditor has a different question. Even learning that a request exists in another audit can reveal more than the invitation allows. The search boundary needs to follow the portal's access rules.

## Decision

For staff, index a selected set of record kinds. Tokenize normalized lowercase words from the section name, kind, title, owner, approved labels and selected navigation terms. Store HMACs of distinct prefixes from two through twelve characters in `records.search_terms`. Derive the key using `record-search-v1`. Keep directory lookup on its own derived key.

The GIN-backed containment query takes up to 50 candidates ordered by recent update and ID. Decrypt candidates and verify every full query token against the allowed words. Return up to five navigation hits with title, section, link and optional status. Matching an owner does not add that owner as a result field.

For auditors, first narrow requests by recipient and audit scope. Match title and status within that set. Guests get guide search only. The browser searches bundled guides locally and excludes record picks from recent navigation storage.

## Alternatives Considered

A plaintext full-text index would make titles and owner terms directly readable in a database copy. A whole-word digest would miss incomplete words. Filtering a global result list after applying the result limit could hide the only request the auditor is allowed to see.

## Consequences

Prefixes reveal repetition within a tenant. The length cap bounds terms per word, and longer queries can share a candidate prefix. Full-token confirmation removes false matches, but the candidate limit means a very common prefix can crowd out a later match. Treat search as navigation, never as a register count.

### Trade-offs

When searchable fields change, review the keyed marker. Initialization backfills missing or outdated terms under the migration lock. Restore and DEK rotation compute terms again. Test a renamed record, a long shared prefix and two audits for the same recipient. A result disappearing from the old title matters as much as appearing under the new one.

## Code References

- [selfhost/search.mjs](../../selfhost/search.mjs) defines recordTerms, indexMarker, recordIndex and requestIndex.
- [selfhost/db.mjs](../../selfhost/db.mjs) selects candidates and backfills terms.
- [selfhost/migrations/002-search-and-session.sql](../../selfhost/migrations/002-search-and-session.sql) adds the GIN index.
- [selfhost/api.mjs](../../selfhost/api.mjs) applies request scope.
- [src/selfhost/Guides.tsx](../../src/selfhost/Guides.tsx) handles guide matching and recent picks.
