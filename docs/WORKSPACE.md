# Working in CISOKit

Choose a task or open [Search records and guides](SEARCH_AND_DOCS.md). Press Ctrl+K or Command+K and try `backup`.

## Start with a control

[Get started](guides/getting-started.md)

## Map evidence once

[Controls and evidence](guides/controls-and-evidence.md)

## Review a policy

[Policy versions and approvals](guides/policies.md)

## Review a vendor

[Vendors and risks](guides/vendors-and-risks.md)

## Prepare an audit

[Audits and auditors](guides/audits-and-auditors.md)

## Review access

[Access and people](guides/access-and-people.md)

## Share a statement

[Trust Center](guides/trust-center.md)

## Check a connection

[Automated checks](guides/integrations-and-ingest.md)

## Read a coverage result

[Workspace glossary](guides/glossary.md)

## Track a risk

[Risk assessment and treatment](guides/vendors-and-risks.md#track-a-risk)

To verify an extracted audit pack, run `sh verify-pack.sh` on macOS or Linux, or `powershell -ExecutionPolicy Bypass -File .\verify-pack.ps1` on Windows. Compare the download SHA-256 with the recorded pack event using a separate trusted channel. Mapping receipts are kept in the receipts folder.
