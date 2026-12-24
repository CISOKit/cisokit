# Self-host verification

## Iteration 5 evidence

Use the source digest to pair an authenticated run with its image. The review builds a full CycloneDX inventory from the installed root tree. It enumerates package names and versions inside the read-only image and keeps the matching components and dependency edges for the runtime inventory. Every runtime package must appear in the full inventory. Docker installs the production subset offline from that same lockfile.

In the dogfood report, inspect the onboarding counts and the four directory snapshots. A missing factor and an expired file open two actions. Repeating the failure creates no new actions. Recovery preserves the review history. The browser edits and approves a policy, rejects a stale acknowledgement, retries the current version concurrently and checks for one saved acknowledgement and one event. It also saves a risk response and verifies the residual score.

## Iteration 4 evidence

Run `npm run review:docker` from the repository root. Check that every step in `.local-review/review-run.json` succeeded and that the source digest agrees with `.local-review/evidence-index.json`. The package manifest lists each file and its SHA-256 digest.

- Check the tenant isolation rows for zero reads and writes across tenants. A denied insert should report SQLSTATE 42501.
- The directory check uses 12 synthetic accounts in the API container. Expect one stale account and one missing second factor. The fixture uses an in-memory transport and makes no provider calls.
- Search for `backup` as staff and confirm that both a policy and a guide appear. Check that an auditor cannot find another engagement and that a guest sees only guides.

## Earlier review

This review used an isolated local package, synthetic records and two disposable Docker Compose projects. The earlier hosted checkout and its test results describe a different tree. See [GRC inventory](GRC_INVENTORY.md) for the scope of this build.

| Check | Result |
| --- | --- |
| Installation | Clean npm ci with lifecycle scripts disabled succeeded |
| Application | TypeScript, direct Vitest, npm test, source checks and production Vite build passed. Read the current test count from .local-review/unit.json after running npm run review:docker. |
| Infrastructure | Compose configuration, application image build, service health, Terraform formatting and provider-backed validation passed. No AWS account was used. |
| Browser | All 22 routes in the self-host manifest and 25 bundled guides loaded. Check the four workspace bar charts, the published statement chart and the interactive risk matrix in the current report. The crawler recorded zero broken links, page errors or console errors. |
| Data protection | Two tenants in the same database, blocked cross-tenant write, live role changes, revocation, scoped auditor download, NDA recipient filtering and encrypted archive restore passed. |
| Reports | Sample pack, CSV, printable Auditor Portal and encrypted migration export passed. |
| AppSec | Source, copy and release boundary checks passed. The earlier dependency, secret, static and container scans belong to a previous build. Repeat those scans against the final package and image before release. |

The earlier integration run used `--parallel-review` with two disposable Compose projects. Its reports and media are under `.local-review/integration/`.

For a repeat run, build the image and follow the commands in [CLAUDE.md](../CLAUDE.md). The browser test selects two loopback ports at startup. Local evidence includes .local-review/dogfood.json, restore-drill.json, copy-report.json, sbom5.json and the media directory. Compare review-run.json with evidence-index.json and the image scan ID. Treat missing or mismatched scan evidence as unverified. Keep this material out of distribution. The runner also exercises login and invitation acceptance outside the route manifest. It checks internal link destinations against the manifest and opens representative downloads. Browser requests to the reserved hosting destination are intercepted locally. The tests check the link parameters and absence of request bodies, cookies and referrers.

## Remaining verification

Live identity-provider and SCIM interoperability, production-scale search, external hosting intake, AWS provisioning and failover remain unverified. No key maintenance command ran. Crypto tests use disposable in-memory material. Recheck dependencies and the image whenever the package changes. These results do not establish full parity with the hosted product.

## Review artifacts

Use `node scripts/selfhost-release.mjs --builder` for an isolated builder copy if a separate review is using the default package. Run `node scripts/selfhost-check.mjs --copy-report` to generate `.local-review/source-security.json` and `.local-review/copy-report.json`. Compare the authenticated report at `.local-review/dogfood.json` with the current route list, image digest and capture dates. A public landing page crawl alone cannot verify staff workflows.

## Static review scope

The source check contains detection expressions for unsafe rendering, process execution and credential formats. Matching that expression as executable code is a scanner false positive. The previous index bundle line 148 finding corresponds to the rendering runtime. In the rebuild, lines 151 to 158 include the DOM property list, input validation and raw HTML property handling. The source check rejects that property in application code. Generated line numbers change with the build. Scan the source and dependencies as well as the built image. The Help viewer renders text and approved local links. Recheck any new HTML injection path before release.

The release builder replaces only its generated .local-review/release directory. Scan this allowlisted package separately from draft, media and build output directories. The copy report records paths, line numbers and counts without copying matched text. The AppSec workflow runs on pull requests, pushes to main and manual dispatch. It grants read access to repository contents, disables persisted checkout credentials and pins its actions. Its plan tests use a mocked AWS provider.

For the iteration 5 browser build, an isolated hidden source map reproduced the production JavaScript byte for byte. All 13 raw HTML property matches mapped to the installed React DOM production renderer. No application module contributed a match. Keep the application source rule active. Rebuild the map and repeat the attribution after dependency or bundle changes. Never serve review maps from the web image.
