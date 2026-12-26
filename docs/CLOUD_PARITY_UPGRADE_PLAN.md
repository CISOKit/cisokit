# CISOKit Cloud parity upgrade plan

## Directory admission rollout

Stage provider source ranges for each tenant before enabling the new SCIM gate. Verify the ingress address and rehearse provisioning and deactivation on both replicas. The existing tenant-scoped transient table holds short-lived counters under a separate purpose. No schema change is required. Canary one tenant, watch 403 and 429 counts, then expand. On rollback keep the equivalent edge allowlist in force. Keep billing and managed intake in Cloud.

## Iteration 4 search upgrade

Backfill the keyed choice index under the tenant migration lock before enabling status queries. Check an older vendor record with the Critical tier after upgrade and restore. For rollback, older readers can use the existing prefixes. Writes by an older version lose the marker and are indexed again on the next upgrade. Keep auditor search behind the portal's recipient and audit checks. No CSK1 field changes are required. Add the public status areas array to the API before the client rollout. Group only explicitly published controls and retain the existing component list for older clients. Require a reviewer comment for Follow up in both the client and the API.

Staged proposal only. No production changes, imports or traffic shifts are authorized. Each row is an independent review and release boundary. Use synthetic fixtures in an isolated test account. Require the owner to approve each promotion.

| Change | Shared source | Additive database change | Verification and rollback |
| --- | --- | --- | --- |
| 1. Contracts | selfhost/model.mjs, catalog.mjs, coverage.mjs and sampling.mjs | Add tenant-qualified stable ID translation and a unique index concurrently | Compare existing hosted DTOs with synthetic fixtures. Keep hosted readers active. |
| 2. Key provider | crypto.mjs, keyring.mjs, storage.mjs and db.mjs | Create wrapped key versions, nullable ciphertext and lookup columns, forced tenant policies and private object prefixes | Dual write within one transaction, backfill bounded batches with version checks, verify decrypt and cross-tenant rejection. Revert reads before stopping dual writes. |
| 3. Identity | auth.mjs and SCIM tests | Add tenant and issuer scoped provider connections, immutable subject mappings, grants and expiring flows | Shadow role decisions with names removed. Check deactivation and group removal on active sessions. Disable new login path on mismatch. Preserve the existing recovery path. |
| 4. Onboarding and GRC | setup and record handlers in api.mjs, collectors.mjs, monitor.mjs | Add unique tenant starter keys, evidence links, control tests, policy versions and acknowledgements | Run idempotent setup twice. Compare coverage and freshness. Fence collectors by tenant to prevent duplicate runs. Stop new jobs before switching back. |
| 5. Audit and Trust Center | sample, invite, public and pack handlers | Add expiring recipient grants, decisions, immutable sample membership and access events | Exercise revocation, negative tenant tests, signed-out projection and export scope. Revoke pilot links on rollback. |
| 6. Navigation | src/selfhost, workspace guides and record search | Backfill tenant-scoped HMAC prefixes, update on write and rebuild on rotation. Keep terms and query logs free of plaintext | Check role visibility, deep links, accessibility and search after sign-out. Restore existing navigation by flag. |

Extract handlers behind repository, principal and object store interfaces before reuse. The local single-instance database bootstrap must never run against a hosted database. Resolve the tenant from verified membership for every request and job. Keep billing, managed operations, production scoring, loss parameters and ranking behind hosted-only adapters. Use the illustrative implementation solely for self-hosting.

For each migration, set a short lock timeout, apply schema expansion before compatible code and test restore using a separate backup key. Reconcile row counts and authorization decisions before enabling a staff-only pilot. Increase by tenant cohort only after error rates, latency and queue age return to baseline. Stop on any access mismatch. Audit flag changes. Keep prior readers and keys through the recovery window. Remove obsolete columns only in a later, separately approved migration after a recovery drill.

## Follow-up changes for the shared core

1. Ship readers for uploadedAt, expiredObject, evidence and Answer 1 through Answer 10 before enabling writers. Preserve existing questionnaire text and policy history. No SQL columns change in the encrypted record store. For a normalized hosted store, expand with nullable fields first. Compare restored legacy rows before switching reads.
2. Pilot tenant-scoped collection locks and the directory membership check. Reconcile action counts, test history and freshness across two workers. Keep the previous scheduler available until the new jobs drain successfully.
3. Enable vendor completion checks, staff-only policy history and protocol previews by tenant. Verify outside roles cannot read revisions. Roll back the UI and workers by flag, retaining additive fields. Managed intake and billing remain hosted operator work.

## Iteration 3 rollout for review

1. Apply the tenant policy change from selfhost/migrations/*.sql in filename order in a transaction under the migration owner. Preserve forced RLS. Test new and reused connections without a tenant, followed by two tenant-bound transactions. No ciphertext or record field migration is needed.
2. Add the optional audit ID to encrypted invitation records before enabling new grants. Reissue older audit links and verify list, response and file permissions across two engagements for one address. Commit NDA decisions, audit events and grants in one transaction. Ship the guest restriction and sign-in redirects together. Replay the five-role matrix before enabling the new setup screen. Keep the guest restriction during any UI rollback. Verify SCIM deactivation and session expiry separately.
3. Compare acknowledgement matches to active roster addresses in a pilot. Bind the inventory check to new starter controls. Existing custom controls stay unchanged. Enable the IAM console MFA check only with reviewed read permissions. Pause the new checks if results diverge and retain their history. The hosted intake, production scoring and billing remain separate.

## Shared module boundary

The sample and live workspaces use `selfhost/framework-state.mjs` to group evaluated controls by framework and requirement.

The contract in `selfhost/shared.mjs` covers `selfhost/catalog.mjs`, `selfhost/model.mjs`, `selfhost/coverage.mjs`, `selfhost/libraries.mjs`, `selfhost/sampling.mjs`, `selfhost/policy.mjs`, `selfhost/workflows.mjs`, `selfhost/search.mjs` and `selfhost/sso-presets.mjs`. It also covers the framework packs that `selfhost/catalog.mjs` re-exports: `selfhost/frameworks/index.mjs`, `selfhost/frameworks/essentials.mjs`, `selfhost/frameworks/controls.mjs`, `selfhost/frameworks/soc2.mjs`, `selfhost/frameworks/nist-csf.mjs`, `selfhost/frameworks/iso27001.mjs`, `selfhost/frameworks/pci-dss.mjs`, `selfhost/frameworks/hipaa.mjs`, `selfhost/frameworks/nist-800-53.mjs`, `selfhost/frameworks/cis-v8.mjs`, `selfhost/frameworks/csa-ccm.mjs`, `selfhost/frameworks/owasp-asvs.mjs`, `selfhost/frameworks/glba.mjs`, `selfhost/frameworks/nydfs-500.mjs`, `selfhost/frameworks/dora.mjs`, `selfhost/frameworks/nis2.mjs`, `selfhost/frameworks/gdpr.mjs`, `selfhost/frameworks/ccpa-cpra.mjs`, `selfhost/frameworks/iso27701.mjs`, `selfhost/frameworks/iso42001.mjs`, `selfhost/frameworks/eu-ai-act.mjs`, `selfhost/frameworks/nist-800-171.mjs`, `selfhost/frameworks/cmmc-2.mjs`, `selfhost/frameworks/fedramp-moderate.mjs` and `selfhost/frameworks/govramp.mjs`. Each requirement links to shared controls, so a repeat load adds nothing. Run the same synthetic workflow tests in each edition. Supply tenant keys and storage through adapters. Keep billing, hosting and production calibration outside this module set.

## Iteration 4 staged changes

1. Ship the shared provider and role definitions with the sign-in adapter and setup selector. Validate admission settings in staging for each protocol. Preserve prior role mappings for rollback.
2. Deploy the search reader and writer together on a pilot tenant. Backfill null and empty prefix arrays for auditor requests, integrations and Trust Center statements using the tenant transaction. No DDL change is required. Check restore and staff access, then expand in batches. Revert the reader allowlist to roll back.
3. Run the SQL isolation matrix and vendor round tests before enabling the import changes. Preserve encrypted history and roll back only the UI if needed. No hosted changes are authorized by this plan.

## Candidate verification before rollout

Stage the shared provider preview with the admission checks from the same revision. Replay all six mocked sign-in combinations and verify that directory deactivation overrides claims. Run the policy acknowledgement and residual risk browser flows against synthetic records. Compare the collector timeline for a repeated failure and recovery. These changes need no schema or ciphertext migration. Canary the API before the UI and retain the previous image digest for rollback. Compare runtime SBOMs before promotion. Keep billing and production calibration in hosted extensions.

## Iteration 5 rollout

| Change | Staging and rollback |
| --- | --- |
| 001-tenant-store.sql and 002-search-and-session.sql | Check existing policies and apply additive indexes before enabling readers. Check lock time in staging. Keep the indexes on rollback. |
| exceptions with Control, Reason, Approver, Expires and State | Enable the admin API first. Verify expiry and scoped reporting, then enable the drawer. Disable writes first on rollback. |
| evidence-versions with Evidence, Version, Object, Digest and Uploaded | Project existing encrypted history. Retain old objects. Compare sample and restore digests before switching the reader. |
| Audit Period start and Period end | Ship the date validator and sample selection together. Leave earlier periods empty. Preserve pinned request objects on rollback. |
| Vendor Public subprocessor | Default to private. Verify an administrator opts in and only a title is projected. Disable the projection first on rollback. |
| SCIM and reminders | Verify session revocation, proxy boundaries and deduplication before increasing the pilot group. Keep revocation active during rollback. |

## Iteration 6 rollout

| Shared change | Expand and switch | Rollback |
| --- | --- | --- |
| selfhost/sample-seed.mjs and sample routes | Inject the offline collector replay from selfhost/sample-replay.mjs into the sample builder. Keep the hosted flag off by default. No tenant migration or backfill. | Disable both web and API flags. |
| selfhost/public-paths.mjs | Build public navigation, sitemap and routes.json together. Check guide and sample flags on each web replica. No database change. | Restore the prior web image. |
| Audit sampling | Update admin clients and API together to use POST /api/audits/:id/sample before reserving /api/sample for public reads. | Revert the client and API together. |
| Credential report | Grant read access, verify report freshness, then add the check. | Remove the binding and grant. |
| Log groups | Grant the regional log service access to the three named groups, then enable key association. | Keep the old key readable until retention expires. |
| Hosting and exports | Enable intake only after checking from and v at the destination. Keep checksums local. | Unset the destination. |
| Release inventory | Strip author contacts from both dependency inventories before packaging. | Stop packaging on a contact finding. |

## Risk and identity rollout for Cloud

1. Replay synthetic exports against the shared model. Keep original field keys and verify that missing residual scores stay unassessed. Compare both matrices, risk links and remediation owners. Keep production calibration, loss models and billing in Cloud adapters.
2. Exercise all six provider and protocol combinations with signed fixtures. Require a trusted bridge for Workspace directory push. Gate the pilot on revocation, scoped search and session isolation in one database.
3. Pilot the shared RiskRegister and encrypted handoff with synthetic tenants behind a Cloud feature flag. Compare restored object manifests, search results and audit samples before broadening access. Disable the flag and retain prior key versions if any check fails. This plan authorizes no deployment.

## Audit readiness and treatment changes for the next pilot

1. Ship the shared audit-period reader and risk-register action rule behind the pilot flag. No DDL or backfill is needed. Check the migration 002 indexes and run the cross-tenant read and write probes with the runtime role before enabling traffic.
2. Upgrade API instances first. Compare eligible counts and historical object selections on synthetic audits. Verify that a failed draw writes nothing and that a successful draw commits its seed, requests and event together. Recheck the downloaded manifest independently.
3. Enable the readiness panel after all instances return eligibility. Confirm that updating a residual score leaves a closed treatment closed. Pause rollout on a mismatch, disable the UI flag, then restore the prior API image. Preserve the recorded draws and key versions.

## Iteration 8 compatibility checks

| Change | Pilot check |
| --- | --- |
| selfhost/audit-period.mjs | Compare explainPopulation and reasonCodes for both date boundaries. Keep the populationReader projection free of object handles. |
| selfhost/risk-register.mjs | Compare needsTreatmentAction with an edited plan and a repeated save. |
| Action errors | Serve code, message and fix before enabling client links. |
| Search | Allow the startup backfill for the new audit terms. Verify sample and audit pack against staff and scoped accounts. |
| Setup checklist | Compare counts with the same tenant's records. A recent export alone cannot confirm a backup schedule. |
| Identity | Keep the optional Workspace reader disabled until the operator verifies its domain and deactivation behavior. |
| Libraries | Use the same standard framework names and exclude proprietary catalogs. |

## Iteration 9 staged rollout

1. Release the shared risk decision rules and audit population reader to a pilot tenant. The existing records table and migration 002 indexes cover risks, actions, receipts and approvals. No DDL or bulk rewrite is needed. Keep production calibration, loss models, billing and managed operations in the hosted service.
2. Roll out API readers across all replicas before enabling writes. Preserve the new revision, acceptedBy, acceptedAt, recordedAt, evidenceTitle, object and mode fields in every export and import. Old samples default to file draws. Legacy risk acceptances require a fresh save and approval. Never infer approval from the response field.
3. Enable mapping receipts and administrator approvals for the pilot after all writers are upgraded. Compare tenant isolation, scoped auditor downloads, duplicate mappings, UTC expiry and encrypted restore checksums. Confirm missing files do not raise coverage. Monitor request counts and 409 responses without logging record contents.
4. Enable the UI for successive cohorts after comparing the pilot with self-host results. On rollback disable new writes and retain compatible readers for receipt packs. Keep object versions and history. Do not revert to an API that labels a receipt as uploaded evidence.

5. Upgrade the Trust Center invite reader before issuing document scopes. Reissue older guest links after mailbox verification. Confirm rule revocation, explicit confidentiality acceptance, per-document audit events and denial of later publications. Keep CRM enrichment disabled until the operator approves the destination and the domain sharing policy.

## Release candidate lockstep checklist

Use this table when the 0.2.0 release candidate is staged for CISOKit Cloud. It lists every shared-core module from `selfhost/shared.mjs`, plus the edition adapters whose behavior Cloud must match. Staged only: nothing here authorizes a Cloud deployment without Tim's approval.

| Module | Cloud change | Gate before widening the pilot |
| --- | --- | --- |
| `selfhost/model.mjs` | Adopt record kinds, fields, choices and the route list | Every Cloud route for these kinds loads for admin, editor, viewer, auditor and guest |
| `selfhost/catalog.mjs`, `selfhost/libraries.mjs`, `selfhost/sample-seed.mjs` | Ship the same illustrative starter set and standard framework names | Starter ids are stable, so a repeat seed adds nothing. No proprietary catalog is added |
| `selfhost/coverage.mjs` | Use the same map once, satisfy many coverage | Coverage for a synthetic tenant matches the self-host result. Receipts never raise coverage |
| `selfhost/sampling.mjs`, `selfhost/audit-period.mjs` | Same seeded draw, population reader and the separate `files` and `requests` modes | Repeat a draw from its seed and population ids. Old samples default to file draws |
| `selfhost/risk-register.mjs` | Same inherent and residual scoring interface, acceptance status and POAM action sync. Cloud supplies its production calibration through an adapter | Matrices agree for illustrative calibration. Production weights stay in Cloud and never enter the shared module |
| `selfhost/policy.mjs`, `selfhost/workflows.mjs` | Same policy approval, Trust Center request, campaign and revocation rules | Two concurrent decisions on one request cannot both succeed. Revocation ends linked access |
| `selfhost/search.mjs` | Same staff and scoped search projection | Auditor and guest searches return only their scope |
| `selfhost/sso-presets.mjs` | Same Okta, Google Workspace and Microsoft Entra ID presets | All six provider and protocol combinations pass with signed fixtures. Workspace directory push still requires a trusted bridge |
| `selfhost/trust-access.mjs` (edition adapter) | Match allowlist rules and approval scope. Cloud may supply its own CRM connection | CRM enrichment stays off until the tenant approves the destination and domain sharing |
| `selfhost/scim-gate.mjs` (edition adapter) | Match the guard order: query credential 400, missing bearer 401, source network 403, rate limit 429, digest 401 | Watch 403 and 429 counts on the canary tenant before expanding |

Database: the self-host schema runs the app role without BYPASSRLS and with forced row level security, checked by `selfhost/test-rls.ps1`. Cloud must run the same negative cross-tenant probes with its runtime role before any pilot traffic. No DDL beyond the existing migrations is needed for the modules above.

Rollout order: readers on every replica first, then writers for one synthetic pilot tenant, then cohorts. Roll back by disabling new writes and keeping compatible readers. Managed hosting, billing, production scoring and loss models stay Cloud-only.

## Written evidence pilot

Deploy readers for form, practice and excluded before writers. Preserve these additive fields in archives. Compare versionsFor, atPeriodEnd and explainPopulation across uploads and written statements. Exclude practice records from regular draws and coverage. Rebuild staff search terms with the new marker. Roll back by disabling new writes and retaining compatible readers until all pinned samples expire.
