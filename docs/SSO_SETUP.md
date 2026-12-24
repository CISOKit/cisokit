# Sign-in and directory setup

This is the only identity guide. It covers Okta, Google Workspace and Microsoft Entra ID, over OIDC or SAML, plus directory sync and deactivation. Each provider has its own section below with setup steps and the checks to run before admitting staff.

CISOKit has one pluggable sign-in adapter (`selfhost/auth.mjs`) with a preset for each provider. Okta and Entra ID can also push people and groups over SCIM 2.0. Google Workspace has no native SCIM client for custom apps, so it uses first sign-in provisioning or an operator-managed SCIM bridge. Configure one provider per instance and keep the local operator passphrase for recovery.

Settings come from the server environment only. Load them from your secret manager into the shell before `scripts/configure.ps1` (or `source scripts/configure.sh` on macOS and Linux), or into the AWS runtime secret. Never put them in a file in this repository.

## Check the setup screen

Choose Okta, Google Workspace or Microsoft Entra ID and select OIDC or SAML to see the matching configure command. Run it in the protected shell that will start the service. Restart the API, open Before admitting staff, then select Check again. Verify the displayed callback or assertion consumer URL before testing a second browser session. Keep the operator session open until sign-in and removal both work.

## Provider parity

| Capability | Okta | Google Workspace | Microsoft Entra ID |
| --- | --- | --- | --- |
| OIDC sign-in | Yes | Yes | Yes |
| SAML sign-in | Yes | Yes | Yes |
| Group to role mapping | Groups claim or SCIM groups | `groups` SAML attribute or OIDC claim you configure | App roles, group claims or SCIM groups |
| Directory push (SCIM 2.0) | Native, from the Okta app | Not native. Needs a SCIM bridge that you build or buy and operate | Native, from the Enterprise application |
| Deactivation ends an open session | Yes, when SCIM sends `active=false` | Only with a bridge, or with the scheduled directory check | Yes, when SCIM sends `active=false` |
| Tested in the local review | Mocked IdP and mocked SCIM | Mocked IdP and a synthetic bridge fixture | Mocked IdP and mocked SCIM |

**Google Workspace prerequisite.** Google Workspace cannot push people to a custom app over SCIM. CISOKit does not ship a bridge. Before you choose Google Workspace, decide which of these you will run:

1. First sign-in provisioning only (`SSO_JIT=true`). Restrict the app assignment to the right group or organizational unit first. Removing someone stops new sign-ins, but an open session continues until it expires unless you also enable the [scheduled directory check](#deactivation).
2. A SCIM bridge that your team operates and monitors. The review tests CISOKit's side of that contract with synthetic requests only. It does not test any particular bridge product or a real Workspace directory.

Neither option is turnkey provisioning. Okta and Entra ID provisioning is also verified only against mocked providers, so every provider needs the checks in its "Before admitting staff" list.

## Settings

| Name | When | Value |
| --- | --- | --- |
| `PUBLIC_ORIGIN` | Always for SSO | Exact HTTPS origin users open, no trailing slash |
| `SSO_PROVIDER` | Always for SSO | `okta`, `google_workspace` or `entra_id` (set by configure.ps1 or by sourcing scripts/configure.sh) |
| `SSO_PROTOCOL` | Always for SSO | `oidc` or `saml` (set by the configure script) |
| `SSO_DOMAIN` | Always for SSO | Lowercase email domain people sign in with |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | OIDC | From the provider app. The secret stays in the secret store |
| `OKTA_ISSUER` | Okta OIDC | Exact issuer, for example `https://example.okta.com/oauth2/default` |
| `ENTRA_TENANT_ID` | Entra ID | Directory (tenant) UUID. `common` and `organizations` are refused |
| `SAML_ENTRY_POINT`, `SAML_ISSUER`, `SAML_CERT` | SAML | Sign-in URL, IdP entity ID and signing certificate from the IdP metadata |
| `SCIM_SOURCE_CIDRS` | Okta or Entra SCIM, or a Google Workspace bridge | Required comma-separated IPv4 or IPv6 provider or bridge egress networks. Confirm the source seen through the trusted proxy |
| `SCIM_TOKEN_HASH` | Okta or Entra SCIM, or a Google Workspace bridge | Exactly 64 lowercase hex characters: the SHA-256 of the bearer token. The token itself goes only into the IdP or bridge |
| `SSO_GROUPS_CLAIM` | Optional | Token claim or SAML attribute that carries groups, for example `groups` |
| `SSO_GROUP_ROLES` | Optional | JSON map of group name to role, for example `{"CISOKit admins":"admin","Control owners":"editor"}` |
| `SSO_DEFAULT_ROLE` | Optional | `guest` (default), `viewer` or `none` for people with no mapped group |
| `SSO_JIT` | Optional | `true` lets people without a directory entry sign in (first sign-in provisioning) |
| `OKTA_CHECKS_TOKEN`, `IDP_MAX_ADMINS` | Optional, Okta | Read-only inventory checks. See [Optional Okta directory checks](#optional-okta-directory-checks) |
| `GOOGLE_DIRECTORY_TOKEN` | Optional, Google Workspace | Worker-only scheduled deactivation check. See [Deactivation](#deactivation) |

Service provider values to enter in every provider:

| Value | Setting |
| --- | --- |
| Redirect or reply URL | `PUBLIC_ORIGIN/sso/callback` |
| SAML entity ID and audience | `PUBLIC_ORIGIN/sso` |
| SCIM base URL | `PUBLIC_ORIGIN/scim/v2` |

Setup shows the callback and SCIM URLs for the running instance. Its preview lists setting names only and assumes SCIM for Okta and Microsoft Entra ID.

## Okta

1. In Okta Admin, create an app integration. For OIDC choose OIDC and Web Application. For SAML choose SAML 2.0.
2. OIDC: set the sign-in redirect URI to `PUBLIC_ORIGIN/sso/callback`, client authentication to client secret POST, and copy the client ID and secret. Set `OKTA_ISSUER` to the issuer shown on the authorization server you use. To send groups, add a groups claim filter on the app and set `SSO_GROUPS_CLAIM=groups`. CISOKit then requests the `groups` scope.
3. SAML: single sign-on URL `PUBLIC_ORIGIN/sso/callback`, audience `PUBLIC_ORIGIN/sso`, name ID format EmailAddress, attribute `email` mapped to `user.email`, optional group attribute statement `groups`. Sign both the response and the assertion. Copy the sign-in URL, issuer and certificate.
4. SCIM: enable SCIM provisioning on the app, base URL `PUBLIC_ORIGIN/scim/v2`, unique identifier `userName`, authentication HTTP Header with the bearer token from [Directory sync](#directory-sync). Enable Push New Users, Push Profile Updates, Deactivate Users and Push Groups.
5. Run `./scripts/configure.ps1 -Provider okta -Protocol oidc` (or `saml`).

**Before admitting staff with Okta**

1. Check the default role and restrict who can manage the mapped groups in Okta.
2. Assign a pilot account to a group mapped to viewer. Verify it can read controls and cannot save changes.
3. Remove the group mapping and confirm the pilot gets the default role after signing in again.
4. Unassign the pilot in Okta. After provisioning reports the deactivation, refresh the open session. The next protected request should be denied, and a fresh sign-in should fail.

## Google Workspace

1. OIDC: in Google Cloud console create an OAuth client of type Web application in a project owned by your Workspace. Add `PUBLIC_ORIGIN/sso/callback` as an authorized redirect URI. Set the OAuth consent screen to Internal. CISOKit pins the issuer `https://accounts.google.com` and requires `email_verified` and a hosted domain claim equal to `SSO_DOMAIN`.
2. SAML: in the Admin console open Apps, Web and mobile apps, Add custom SAML app. ACS URL `PUBLIC_ORIGIN/sso/callback`, entity ID `PUBLIC_ORIGIN/sso`, name ID Primary email, attribute `email` mapped to Primary email. Copy the SSO URL, entity ID and certificate into `SAML_ENTRY_POINT`, `SAML_ISSUER` and `SAML_CERT`. Group membership can be sent as a `groups` attribute.
3. Provisioning: Google Workspace does not push accounts to custom apps over SCIM. Choose one of two modes:
   - First sign-in provisioning: set `SSO_JIT=true`, turn the app on only for the right organizational unit or group before the first sign-in, and choose `SSO_DEFAULT_ROLE`.
   - Trusted SCIM bridge that you operate: set `SSO_JIT=false`, `SCIM_TOKEN_HASH` and `SCIM_SOURCE_CIDRS`, and point the bridge at `PUBLIC_ORIGIN/scim/v2`. Confirm that removing an assignment sends `active=false`.
4. Run `./scripts/configure.ps1 -Provider google_workspace -Protocol oidc` (or `saml`).

**Before admitting staff with Google Workspace**

1. Check the default role and restrict who can manage the mapped groups.
2. Test a mapped and an unmapped sign-in.
3. Remove the app assignment and confirm that an unassigned user cannot start a new session.
4. Check existing sessions separately. Without a bridge, assignment removal alone does not end a session that is already open (see [Deactivation](#deactivation)). With a bridge, test session revocation right after deactivation.

## Microsoft Entra ID

1. OIDC: in Entra admin center register an application, single tenant. Add a Web redirect URI `PUBLIC_ORIGIN/sso/callback`, create a client secret, and add the optional `email` claim to the ID token. Set `ENTRA_TENANT_ID` to the directory ID. CISOKit pins the tenant specific issuer and checks the `tid` claim.
2. Groups: define app roles or emit group claims, then set `SSO_GROUPS_CLAIM` to `roles` or `groups`. With many groups Entra sends an overage marker instead of names, so prefer app roles or SCIM groups.
3. SAML: create an Enterprise application, non gallery. Identifier `PUBLIC_ORIGIN/sso`, reply URL `PUBLIC_ORIGIN/sso/callback`, claim `email` from `user.mail`. Set signing to sign SAML response and assertion. Copy the login URL, Entra identifier and certificate.
4. SCIM: on the Enterprise application open Provisioning, mode Automatic, tenant URL `PUBLIC_ORIGIN/scim/v2`, secret token the bearer token. Keep the default attribute mappings. CISOKit accepts the Entra style PATCH requests, enterprise department and manager, and ignores address and phone attributes without storing them.
5. Run `./scripts/configure.ps1 -Provider entra_id -Protocol oidc` (or `saml`).

**Before admitting staff with Microsoft Entra ID**

1. Check the default role and restrict who can manage the mapped groups or app role assignments.
2. Test a mapped and an unmapped sign-in.
3. Remove a test assignment, wait until the provisioning log shows the change was delivered, then retry the open session and a fresh sign-in. Both should be denied.

## Directory sync

Generate a random token of at least 32 bytes in your vault. Enter the token in the IdP or bridge. Store only its SHA-256 hex in `SCIM_TOKEN_HASH`.

In PowerShell 7 on a trusted workstation:

```powershell
$bytes = [byte[]]::new(32); [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
$token = [Convert]::ToHexString($bytes).ToLower()
Set-Clipboard $token   # paste into the IdP provisioning screen, then clear the clipboard
$env:SCIM_TOKEN_HASH = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($token))).ToLower()
Remove-Variable token, bytes
```

Store the digest in the secret store with the other settings. Never echo the token or keep it in history.

For Okta and Microsoft Entra ID, supply `SCIM_TOKEN_HASH` and `SCIM_SOURCE_CIDRS` when first sign-in provisioning is off. Setup distinguishes an available SCIM endpoint from a configured digest. A configured digest alone does not prove the provider can connect: push a test user, sign in, deactivate that user through SCIM and verify the next API request is denied.

CISOKit supports Users and Groups with create, read, filter (`userName`, `externalId` and `displayName` equality), paging, replace, PATCH (including no-path replace and member add and remove) and DELETE as deactivation. Unsupported paths return a SCIM error body with `invalidPath`. A login rename is refused with `mutability`. Every user also appears in People with status Active or Left, so access reviews and acknowledgement coverage use the directory. A retried PATCH that leaves the user unchanged does not create another audit event.

Provisioning validators, such as the Entra ID provisioning test, first read the discovery documents. They need the same bearer token and are read only:

| Path | Returns |
| --- | --- |
| `/scim/v2/ServiceProviderConfig` | PATCH and filtering supported (up to 200 results); bulk, sort, ETags and password change not supported |
| `/scim/v2/ResourceTypes` | User (with the enterprise extension) and Group |
| `/scim/v2/Schemas` | The User, Group and enterprise user attributes CISOKit stores |

The SCIM endpoint (`scim` in `selfhost/auth.mjs` and `selfhost/scim-gate.mjs`) checks each request in this order:

1. A credential in the query string gets 400. Send it only in the authorization header.
2. A missing `Bearer` header, or a provider without SCIM, gets 401.
3. The source address must be inside `SCIM_SOURCE_CIDRS`, or the request gets 403 before the token is compared. The API denies provisioning without an allowlist and rejects `/0` networks. Keep the API private behind one trusted proxy that appends the verified client address. Do not allowlist a shared reverse proxy.
4. Shared one-minute limits apply: 60 requests per source address and 600 per tenant, then 429. Failed bearer checks from allowed networks count toward both. Postgres holds the counters, so they are shared across replicas and restarts.
5. The bearer token must match `SCIM_TOKEN_HASH`, or the request gets 401.

On AWS with a Google Workspace bridge, include `SCIM_SOURCE_CIDRS` in the identity map and set `SSO_JIT` to false. The API task then expects `SCIM_TOKEN_HASH` in protected configuration. For assigned accounts using first sign-in provisioning, omit the network entry and set `SSO_JIT` to true.

## Replace a directory credential

The operator coordinates the change with the directory administrator. Pause sync, replace the protected bearer credential at the provider and configure its matching digest in the API environment. Restart the API, confirm the previous credential is rejected, then resume sync with one test user. Check People and the audit event before expanding the assignment. Do not include either value in the change record.

## Roles

| Role | Can do |
| --- | --- |
| Admin | Everything, including setup, exports, invites and Trust Center publication |
| Editor | Create and edit registers except audits, auditor requests, Trust Center and integrations |
| Viewer | Read every register and acknowledge policies |
| Auditor | Only requests assigned to their address, the sampled files and responses (invite link) |
| Guest | Public statements only for the default guest role. An approved guest invite unlocks matching NDA statements. No Auditor Portal access |

Resolution on each request: a deactivated directory entry denies access, then the highest role mapped from directory groups (SCIM) or token groups, then `SSO_DEFAULT_ROLE`. A provisioned account uses its active directory groups even if the sign-in assertion contains a different group. Single sign-on never grants the local operator. Auditors and NDA readers outside your company get invite links from Audit Manager and Trust Center requests instead of SSO.

## Check recipient scope

Auditors see only requests assigned to their address. A statement without a named recipient is hidden unless you choose Every approved reader. A named statement stays restricted to that address. Confirm the signed agreement before approving access. Revoke the invitation and verify the active session can no longer read the workspace.

## Verify before admitting staff

Run these checks for every provider, in addition to the provider checklist above. Use a low-privilege test account in your own directory, keep the local operator session open in one browser and test in a separate browser profile.

1. Open Setup and confirm the provider, callback URL, default role and group mappings.
2. Select Check identity settings to inspect discovery and signing key counts or the SAML certificate dates. Test sign-in opens a separate tab, shows the resolved identity, groups and role, and leaves your operator session intact. Close the tab after checking it.
3. Confirm a mapped person gets the expected role, an unmapped person gets the default role, and a wrong domain is refused.
4. Remove the test account's mapped group and confirm it falls back to the default role.
5. Deactivate the test account and retry both the existing session and a new sign-in. See [Deactivation](#deactivation) for what to expect per provider.
6. Check sign out and that a new sign-in starts a fresh flow.

Record the time and result without copying assertions, authorization codes or headers. Keep local recovery access until every check passes. Recheck default access and group mappings after any provider change.

The review uses mocked identity providers for OIDC and SAML on all three presets, plus mocked SCIM provisioning and deactivation for Okta, Entra ID and a Google Workspace bridge. These tests do not prove your own tenant is configured correctly, so the checks above are required.

## Deactivation

| Provider | How access ends | How to verify |
| --- | --- | --- |
| Okta | SCIM deactivation marks the person Left and the next request is denied | Unassign a test user, wait for the provisioning success, retry the open session and a fresh sign-in |
| Microsoft Entra ID | Same as Okta, once the provisioning cycle delivers the change | Check the provisioning log, then repeat both checks |
| Google Workspace with a bridge | The bridge sends `active=false` and the next request is denied | Remove the assignment and test session revocation immediately |
| Google Workspace without a bridge | Assignment removal stops new sign-ins only. An open session lasts up to 12 hours, with a 30 minute idle timeout | Test a fresh sign-in, or enable the scheduled directory check below |

For scheduled Google Workspace checks, supply `GOOGLE_DIRECTORY_TOKEN` to the worker through protected configuration. Use a read-only Directory users credential with complete visibility into `SSO_DOMAIN`. A partial view could sign out valid users. The operator must renew the access token and restart the worker when it changes.

The worker checks at startup and about every 15 minutes after a successful read. It ends matching SSO sessions for suspended or missing accounts and marks matching People records Left. It skips invite and operator sessions. Failed or empty reads make no changes. Investigate repeated worker failures and test with a suspended account. Removing app assignment alone does not suspend a directory account, so keep assignment restrictions and verify new sign-ins separately.

## Optional Okta directory checks

These checks read the Okta directory for inventory evidence. They are separate from sign-in and SCIM, and Google Workspace and Entra ID sign-in do not grant them.

Use a separate read-only administrator for inventory, with its own credential. Confirm the HTTPS origin in `OKTA_ISSUER` belongs to your organization, including for SAML. Supply `OKTA_CHECKS_TOKEN` to the API and worker through the protected environment. Leave it unset to skip inventory. Restart both services and run starter checks. Review the scope before enabling this on a large directory.

The reader compares active primary emails in `SSO_DOMAIN` with active provisioned users. It checks for an active second factor, counts users with active role assignments and flags 90 days without a login, using creation time for accounts that never signed in. `IDP_MAX_ADMINS` defaults to an illustrative five. Enrollment does not prove enforcement.

If the directory difference count is positive, compare active users in the configured domain with the users pushed through SCIM. Signing in alone does not create a SCIM record. A failed read is not evidence of zero differences.

Each pass reads up to 2,000 active users across the organization and makes up to two additional lookups per in-domain user, plus pagination. A 15 second deadline bounds each snapshot. Permission failures, timeouts and rate limits are errors. Oversized directories show Not run. Only counts and fixed messages enter evidence.

## Recover after a shell restart

The configure script saves only the provider and protocol selection, and which optional group, default role, provisioning and directory settings were present, in `.local-review/identity-selection.json`. It never saves values. Local preflight and bootstrap compare that selection with the current shell, and missing settings stop local bootstrap.

1. Reload the protected settings into the new shell.
2. Run `node selfhost/config-check.mjs`. It reports missing names only. A passing check validates format and presence, not connectivity.
3. Retry bootstrap.
4. To change providers on purpose, or to upgrade an older selection file, run the configure script again with the new provider and protocol.

Test sign-in and deactivation again before inviting more staff.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Callback refused | The redirect URI must match `PUBLIC_ORIGIN/sso/callback` exactly. Sign-in flows expire after five minutes |
| Identity rejected | Email domain equals `SSO_DOMAIN`; Google needs a verified email and hosted domain; Entra needs the configured tenant |
| SAML rejected | Response and assertion are both signed, the certificate matches, the clock is within five minutes and the audience is `PUBLIC_ORIGIN/sso` |
| Too many groups in the token | Filter the groups sent to this application. For Entra ID, you can also select the roles claim and map the app roles. CISOKit rejects incomplete group lists and lists over 200 entries |
| Everyone is a guest | Group names in `SSO_GROUP_ROLES` must match exactly; with SCIM the group must be pushed and the person a member |
| Many denials from one office | On AWS the WAF sign-in limit counts per client IP. See [Hardening](HARDENING.md#sign-in-traffic) for NAT and VPN sizing |
| SCIM returns 400 | Read `scimType` in the response body. `invalidPath` names an attribute this profile does not accept. A 400 can also mean a credential was sent in the URL; use the authorization header only |
| SCIM returns 401 | The IdP must send `Authorization: Bearer` with the token, and the digest in `SCIM_TOKEN_HASH` must match it. For Google Workspace, SCIM works only through an operator-managed bridge |
| SCIM returns 403 | The source is missing or outside `SCIM_SOURCE_CIDRS`. Verify provider egress networks and the last trusted proxy hop. Set this before upgrading an existing sync |
| SCIM returns 429 | A source or tenant reached its one-minute limit. Wait one minute before retrying. Apply an edge limit to unauthenticated traffic |

Logs carry event names only. They never contain assertions, codes, tokens or email addresses. Never paste a bearer token into diagnostics.
