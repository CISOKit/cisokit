# Hardening checklist

Start with a pilot workspace and synthetic data. Ask a second operator to check the deployment from a staff device while you check it from the host. Those views often differ. A healthy local page tells you very little about which other listeners a client can reach.

Keep a dated record of the build, the network you tested from, expected and observed outcomes, and who owns each gap. Leave credentials, personal details and raw diagnostic output out of that record.

### Check the Linux host

These checks assume a Linux host using systemd and Docker Engine. Adapt the service and patch checks to the host you actually maintain. On Docker Desktop, assess the workstation and its Docker environment separately. Run shell examples from the repository root with the intended Compose project selected.

```sh
uname -r
systemctl is-active docker
systemctl --failed --no-pager
timedatectl show -p NTPSynchronized
df -h
df -i
ss -lnt
stat -c '%a %U %G' /var/run/docker.sock
docker info --format '{{json .SecurityOptions}}'
```

- [ ] Record the running kernel and compare it with your approved patch level. Check pending reboots, failed services and time synchronization. A skewed clock makes a short-lived SSO callback particularly hard to diagnose.
- [ ] Limit SSH and console access to named operators through your management network. Check emergency access in a second session before tightening firewall rules. Keep the host firewall active across restarts and compare its rules with the listeners above.
- [ ] Treat control of the Docker daemon as access to the workspace. Review socket ownership, group membership and remote daemon exposure. A world-writable socket or an unauthenticated remote listener is a reason to stop. For rootless Docker, check the actual user socket instead.
- [ ] Protect disks, swap, snapshots and backups. Check free inodes as well as bytes on the filesystem holding Docker data. Set capacity alerts early enough to complete an export and a separate restore. Never use volume pruning to make room on a live installation.
- [ ] Confirm Docker's security options include the expected seccomp policy. Review any host-specific overrides. Record how kernel and engine updates will be rehearsed and who verifies the next successful worker cycle.

### Inspect the running containers

Use narrow output formats. Full inspect output and rendered Compose configuration can include credentials. These examples use the default project selection. Supply the same project name used at startup if yours differs.

```sh
docker compose config --services
docker compose ps --all
docker compose port web 8080
for service in web api worker postgres store; do
  id=$(docker compose ps -q "$service")
  test -n "$id" || exit 1
  printf '%s ' "$service"
  docker inspect --format '{{.Config.User}} ro={{.HostConfig.ReadonlyRootfs}} caps={{json .HostConfig.CapDrop}} extra={{json .HostConfig.CapAdd}} security={{json .HostConfig.SecurityOpt}} pids={{.HostConfig.PidsLimit}}' "$id"
done
docker compose exec -T api node -e 'console.log(process.getuid(), process.getgid())'
```

Expect the one-shot `init` to finish successfully. All five long-running services should have a read-only root, ALL capabilities dropped, no added capabilities and no-new-privileges. The process limit is 256 except for `store` at 512. Node runs as 1000:1000, PostgreSQL as 70:70 and the store as 1000:1000. Use Node for the API check because the final image starts from scratch and carries no shell.

Inspect writable paths separately. The API and worker read `/run/local` through a read-only mount. PostgreSQL needs its data directory and the store needs `/data`. The worker writes `/tmp/heartbeat` after collection. A read-only root cannot protect a writable host mount added in an override. Remove unnecessary mounts, especially any Docker socket, and retest after recreating the containers.

## Network and TLS

- Keep Compose bound to 127.0.0.1. Put a TLS gateway in front for anything beyond one workstation.
- On AWS keep `public_edge = false` unless you need internet access, and set `allowed_cidr` to your office or VPN range. The load balancer uses the TLS 1.2 and 1.3 policy and drops invalid headers. The WAF adds managed rules and a per IP rate limit.
- Never publish the database, object store or api ports. Tasks run in private subnets; egress on 443 is limited to `https_destinations`.
- Keep Docker's default seccomp filter enabled. Verify that the API runs without added capabilities and with a read-only root filesystem.

### Test the route a person uses

- [ ] Expect `127.0.0.1:8080` from the port check unless you chose another `REVIEW_PORT`. Compare with `ss` and the gateway configuration. PostgreSQL and the evidence store use separate internal Compose networks. The API joins both. Keep unrelated workloads off those networks.
- [ ] From an approved client verify the configured HTTPS hostname. From a client outside the approved network verify that the same protected endpoint is unavailable. Check the firewall records for the expected decision. Use only machines and destinations you administer.
- [ ] Match `PUBLIC_ORIGIN` to the browser origin exactly, including a nonstandard port if applicable. Use HTTPS for SSO. Register `/sso/callback` at that origin. For the ordinary application writes behind the API origin check, a mismatched Origin produces 403. Preserve it through the gateway.
- [ ] Confirm the gateway routes `/api`, `/scim` and `/sso` through web. Test login, logout, a callback and a representative evidence upload. A gateway that drops POST bodies or applies a smaller limit may serve every static page successfully.

Replace the example hostname with the approved endpoint. Keep certificate verification enabled. Check the leaf name, chain, expiry, renewal owner and the route used to reload a renewed certificate.

```sh
host=review.example.org
openssl s_client -connect "$host:443" -servername "$host" \
  -verify_hostname "$host" -verify_return_error </dev/null
curl --fail --silent --show-error "https://$host/api/health"
```

The health route runs `SELECT 1` in a database transaction and returns `{"ok":true}` on success. It cannot prove the worker is collecting, a directory can provision or an older attachment decrypts. Test each path separately. On AWS the listener forwards HTTP on 8080 within the VPC. If your design requires TLS on that hop, address it before deployment.

## Headers

web sets a strict Content Security Policy (`default-src 'self'`, no framing, no base URI, no plugins), `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`. Add `Strict-Transport-Security` at the TLS gateway or load balancer.

Check the local response headers with `curl.exe -I http://127.0.0.1:8080/`. Confirm that framing is blocked and the referrer policy is present. Check that the TLS gateway adds Strict-Transport-Security.

On Linux, compare the same response at both layers. Filter output so a future cookie or redirect cannot land in a shared transcript.

```sh
for url in http://127.0.0.1:8080/ https://review.example.org/; do
  curl -fsSI "$url" | grep -Ei '^(HTTP/|content-security-policy:|referrer-policy:|x-content-type-options:|strict-transport-security:)'
done
curl -fsSI https://review.example.org/api/health | grep -i '^cache-control:'
```

Compare with `selfhost/web.mjs`. The policy allows inline styles and data images. Keep `frame-ancestors 'none'`, `base-uri 'none'` and `object-src 'none'` intact. Check for `no-store` on the API. Exclude authenticated routes from shared caches and disable body capture at debugging proxies.

## Verify the browser boundary

From a clean browser, check the HTTPS response for the content security policy, framing restrictions and content type protections. Verify the proxy rejects an unexpected host and that only the web listener is reachable from the client network. Enable strict transport security only after testing certificate renewal and recovery.

After a pilot login inspect cookie **attributes only** in browser developer tools. The `sid` cookie should be HttpOnly, Secure on an HTTPS origin, SameSite=Lax and scoped to `/`. The separate SSO flow cookie uses SameSite=None and a five-minute lifetime to support the callback. If Secure is missing, check the origin seen by the API before changing browser policy.

Review signed-out pages in a fresh profile. Look at public Trust Center statements and subprocessors, guide links and the sample workspace. Compose defaults `SAMPLE_WORKSPACE` to `on`. Set it to `off` for web and API if the tour should be absent. `PUBLIC_GUIDES=false` controls public navigation. Treat every bundled guide as public text regardless of navigation settings.

## Secrets

- No secret lives in this repository, a Terraform variable or state. Use your secret manager and the runtime secret.
- The operator passphrase is stored only as a salted scrypt verifier. The SCIM token only as a SHA-256 digest.
- Rotate the IdP client secret, SCIM token and operator passphrase on a schedule and after staff changes.
- Put `TRUST_CRM_TOKEN`, `GITHUB_TOKEN` and `OKTA_CHECKS_TOKEN` only in protected configuration. Give each a read-only scope.

For each secret, list the process that consumes it, its custodian, expiry, last replacement test and revocation method. Keep the list free of values. Compare `.env.example` with the actual service environment names in `docker-compose.yml`. For example, the optional Google directory reader runs in the worker. Giving a credential to the API alone cannot configure that reader.

After loading protected settings into the operator shell, run `node selfhost/config-check.mjs`. It checks the saved provider selection and reports missing or invalid names. A successful check cannot establish that a provider accepts the client secret. Recreate the affected processes with the reviewed configuration, complete a pilot flow and revoke the superseded credential through its owner. Do not paste a rendered configuration into a ticket.

## Keys and encryption

- Prefer KMS. The local key file lives in its own volume; anyone with host administrator rights can read it.
- Rotate the data key at least yearly (`key-rotation` check). Rehearse rotation on a restored copy first.
- Never delete key material to troubleshoot startup.

### Verify the two key lifecycles

- [ ] Check the data key age and KMS rotation separately. The `key-rotation` check fails when the whole-day age exceeds 365. KMS rotation alone does not advance the application key version.
- [ ] On AWS compare the actual bucket default with the intended data key, check all public access blocks and versioning, and keep bucket keys disabled for the per-object grant. Verify the runtime principal can open an old file and round-trip a new synthetic file. A storage canary exercises a dedicated object.
- [ ] Keep the backup key and every wrapping key needed by retained copies accessible to the designated recovery role. Rehearse with that role. Replacing `local` with a newly initialized volume cannot unlock a restored `pg` volume.
- [ ] Separate approval for key maintenance from routine deployment. Stop writers for operator maintenance and plan to sign in again. Database rotation and object resealing complete in different steps. Verify earlier versions and recovery copies before any retirement decision. See [key handling](adr/0002-envelope.md).

## Identity and access

- Require MFA in the IdP. Assign the CISOKit app only to the groups that need it.
- Keep `SSO_DEFAULT_ROLE=guest` or `none`; map groups explicitly. Treat a mapped admin group like the operator.
- Use SCIM where your provider supports it, so leavers lose access on the next request. Set `SCIM_SOURCE_CIDRS` to the provider's or bridge's published egress networks only. Requests from other addresses get 403 before the token is checked, and each source is limited to 60 requests per minute.
- Give auditors and NDA readers invite links with an expiry, and revoke them when the engagement ends.
- In Trust Center requests, use exact email or administrator-approved domain rules for automatic approval. Company name rules are manual review only.

The local operator has no built-in second factor. Limit access to a protected network with MFA at the gateway. Use named SSO accounts for routine work. Test the default role, group changes and deactivation with a pilot account before granting access.

### Run an admission test with two browser profiles

Keep an operator session in one profile while using the other for pilot accounts. See [SSO setup](SSO_SETUP.md) for provider details. Test sign-in resolves a role without creating a new session. Complete an ordinary sign-in too.

| Pilot case | Expected result |
| --- | --- |
| No directory entry, `SSO_JIT=false` | Access denied even with a mapped sign-in claim |
| Assigned JIT account with no matching group | Configured default. `none` denies, `viewer` grants viewer, otherwise guest |
| Active provisioned user with conflicting sign-in groups | Active directory groups determine mapped access |
| Deactivated provisioned user with an open browser | Existing access ends. Check a fresh request and a new sign-in |
| Auditor and two different guest recipients | Only assigned requests for the auditor and authorized statements for each guest |

Check that the provider actually sends the groups you mapped. Entra group overage indicators and group lists above 200 are rejected in `verifiedGroups`. For JIT users a session holds the groups received at login. Retest with a fresh sign-in after changing a claim. For provisioned users verify directory delivery before blaming the role map.

## Database

- Use an application role that is not a superuser and has no BYPASSRLS. The API refuses to start with either. Compose creates it that way, with tables owned by a separate non-login role.
- Require TLS to RDS (`sslmode=verify-full`).

Run the following in a fresh `psql` session as the actual application login using protected connection settings. The queries return metadata only.

```sql
SELECT has_schema_privilege(current_user,'public','CREATE') AS can_migrate,
       EXISTS (SELECT FROM pg_roles
         WHERE pg_has_role(current_user,oid,'MEMBER')
           AND (rolsuper OR rolbypassrls OR rolcreaterole
                OR rolname='cisokit_owner')) AS unsafe_membership;

SELECT relname, pg_get_userbyid(relowner) AS owner,
       relrowsecurity, relforcerowsecurity, row_security_active(oid) AS active
FROM pg_class
WHERE relnamespace='public'::regnamespace
  AND relname IN ('records','tenant_keys','transient')
ORDER BY relname;

SELECT tablename, policyname, permissive, cmd, qual, with_check
FROM pg_policies
WHERE schemaname='public'
  AND tablename IN ('records','tenant_keys','transient');
```

Expect two false values for a split-role installation, three tables owned by `cisokit_owner` and all three security flags true for each. Investigate any inherited membership even if the role uses NOINHERIT. Compare every policy with `001-tenant-store.sql`. The `tenant_scope` predicates use `NULLIF(current_setting('app.tenant',true),'')::uuid` on both reads and writes. Another permissive policy can widen access.

For RDS check the current connection with `SELECT ssl, version, cipher FROM pg_stat_ssl WHERE pid=pg_backend_pid()`. Require an encrypted session and separately confirm client hostname and trust validation. This query describes the connection running it. Repeat from the intended client context. The local Compose connection uses the internal database network and has no equivalent TLS configuration in `db.mjs`.

Use the isolated SQL review in `selfhost/test-rls.ps1` for cross-tenant checks. Never load its fixtures into a live database. The test changes tenant context and exercises forbidden writes as well as invisible rows. A zero count on an empty table alone proves little.

## Sign-in traffic

The AWS web firewall applies a separate limit to `/api/login` and every `/sso/` path, counted per client IP over five minutes. The default is 120. The general rate rule defaults to 2,000 over five minutes. Local password sign-in also allows eight attempts per minute at the API and locks a source after five failures in 15 minutes.

Everyone behind one office NAT or VPN shares one client IP. One SSO sign-in makes two counted requests: `/sso/start` and `/sso/callback`. Size `waf_signin_limit` for the busiest shared egress address:

```text
waf_signin_limit = people signing in within the same five minutes x 2 requests x 2 for retries
```

| Busiest shared address | Suggested `waf_signin_limit` |
| --- | --- |
| Up to 30 people at once | 120 (default) |
| 75 people at once | 300 |
| 150 people at once | 600 |

Round up, never below 120. Raising this limit does not bypass the general rate rule, the managed rules or the local lockout. Before rollout, compare peak sign-in traffic with the `sign-in-rate` WAF metric, test a normal sign-in from the shared address and repeat the test after any change.

The API also has a general 300-per-minute limiter after the health route. The local password path reserves attempts in PostgreSQL before verifying the password. Five outstanding reservations from one source or 20 across the tenant stop further attempts until capacity returns. Success clears that source's reservations. They expire after 15 minutes. Monitor these separately from WAF blocks.

## Logging

- Logs carry fixed event names and redacted fields. Do not log request bodies or credentials.
- Alert on `denied` and `failed` events (the AWS module does this) and keep logs for at least 90 days.

The Terraform application group retains 30 days by default. WAF and optional reject flow groups retain 90. If adopting the 90-day baseline above, arrange additional protected retention for application logs and check PostgreSQL exports separately. Test retrieval near the end of the retention period. Confirm the log key will still be available.

## Check what reaches the logs

Use a synthetic sign-in, a denied provisioning request and a directory change in an isolated test. Confirm the audit event identifies the operation and record without copying the directory profile. Check the gateway, application and monitoring logs separately, because application redaction cannot remove values already logged at the edge.

Keep request bodies, query strings, callback parameters, authorization headers and cookies out of access logs. The supplied WAF configuration disables request sampling and redacts query strings, cookies, authorization, forwarded addresses and temporary security token headers. Source IP metadata can remain. Restrict access and set retention accordingly. If a credential appears, restrict access to the logs and follow the [incident runbook](RUNBOOK.md).

## Check a rejected sign-in

Use a synthetic account outside the allowed domain. Confirm that sign-in fails and that the application log has no address, assertion, session identifier or request body. Restrict access to the API to the web proxy.

## Verify the entry point

Keep the API private. Only use TRUST_ALB on a web task reachable exclusively through the load balancer in append mode. Check that SCIM requests from outside the approved directory networks fail before token validation. Review logs for fixed event names and counts. Keep request bodies and identity assertions out of diagnostic captures.

In Compose, web substitutes the socket peer as the source. A reverse proxy can make every request look like one address. Never allow a shared proxy as a SCIM source unless it independently enforces the approved provisioning networks. In AWS, web chooses the last forwarded address. The API trusts one proxy hop. Verify that no client can reach either trusted hop by a shorter path.

In a synthetic provisioning test, distinguish an unapproved source (403 at the gate), an approved source with invalid bearer credentials (401) and exhausted capacity (429). Failed token attempts count. PostgreSQL coordinates the minute counters across replicas with a tenant limit of 600 alongside the per-source limit of 60. Record the decision and time only. An edge rejection may prevent the request reaching this gate at all.

## Supply chain

- Install with `npm ci --ignore-scripts` from the committed lockfile. Base images are pinned by digest.
- Check dependencies monthly and before each upgrade. Update through a reviewed change, never on the running host:

```powershell
npm audit --omit=dev --audit-level=high
npm outdated
```

- The CI workflow runs the source checks, semgrep, npm audit, an SBOM, the browser review, a TruffleHog secret scan, and Trivy on the image and Terraform. Fix high and critical findings before promotion, or record an exception with a reason and an expiry date.
- `npm run review:docker` runs ShellCheck on the shell scripts, Hadolint on the Dockerfile and zizmor on the workflow when each is installed, and records any missing tool as `unavailable` in `.local-review/review-run.json`. The CI workflow does not run these three. Unavailable means not checked: install the tool and rerun the review before promotion, and do not count it as a pass.
