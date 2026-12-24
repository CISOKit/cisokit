# Shared behavior

## Status

Accepted for local review.

## Context

Suppose an auditor asks which evidence was available at the end of June. A replacement uploaded in July should not change the answer. A preview and a draw that each implement their own cutoff can disagree even while displaying the same control. Similar differences crop up in risk acceptance, policy review and the status a search result shows.

The portable part is the rule that chooses a version or evaluates a date. How a deployment authenticates the caller and fetches the history belongs to its integration code.

## Decision

Declare the portable module list as `sharedCore` in `selfhost/shared.mjs`. It includes the model, sample seed, catalog, coverage and libraries, sampling and audit periods, risk and policy logic, workflows, search and sign-in presets. Keep database clients, provider credentials and runtime configuration outside these modules. Pass data or a store interface into functions that need it.

For example, `versionsFor` deduplicates history by sealed object ID so a metadata edit cannot create another version. `atPeriodEnd` selects the last upload before the next UTC day. A caller supplies the file and history. The rule can be exercised with synthetic records and no live store.

Keep risk calibration illustrative. The five by five assessment multiplies the positions of recognized levels and returns null for a missing level. The acceptance decision checks required fields and the review date separately. A numeric score cannot substitute for an approval.

## Alternatives Considered

Duplicating rules in each UI makes later fixes easy to miss. Sharing the whole service would tie workflow code to one persistence and identity stack. A written parity checklist alone cannot catch a new import that silently brings an environment dependency into a shared function.

## Consequences

The source check requires each listed path in the parity plan. It rejects direct environment access, dynamic imports and require calls, and checks static imports against the shared list with an exception for `node:crypto`. That exception means a portable module need not run directly in a browser.

### Trade-offs

Passing lint establishes a dependency boundary. It cannot establish identical behavior in another deployment. For a change to period selection, exercise a file uploaded on the last day, a replacement the next day and a metadata-only edit. Check both preview and draw. Keep field keys stable so an older export can still supply the same inputs.

## Code References

- [selfhost/shared.mjs](../../selfhost/shared.mjs) names the contract.
- [scripts/selfhost-check.mjs](../../scripts/selfhost-check.mjs) verifies imports and parity-plan entries.
- [selfhost/audit-period.mjs](../../selfhost/audit-period.mjs) defines version selection and eligibility.
- [selfhost/risk-register.mjs](../../selfhost/risk-register.mjs) separates assessment and acceptance.
- [docs/CLOUD_PARITY_UPGRADE_PLAN.md](../../docs/CLOUD_PARITY_UPGRADE_PLAN.md) maps shared behavior to integration work.
