# Customer keys (BYOK)

This guide covers which keys protect a CISOKit Self-Hosted install, how to use your own AWS KMS key, how to rotate keys, what happens when you revoke access, and how to recover.

**One install is one tenant.** Each install has one tenant id and one set of keys. There is no per-organization key selection inside an install. To separate two organizations, run two installs.

## What each key protects

| Key | Setting | Protects | Where it lives |
| --- | --- | --- | --- |
| Data keys (DEKs) | none (generated) | Every record, session, blind index and evidence file, sealed with AES-256-GCM and bound to `[tenant, kind, id, version]` | `tenant_keys` rows in Postgres, wrapped by the KEK. Unwrapped copies are held in memory by the API and worker |
| Wrapping key (KEK) | `KMS_KEY_ID`, or the local key file | The data keys | Your AWS KMS key, or the 32 byte key in the protected `local` volume (`/run/local/key`) |
| Evidence key | `EVIDENCE_KMS_KEY_ID` | S3 server side encryption (SSE-KMS) of evidence objects, on top of the app sealing above | Your AWS KMS key. Required when `EVIDENCE_BUCKET` is set. Local Compose storage has no SSE |

With `KMS_KEY_ID`, each data key version is wrapped with KMS `Encrypt` using the encryption context `{tenant, version, purpose: "cisokit-data"}`. Unwrapping needs `kms:Decrypt` with the same context. Evidence files are double layered: even with S3 access and the evidence key, a file body is still sealed with the tenant data key.

## Setup

Local Compose keeps the generated local key. To use your own KMS key with the production Compose files:

```sh
./cisokit-setup --target docker-prod --domain grc.example.com --tls caddy \
  --key-mode kms --kms-key-id arn:aws:kms:<region>:<account>:key/<key id> \
  --evidence-kms-key-id arn:aws:kms:<region>:<account>:key/<key id>
```

In PowerShell use `.\cisokit-setup.ps1` with the same options. Without options the wrappers ask for each value, including the key mode. What setup does:

- `--key-mode local` (the default) writes no key setting. The init container generates the local key into the protected volume as before.
- `--key-mode kms` validates each id and writes exactly `KMS_KEY_ID` and, if given, `EVIDENCE_KMS_KEY_ID` to the protected env file. It prints only key labels (an alias or the last 6 characters) and points you to this guide for the key policy.
- Accepted ids: key ARN, alias ARN, key id (including multi-Region `mrk-` ids) or `alias/name`. AWS managed aliases (`alias/aws/...`) and anything else are rejected before a file is written.
- Setup never asks for key bytes. Key ids are identifiers; the key material stays in KMS.
- KMS mode is refused for `docker-local`. For `aws-terraform`, the module creates its own customer managed data and evidence keys in your account, so keep the default key mode there.

`node selfhost/config-check.mjs` reports `KMS_KEY_ID` or `EVIDENCE_KMS_KEY_ID` by name when a value is not a valid key id. It never prints the value.

The API and the worker both need `KMS_KEY_ID` and AWS credentials that can use it. Check that your Compose override passes `KMS_KEY_ID` to the worker as well as the API, or the worker cannot unwrap the data keys and stops at startup.

## Least privilege key policies

Grant only the API and worker task roles (or the instance role) and scope every statement with conditions. Replace the placeholders.

Data key (`KMS_KEY_ID`):

```json
{
  "Sid": "CisokitDataKeyUse",
  "Effect": "Allow",
  "Principal": { "AWS": ["arn:aws:iam::<account>:role/<api role>", "arn:aws:iam::<account>:role/<worker role>"] },
  "Action": ["kms:Encrypt", "kms:Decrypt"],
  "Resource": "*",
  "Condition": {
    "StringEquals": {
      "kms:EncryptionContext:purpose": "cisokit-data",
      "kms:EncryptionContext:tenant": "<tenant id>"
    }
  }
}
```

Add `kms:GetKeyRotationStatus` without conditions if you want Hosting and support to show whether automatic rotation is on. Without it the page shows "unknown". Keep key administration (`kms:PutKeyPolicy`, `kms:ScheduleKeyDeletion`, `kms:DisableKey`) with your key administrators, not the app roles.

Evidence key (`EVIDENCE_KMS_KEY_ID`):

```json
{
  "Sid": "CisokitEvidenceKeyViaS3",
  "Effect": "Allow",
  "Principal": { "AWS": ["arn:aws:iam::<account>:role/<api role>", "arn:aws:iam::<account>:role/<worker role>"] },
  "Action": ["kms:GenerateDataKey", "kms:Decrypt"],
  "Resource": "*",
  "Condition": {
    "StringEquals": {
      "kms:ViaService": "s3.<region>.amazonaws.com",
      "kms:EncryptionContext:aws:s3:arn": "arn:aws:s3:::<evidence bucket>/<tenant id>/*"
    }
  }
}
```

If the bucket uses an S3 Bucket Key, S3 uses the bucket ARN as the encryption context instead of the object ARN; use `arn:aws:s3:::<evidence bucket>` in that case.

## Status for admins

Admins see a Customer keys panel on Hosting and support, backed by `GET /api/keys/status` (admin only). It shows the key mode, key labels (alias or last 6 characters), the evidence key mode, the data key version and when it was created, whether KMS automatic rotation is on, when key access was last verified, the state (`ok`, `locked` or `unverified`) and the progress of past key changes. It never returns key material, wrapped keys or full key ids. **Check key access now** runs the check on demand (admins only, at most every 30 seconds).

## Rotation

All key changes run in the offline operator tool, `node selfhost/key-maintenance.mjs`, which reads one JSON line on stdin. The workspace shows the commands but never runs them. See the [runbook](RUNBOOK.md#key-maintenance) for how to run it safely.

**Data key (DEK).** `rotate`, then `resume` until files are resealed (already moved files are skipped), then `verify` (opens every record and every file with the newest version), then `retire` (deletes older key rows). Retire is refused unless verify passed for the current version. Each step writes a progress record with key labels only.

**Wrapping key (KEK).** `rewrap` with `nextKmsKeyId` (or `nextKey` for a local key). The new id is validated, and every data key is unwrapped again with the new wrapper before the transaction commits, so a wrong policy aborts instead of locking you out. Then set `KMS_KEY_ID` to the new key in the protected env file and restart. KMS automatic rotation already rotates backing material yearly without a rewrap.

**Evidence key.** Grant the new key, set `EVIDENCE_KMS_KEY_ID` to its key ARN and restart, so new uploads use it. Then run `evidence-rekey` with `nextEvidenceKmsKeyId`: each object is checked with HeadObject, skipped if it already reports the new key, otherwise copied unchanged under the new key and checked again. Repeat after an interruption. `evidence-retire` re-checks every object and is refused until all report the new key. Disable the old key only after backups that reference it expire. Use the key ARN or key id; aliases are rejected because S3 reports the key ARN.

## Revocation

Revoking the KMS grant, disabling or deleting the key, or removing the local key file locks the install within about 5 minutes. The API and worker each re-unwrap the key row in use every 5 minutes and compare it with the cached key. AccessDenied, Disabled, invalid state, NotFound, a missing or changed local key, or two failed checks in a row cause each process to:

- zero every cached data key buffer,
- refuse every repository call and evidence read or write with HTTP 423 "Customer key unavailable",
- report protected to the encryption guard, so no AI request runs.

There is no plaintext fallback and no cached copy. The lock does not clear by itself.

What stops working while locked: every record read and write, sign-in sessions (sealed with the data key), evidence upload, download and preview, exports, audit packs and Trust Center documents, collectors writing results, policy monitoring runs, evidence verdicts, owner guides, all AI features, and search (the blind index uses the data key). Backups still copy ciphertext, but restoring them needs the key.

When only the evidence key is revoked: file download, preview, verdicts and guides that read file content, and object rotation fail. Records stay available. AI refuses content requests for evidence instead of falling back to cached metadata.

## Recovery

1. Restore the KMS grant or re-enable the key (or put the local key file back). A key pending deletion can be cancelled within its deletion window by your AWS administrator.
2. Restart the API and the worker. A restart is required; a locked process never unlocks.
3. If startup fails with "KMS_KEY_ID cannot unwrap tenant key version N", the running configuration is not the key used by the last rewrap.
4. Backups need the same wrapping key that wrapped their `tenant_keys` rows. Keep a retired KMS key enabled, or at least not deleted, until every backup wrapped with it has expired.

## Shredding

`shred` deletes sessions, records and wrapped keys in one transaction, then the tenant's objects when the role may delete them. Without the key rows, any remaining copy is unreadable. It cannot erase backups, earlier exports or snapshots. Scheduling the KMS key for deletion after its waiting period makes every backup wrapped with it unreadable too.

## Threat model (short)

- **Assets:** data keys (in memory, wrapped in Postgres), the wrapping key (KMS or local file), the evidence SSE key, sealed records and objects.
- **A stolen database or bucket copy:** mitigated by wrapped data keys and authenticated encryption.
- **A former hosting party or insider after you revoke KMS access:** locked out within about 5 minutes, including running processes holding cached keys.
- **A compromised app container:** out of scope beyond least privilege and the short re-verification window.
- **An operator mistake during rotation:** mitigated by verify before retire, rewrap verification before commit and resumable progress.
- **Not covered:** an attacker with live `kms:Decrypt` rights, or memory forensics on a running host before the lock interval.
