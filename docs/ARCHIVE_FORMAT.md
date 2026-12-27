# Archive format CSK1

A CSK1 archive is an encrypted copy of your workspace, including evidence history, allowlist rules and exceptions. It may contain personal and confidential information. It proves nothing about the accuracy of its contents. Only someone with the passphrase can open it, so keep the passphrase separate from the file. This release supports archives up to 32 MiB, and only administrators can create them.

## 1. File

- Name `cisokit.cskx`, produced by `POST /api/export` (admin only, 3 per minute) from System health or Hosting and support.
- One line of ASCII text with three parts joined by `.`:

```
CSK1.<salt>.<box>
```

| Part | Rule |
|---|---|
| `CSK1` | Format version. An importer rejects any other value. |
| `salt` | Standard base64 of 16 random bytes, so exactly 24 characters. |
| `box` | Standard base64 of `iv (12 bytes) || ciphertext || tag (16 bytes)`. Must re-encode to the same string. |

A fourth part, a missing part or surrounding text other than whitespace makes the file invalid.

## 2. Key and cipher

| Item | Value |
|---|---|
| Passphrase | 24 to 512 characters (JavaScript string length). Chosen by the operator at export. Your self-hosted server uses the passphrase to encrypt the archive and does not save it. Use an HTTPS connection. |
| Key derivation | scrypt, N = 65536, r = 8, p = 1, 32 byte output, salt from part 2 |
| Cipher | AES-256-GCM, 12 byte IV, 16 byte tag |
| Associated data | the UTF-8 bytes of `["cisokit-export",1]` (JSON with no spaces) |

Authentication failure, a wrong passphrase and a damaged file give the same error ("Invalid archive" or "Invalid
sealed value"). An importer must not reveal which one happened.

## 3. Payload

The decrypted bytes are UTF-8 JSON:

```json
{
  "notice": { "version": 1, "text": "<readiness and evidence disclaimer>" },
  "records": { "<kind>": [ { "id": "uuid", "updated": "ISO time", "...": "fields" } ] },
  "files": { "<object id, uuid>": "<standard base64 of the evidence bytes>" },
  "manifest": { "<object id, uuid>": "<lowercase SHA-256 hex of the raw bytes>" }
}
```

- The encrypted manifest covers every attachment, including earlier versions. Restore verifies the authenticated payload, attachment references and hashes before writing files. Older CSK1 archives without a manifest still get authentication and reference checks.
- `notice` is the versioned readiness disclaimer from `archive.mjs` `archiveNotice`. Archives written before it
  was added have no `notice`; importers must accept them and must not treat the notice as data.
- `records` keys are the kinds in `archive.mjs` `kinds`: `company`, `setup`, every key of `sections` in
  `selfhost/model.mjs`, then `history`, `exceptions`, `trust-rules`, `evidence-versions`, `observations`,
  `acknowledgements`, `control-tests`, `audit-samples`, `frameworks`, `framework-requirements`, `events`. New kinds appear when `sections` grows. Field keys are the labels in `sections`; they are added over time
  and never renamed (`model.mjs` line 3).
- A row that has an attachment names it in `object`. A `history` row names it in `previous.object`. An audit
  request (`auditor` kind) that pins sealed evidence names it in `objectId`, with the raw-byte SHA-256 in
  `evidenceDigest`. Each named id appears once in `files`.
- Not included on purpose: sessions, sign-in flows, lockout counters, invite links (they only work on the issuing
  instance), directory tokens, wrapping keys and data keys, and the `snapshot` row (the worker rebuilds it).
- Size limit: 32 MiB of record JSON plus raw file bytes, measured before base64. Larger instances fail the export
  with "Archive limit" rather than writing a partial file.

## 4. Import rules

An importer that claims CSK1 support:

1. Verifies the checksum the operator recorded at download (SHA-256 of the file bytes, shown on `/hosting`) before
   asking for the passphrase. The checksum detects transfer errors. It is not a signature.
2. Rejects the file unless part 1 is `CSK1`, the salt is 24 characters, and the box authenticates.
3. Accepts only a destination with no records other than `snapshot` (as `applyRestore` in `restore.mjs` does), so an import
   never merges into live data.
4. Checks every `files` key against `^[0-9a-f-]{36}$` and seals each file under the destination data key before
   writing it.
5. Re-seals every record under the destination tenant key with associated data `[tenant, kind, id, version]`, and
   recomputes blind indexes and search terms. Ciphertext from the source instance is never reused.
6. Should report per-kind record counts and the file count to the operator, so they can compare them with the source.
7. Never sends the passphrase, the file or its contents anywhere other than the destination it was given.


## Audit sample records

New audit-samples rows add populationIds and size alongside the existing population count, populationSha256, seed and selected IDs. Older exports remain readable. If IDs are absent, the original draw cannot be repeated from the pack alone.

## Sampling contract

POST /api/audits/{id}/sample accepts a mode of files or requests. Use files for sealed uploads and explicitly confirmed written attestations. Check form in each new manifest entry. A missing form on an older file draw means an upload. New file draws retain excluded IDs and reasons. Use requests for a separate draw from sealed mapping receipts when uploads are missing. An omitted mode selects files first and then requests if eligible. Inspect the returned mode before interpreting the pack. A request draw leaves file readiness false and never marks a control as passed.
