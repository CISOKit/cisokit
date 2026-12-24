# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.2.x release candidate | Security fixes |
| 0.1.x | No |

"Supported" means we intend to release security fixes for that line, on a best-effort basis. It is not a service level, warranty or support agreement. The software is provided under the PolyForm Shield License 1.0.0, including its No Liability section.

## Reporting a vulnerability

Report privately to the maintainers through the repository's private vulnerability reporting once the project is published. Until then, report to the CISOKit maintainer who gave you this package. Do not open a public issue.

Include the release, the affected route or file, the impact, and sanitized steps to reproduce. Never attach credentials, configuration dumps, raw database rows, identity assertions or customer evidence. Use synthetic data in examples.

We aim to acknowledge reports within 3 business days and to share a fix plan within 10 business days. These are goals, not commitments.

## Safe harbor

Good faith research on your own installation that follows this policy is welcome. Do not access data that is not yours, degrade shared services or keep data longer than needed to show the issue.

## Design summary

Envelope encryption with per tenant data keys wrapped by KMS or a local key, AES-256-GCM with AAD per record and object, blind indexes for lookups, forced row level security under an application role without BYPASSRLS, server-side roles, SCIM limited to configured source networks and rate limited per source, a redacting logger, and offline key rotation and crypto-shredding. Details: [architecture](docs/ARCHITECTURE.md), [threat model](docs/THREAT_MODEL.md), [hardening](docs/HARDENING.md).

## What has been verified

Tests and the local Docker review use synthetic data, mocked identity providers and mocked AWS plans. Check `.local-review/evidence-index.json` for what the current build covered, and treat any path it does not list as unverified in your environment until you have tested it.

| Area | How it is checked | Not covered |
| --- | --- | --- |
| Tenant isolation in PostgreSQL | `./selfhost/test-rls.ps1` runs synthetic SQL in a throwaway PostgreSQL 17 container with no network. As the app role (no superuser, no BYPASSRLS), it checks forced row level security on `records`, `tenant_keys` and `transient`, refused tenant reassignment, zero rows visible to another tenant, zero cross-tenant deletes and refused indirect BYPASSRLS membership | Your own RDS roles. Repeat the role checks in [Terraform](docs/TERRAFORM.md#operator-sequence) step 3 |
| Sign-in and SCIM | Mocked OIDC and SAML providers for Okta, Google Workspace and Microsoft Entra ID, SAML signature wrapping and comment injection cases, mocked SCIM provisioning and deactivation for Okta and Entra ID, and a synthetic bridge for Google Workspace | Any live identity provider or SCIM bridge. See [Provider parity](docs/SSO_SETUP.md#provider-parity) |
| Keys | Unit tests for data key rotation, wrapping key rewrap and crypto-shredding with an in-memory store, plus mock KMS failure and encryption context tests | A KMS-wrapped restore and key maintenance against a real database. Key maintenance is an operator task |
| Trust Center CRM lookup | Salesforce and webhook branches tested with simulated provider responses | Any live CRM |
| AWS module | `terraform validate` and eight mocked plan tests | A plan or apply in a real account |

The table describes the tests in this tree. Whether they passed for a given build is recorded only in that build's local review output.
