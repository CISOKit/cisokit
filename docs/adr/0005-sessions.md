# Sessions and sign-in

## Status

Accepted for local review.

## Context

The browser can start sign-in on one ECS task and return to another. A deployment can also replace the first task while the user is completing MFA. The callback needs the original request state, yet a second callback must never complete that same flow again.

Access can change during a session. A provisioned user may lose group membership, or an administrator may revoke a guest invitation while the guest still has a browser open.

## Decision

Keep flows and sessions in PostgreSQL `transient` storage. Token lookup uses a keyed digest. The encrypted value is bound to tenant, purpose and lookup. Store the flow for five minutes and consume it with a single DELETE RETURNING operation before finishing the callback. Check expiry, provider and protocol. OIDC uses state, nonce and PKCE. SAML checks RelayState and the original request identifier.

A successful ordinary login creates a session with a 30-minute idle interval. Touching it can extend expiry only up to 12 hours from `started`. The session cookie is HttpOnly and SameSite=Lax. The flow cookie uses SameSite=None. Secure depends on the configured HTTPS origin. Administrator test sign-in reports the resolution without creating a new session.

Resolve access on the server. An active provisioned account uses active directory groups. A missing account requires JIT and uses the groups received at sign-in. An inactive account is denied. Invite sessions are checked against the issuing record, expiry, revocation and any associated rule.

## Alternatives Considered

An in-memory flow store would tie callbacks to one process. Sticky routing would still leave replacement during sign-in unresolved. A long-lived cookie carrying a role would require an additional revocation mechanism to respond to directory changes.

## Consequences

A failed callback can consume the flow. Start a new sign-in instead of replaying it. The database is on the authenticated request path and session touches create writes. Monitor database pressure as sign-in traffic grows.

### Trade-offs

JIT group claims come from the session until the next sign-in. A fresh provider login is essential when testing claim changes. Separately exercise deactivation of a provisioned account with an existing browser session. Reload protected provider settings after a shell restart and keep them consistent across replicas.

## Code References

- [selfhost/api.mjs](../../selfhost/api.mjs) sets cookies, consumes flows and checks requests.
- [selfhost/auth.mjs](../../selfhost/auth.mjs) contains finishSignIn, roleFor and inviteRole.
- [selfhost/db.mjs](../../selfhost/db.mjs) implements remember, recall and purgeSessions.
- [selfhost/idp-matrix.test.mjs](../../selfhost/idp-matrix.test.mjs) exercises provider and role cases.
- [selfhost/saml.test.mjs](../../selfhost/saml.test.mjs) covers SAML handling.
