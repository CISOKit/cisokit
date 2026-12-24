# AWS deployment kit

Check `deploy/aws` from the repository root with Terraform 1.9 or newer. These commands use the AWS provider and require no AWS credentials.

```sh
terraform fmt -check -recursive deploy/aws
terraform -chdir=deploy/aws init -backend=false
terraform -chdir=deploy/aws validate
terraform -chdir=deploy/aws test
```

Expect `Success! 8 passed, 0 failed.` from the mocked plans. Your AWS operator reviews and runs plan and apply. Start with zero service tasks. The first migration task should pull the intended image, connect as the runtime login and open the tenant key ring.

## Before your first plan

- [ ] Choose an isolated account and region. Protect remote state with encryption and locking. Confirm the regional ACM certificate covers the hostname or select its public validation zone.
- [ ] Decide whether to create networking. Check two zones, routes, HTTPS egress to identity and AWS endpoints, the allowed client network and private database connectivity.
- [ ] Reserve a tenant UUID. Identify the image digest, protected secret store, migration operator and alarm recipient.
- [ ] Register the identity app and callback. Plan how to create a limited database login after RDS is ready. Use the master login only for provisioning.
- [ ] Estimate regional charges for two tasks, database, load balancer, logs, backups, WAF and optional NAT traffic in your account. Set a budget before enabling the service.

Run `terraform -chdir=deploy/aws test` after provider initialization. The eight runs in `deploy/aws/review.tftest.hcl` use the mocked provider and plan only: an existing network before migration, a new two-zone network after migration, origin validation in a public zone, a refused missing certificate and zone, the check that sample mode stays off, refused missing SCIM networks for Okta and for Microsoft Entra ID, and the Google Workspace bridge. Review actual resource totals in the operator plan.

The mock runs check selected configuration and input guards. They cannot establish whether provisioning succeeds in a real account. Treat the operator's first plan in a new account as the first real test, and use [First account checks](#first-account-checks) and [First plan in a new account](#first-plan-in-a-new-account) before enabling the service.

The module has 70 resource blocks. The four backup policy attachments share one block. A new network adds 19 resources. Each optional subscription or vault lock adds one. Review every deletion, replacement and unexpected public endpoint.

### Walk the network before ordering capacity

Draw three paths on the change ticket. Give each one a source, destination, port and owner. When a task fails before Node starts, this is usually more useful than reading application logs.

1. **Client to edge.** The edge security group accepts TCP 443 from one IPv4 range. The listener forwards HTTP to IP targets on 8080. Its outbound rule covers that port across the VPC CIDR. The task group accepts 8080 only from the edge group. There is no port 80 redirect or hostname allowlist in the listener. Arrange host enforcement at your perimeter and check your requirements for encryption after TLS termination.
2. **Task to database.** Tasks may send TCP 5432 to the VPC CIDR. The database group only admits the app group. Plan a separate, controlled way for the database operator to reach RDS for provisioning. A laptop on the client VPN does not gain database access from `allowed_cidr`. Avoid attaching the app group to unrelated machines just to make a connection work.
3. **Task to dependencies.** Check name resolution and approved HTTPS paths for registry authentication, image layers, logs, Secrets Manager, S3, KMS and your chosen identity endpoints. Include the AWS APIs the worker reads. Check endpoint policies and return paths as well as routes. The module creates neither private service endpoints nor a filtering proxy. Adding a proxy address to a security group alone cannot direct application traffic through it.

With `create_vpc = true`, `network.tf` takes the first two available zone names and allocates subnet numbers 0 and 1 for private use, 8 and 9 for public use, adding four prefix bits. With the default /16 those are /20s. Check for overlap with VPNs and connected networks before approving. Public subnets route through an internet gateway and do not automatically assign public IPs. Both private subnets share a route table and a single NAT gateway in the first public subnet.

That last detail matters during an outage. Two task subnets can still lose the same outbound path. The database definition also makes no Multi-AZ request. If independent paths or database failover are required, resolve that in the infrastructure design before agreeing to a recovery time. An internal load balancer in a new VPC still needs a client route and working private name resolution. The module does not build your VPN.

For an existing network, supply both sets of subnets explicitly. The private subnet count check cannot tell whether the IDs are in distinct zones. Confirm VPC ownership, free addresses for overlapping task revisions, route table associations, network ACLs and how rejected packets will be investigated. The optional flow log only covers a VPC created here.

## What it creates

| File | Resources |
| --- | --- |
| `network.tf` | Optional VPC for a new account (`create_vpc = true`): two private and two public subnets, one NAT gateway, flow logs for rejected traffic, a default security group with no rules |
| `main.tf` | Data and backup KMS keys with rotation, versioned private evidence bucket with KMS default encryption, encrypted RDS Postgres 17 (not public, deletion protection, 14 day automated backups, logs exported), runtime secret, load balancer with TLS 1.2 and 1.3 policy, ECS cluster, log group |
| `service.tf` | ECR repository with immutable tags and scan on push, separate task and execution roles, Fargate task with web, api and worker on read-only root filesystems, one-off migration task, service with two tasks, 50 percent minimum healthy, rollback and an unhealthy target alarm, AWS Backup plan for the database and evidence bucket, optional vault lock |
| `edge.tf` | WAF web ACL on the load balancer with AWS common and known bad input rules plus a per IP rate rule, WAF logs with cookies and authorization redacted |
| `alarms.tf` | Encrypted SNS topic, alarms for target 5xx responses, refused sign-ins and application failures, an event rule for KMS key policy changes, disabling or deletion |
| `logs.tf` | Dedicated KMS key for the application, WAF and optional flow log groups |
| `outputs.tf` | `repository_url`, `load_balancer_dns`, `cluster`, `migrate_task`, `private_subnets`, `app_security_group`, `runtime_secret`, `alert_topic` |

## Inputs

Always supply `allowed_cidr`, `https_destinations`, `image`, `origin` and `tenant_id`. Choose a certificate path and network below.

| Variable | Notes |
| --- | --- |
| `create_vpc` | Defaults to `false`. Set to `true` to build a new network and ignore the next three inputs. |
| `vpc_id` | ID of your existing VPC |
| `private_subnets` | Set of at least two private subnet IDs in distinct zones for tasks and RDS in your VPC |
| `edge_subnets` | Set of load balancer subnet IDs in your VPC. Match their routes to your choice of public or internal access. |
| `public_edge` | `false` keeps the load balancer internal (VPN or private access). `true` uses public subnets; ingress stays limited to `allowed_cidr` |
| `allowed_cidr` | One IPv4 network allowed to reach HTTPS. A `/0` range is refused |
| `https_destinations` | Nonempty set of IPv4 CIDRs tasks may reach on 443: VPC endpoint ranges or your egress proxy for AWS APIs and the identity provider. A default route is refused |
| `certificate_arn` | Existing regional ACM certificate for your CISOKit host name. Leave empty to request one. |
| `route53_zone_id` | Public zone matching the origin. Used only without a certificate ARN. This adds three resources and requires operator approval for DNS validation. It does not create a traffic record. |
| `image` | Image reference ending in `@sha256:` and 64 lowercase hex digits, required even at zero tasks |
| `origin` | `https://` followed by the hostname only, without a port, path or trailing slash |
| `tenant_id` | A UUID you generate once and keep |
| `identity` | Public sign-in settings only, for example `SSO_PROVIDER`, `SSO_PROTOCOL`, `SSO_DOMAIN`, `OKTA_ISSUER`, `ENTRA_TENANT_ID`, `OIDC_CLIENT_ID`, `SSO_GROUP_ROLES`, `MANAGED_HOSTING_URL` |
| `enable_service` | Defaults to `false` (zero tasks). Set to `true` for two tasks after migration |
| `alert_email` | Optional role inbox subscribed to the alert topic |
| `enable_vault_lock` | Locks the backup vault after a three day grace period. Cannot be removed after that |
| `backup_retention_days` | Days AWS Backup keeps recovery points. Default 35 |
| `rate_limit` | General WAF limit per client IP over five minutes. Default 2,000 |
| `waf_signin_limit` | WAF limit for `/api/login` and `/sso/` paths per client IP over five minutes. Default 120, whole numbers from 100 to 2,000,000,000. Everyone behind one office NAT or VPN shares one address: use 300 for about 75 people signing in at once or 600 for about 150. See [Hardening](HARDENING.md#sign-in-traffic) |
| `vpc_cidr` | Address range for a new VPC when `create_vpc = true`. Default `10.40.0.0/16` |
| `name` | Prefix for resource names. Default `cisokit-review` |

For Okta and Entra ID, set `SCIM_SOURCE_CIDRS` in the identity map to the approved provisioning networks before rollout. Confirm the load balancer forwards the actual source address.

Keep secret values out of Terraform inputs, plans and state. The operator fills the Secrets Manager entry named by `runtime_secret` with `DATABASE_URL`, `ADMIN_HASH` and the fields required by the choices below.

### Decide which process gets each setting

`service.tf` selects JSON fields from one Secrets Manager entry at task launch. Check the field names against `local.secret_names` before starting anything. A missing field can prevent the container from starting even if you were planning to configure that feature later.

| Selection | Fields in addition to `DATABASE_URL` and `ADMIN_HASH` |
| --- | --- |
| `SSO_PROTOCOL = "oidc"` | `OIDC_CLIENT_SECRET` |
| `SSO_PROTOCOL = "saml"` | `SAML_CERT` |
| `SSO_PROVIDER` is `okta` or `entra_id` | `SCIM_TOKEN_HASH` plus approved `SCIM_SOURCE_CIDRS` in the public map |
| `google_workspace` with the CIDR key present | `SCIM_TOKEN_HASH` for the operator-managed bridge |
| `google_workspace` without that key | No SCIM digest binding. Review assignment and first sign-in provisioning explicitly. |

The Google bridge test sets `SSO_JIT = "false"`. Omitting the CIDR key is different from supplying an empty string. The validation checks networks, while the application has its own admission rules. Follow [identity setup](SSO_SETUP.md) for the actual provider settings. Check reachability from the directory separately from staff access. A single office CIDR on an internal listener may exclude your provisioner completely. Resolve that with the network owner without opening the edge to the world.

The API receives the selected fields and public identity map. Worker and migration receive only `DATABASE_URL` from the secret. Common settings supply the tenant, bucket, key ARN, region and disabled sample mode. Web uses the public origin, loopback API host, disabled sample mode and `TRUST_ALB=true`. Optional Compose collector credentials do not automatically appear in this task definition. Replacing a secret value requires starting fresh tasks to consume it.

### Read the permissions in both directions

The execution role pulls images and delivers logs. Its inline policy reads the runtime secret and constrains key decryption by the regional Secrets Manager service and secret ARN. If a task fails during secret injection, inspect that role first. The runtime role is shared by containers in the task and by the migration definition. Separating environment variables between containers does not create separate IAM principals.

For tenant key wrapping, the runtime grant requires the tenant, purpose `cisokit-data` and a nonempty version in the KMS encryption context. S3 uses a different grant through the regional service with an object ARN under the tenant prefix. Bucket keys are deliberately disabled so this context remains per object. The role denies insecure transport and explicit encryption overrides on upload. Preserve the bucket default and try a synthetic upload and download after any policy edit.

The role can list the bucket and inspect its settings. Get and put are scoped to the tenant prefix and the policy grants no object deletion. These restrictions live on the role. Review other principals separately. Inventory checks also have account-wide read permissions, including IAM and database descriptions. Review those even in an account where you only expect one workspace.

### Protect recovery before accepting writes

RDS uses PostgreSQL 17, `db.t4g.small` and 30 GiB of allocated storage. Review workload headroom and the automatic minor upgrade setting. The instance has deletion protection and a final snapshot identifier ending in `-final`. The data and backup keys and evidence bucket have Terraform destruction guards. Keep control of the state and configuration that declare those guards.

The backup rule named `daily-database` selects **both** RDS and the versioned bucket. Its schedule is `cron(0 5 * * ? *)`. Look for two successful recovery paths, then restore matching versions in isolation. A shared schedule does not make the two captures atomic. RDS automated retention of 14 days is separate from the vault lifecycle.

If considering vault lock, compare `backup_retention_days` with the lock bounds of 7 and 365 days. Review the retention cost, recovery role and key lifecycle before enabling it. The change window is three days. The backup role has four managed policy attachments covering backup and restore, plus key permissions on the data and backup keys. Prove the actual restore principal can recover an older object and open its record before relying on this arrangement.

## Operator sequence

### Prepare an account-specific working directory

Only the operator runs account commands. Use a protected deployment checkout with the reviewed backend configuration. The supplied root declares no remote backend. Verify the selected account, region, state location and locking before initializing for a real plan. Keep variable files and saved plans in a restricted directory outside source control. Relative paths passed after `-chdir` resolve from the module directory.

The following shell example assumes an existing private directory named `cisokit-deploy` under the operator's home, with `cisokit.tfvars` already prepared. Use an approved immutable image reference even for the zero-task plan. The digest validation runs before the new repository exists. If the final image must be published there first, use a reviewed bootstrap reference with service disabled, then repeat the disabled plan with the final reference.

```sh
set -eu
work="$HOME/cisokit-deploy"
terraform -chdir=deploy/aws init -lockfile=readonly
terraform -chdir=deploy/aws plan -var-file="$work/cisokit.tfvars" \
  -var='enable_service=false' -out="$work/base.plan"
terraform -chdir=deploy/aws show "$work/base.plan"
```

Review the saved plan privately. Confirm zero desired tasks, the intended certificate path, no unapproved DNS writes, no replacements of persistent resources and no unexpected public access. The service resource exists at zero. Other infrastructure can incur charges immediately. After approval the operator applies that exact saved plan with `terraform -chdir=deploy/aws apply "$work/base.plan"`. Discard a stale plan and review a fresh one if anything changed.

### Provision the database and image

1. Use the RDS-managed master credentials for `dbowner` only in a protected provisioning session against `cisokit`. Create `cisokit_owner` as a non-login role and `app` as the restricted login. Neither should be superuser, create roles or bypass RLS. Permit the provisioning principal to assume the owner role. Keep `app` outside that membership.
2. Give the owner CREATE and USAGE on schema `public` and the login USAGE only. Check effective rights through PUBLIC and inherited grants. As the owner, run `selfhost/migrations/001-tenant-store.sql` then `selfhost/migrations/002-search-and-session.sql` in one transaction and grant SELECT, INSERT, UPDATE and DELETE on `records`, `tenant_keys` and `transient` to `app`. See [the owner workflow](UPGRADE.md#database-ownership). Configure `DATABASE_URL` for the login with `sslmode=verify-full` and verify certificate trust from the task.
3. Populate the JSON entry named by `runtime_secret` outside Terraform. A secret resource alone has no application values. Use the same tenant UUID for every revision. Changing it can make a healthy service appear empty.
4. Publish the reviewed build to `repository_url` through your approved operator process. Check the scan and record the registry digest. Update `image`, repeat the zero-task plan and apply after review if the digest changed. Verify the migration revision now refers to that digest.

### Run one migration and then admit traffic

Use `cluster`, `private_subnets` and `app_security_group` from the outputs to run one Fargate task with public IP assignment disabled. `migrate_task` is a family name. Select and record the exact reviewed revision, especially when several operators can register revisions. Watch the task through STOPPED and inspect the exit code of `migrate`. A successful run-task submission only means the request was accepted.

`selfhost/migrate.mjs` calls `initialize()`. The restricted login skips DDL. Initialization checks role membership and forced tenant policies, unwraps stored key versions or initializes the first, and backfills missing indexes. Require exit zero and investigate any `failed` event before proceeding. Never grant schema creation to get past this gate.

```sh
terraform -chdir=deploy/aws plan -var-file="$work/cisokit.tfvars" \
  -var='enable_service=true' -out="$work/service.plan"
terraform -chdir=deploy/aws show "$work/service.plan"
```

Confirm the only intended transition is to two tasks on the tested revision. After approval the operator uses `terraform -chdir=deploy/aws apply "$work/service.plan"`. Verify both targets healthy before the DNS owner routes the origin to `load_balancer_dns`. Certificate validation creates no traffic record. Test the actual hostname with certificate verification enabled, a pilot sign-in, a restricted account and a synthetic evidence round trip. Check for a new worker collection and verify alert delivery through `alert_topic`.

The storage, key rotation and bucket checks on System health read the bucket and key settings with the task role. Verify the reported settings against the intended bucket and key.

## Rollback

Review a plan with the previous digest and apply only after confirming schema and data compatibility. The ECS deployment circuit breaker requests rollback on deployment failure. At desired count two, 50 percent minimum healthy and 200 percent maximum allow one healthy task during replacement and up to four tasks. Neither setting guarantees availability. A healthy target runs a database probe and can still have broken SSO or object access. Never destroy the stack to roll back: the database, bucket and keys have `prevent_destroy` or deletion protection. For recovery see [backup and disaster recovery](BACKUP_AND_DR.md).

On a later upgrade, changing `image` updates both definitions and can advance a running service immediately. Arrange a staged migration revision or an approved outage with writers stopped before changing it. Setting `enable_service=false` on a live stack scales it to zero. See [Upgrade](UPGRADE.md#apply) before reusing the first-install sequence.

## Offline checks

`scripts/preflight.ps1` runs `terraform fmt -check` and `terraform validate` with the locked provider. The CI workflow also runs a Trivy configuration scan on HIGH and CRITICAL findings.

Use Terraform 1.9 or newer and the committed provider lock. The AWS constraint is `~> 5.100.0`. In a clean review checkout run `./scripts/bootstrap.ps1 -Target aws` or `sh scripts/bootstrap.sh aws`. Each script initializes with the backend disabled and the lock read-only, validates, then runs tests. Provider installation may require a cache or network access. No AWS credentials are needed for the mock plans.

Read failed assertions by run name. `existing_network_before_migration` also checks the WAF override of 300, strict request handling and per-object encryption. `new_network_after_migration` checks the optional network counts and vault configuration. The certificate pair tests the DNS branch and the missing-input refusal. The remaining four cover sample mode and SCIM selection. None exercise certificate issuance, task startup, actual key grants or recovery.

## Log access and credential reports

A dedicated key protects application, WAF and optional flow log groups. Its policy restricts the regional log service to those group ARNs. Keep the key available through log retention. Only enable trust in the last appended client address on a private web task behind the load balancer.

The worker reads the existing IAM credential report. Schedule generation separately. Missing, unreadable or older than 24 hours yields an error. Only counts of active root keys and console users without MFA reach staff.

### Route alarms to someone who can act

| Signal | Threshold in this module | First check |
| --- | --- | --- |
| Target 5xx | More than 10 in 300 seconds | Compare deployment time with web and API failures |
| Unhealthy hosts | Maximum above zero for two 60-second periods | Target reason, task exits and database connectivity |
| `denied` | More than 20 in 300 seconds | Provider changes, invites and shared client addresses |
| `failed` | At least one in 300 seconds | Identify the affected log stream and last successful operation |

The first, third and fourth treat missing data as non-breaching. Monitor missing telemetry independently. Application logs retain 30 days, WAF and optional reject logs 90. Review exported PostgreSQL logs separately. The WAF counts the common body size rule so evidence uploads can proceed. Other managed rules still apply.

The EventBridge pattern watches policy changes, disablement, scheduled deletion and rotation disablement for the **data and backup** key IDs or ARNs. Check management event delivery. Include the logs and alert keys in your wider monitoring. Confirm any email subscription and test the response path under operator control before handing over.

## First account checks

Before a real plan the operator checks regional address, load balancer and task quotas, access to associate the web ACL and permissions for the regional log service to use the encryption key. Confirm the certificate is issued in the load balancer region and that its names cover the selected origin. Pending validation requires the domain owner to verify the DNS record. Pause on any denied grant or quota error and keep service creation disabled until the migration task succeeds.

## First plan in a new account

These read-only checks are for the operator in the intended account and region. Some failures appear only when provisioning starts.

| Symptom | Operator check | Next step |
| --- | --- | --- |
| Tasks cannot start or an address cannot be allocated | `aws service-quotas list-service-quotas --service-code fargate` and the same command with ec2 | Check regional vCPU and Elastic IP headroom. Request capacity before rollout. |
| Regional firewall is unavailable | `aws wafv2 list-web-acls --scope REGIONAL` | Confirm region support and permissions. Keep the firewall enabled. |
| Key policy rejects a principal | `aws iam get-role --role-name ROLE_NAME` | Verify the role exists and the account and role path match. |
| Database version is unavailable | `aws rds describe-db-engine-versions --engine postgres` | Select an available version and repeat the compatibility test. |
| Certificate remains pending | `aws acm describe-certificate --certificate-arn CERTIFICATE_ARN` | Ask the DNS owner to verify validation records. Wait for issued status. |

Evidence objects use a separate rotating KMS key. The bucket policy requires explicit SSE-KMS headers naming that key. Existing objects can remain encrypted under the earlier data key; an operator should inventory their encryption keys and plan a copy-in-place re-encryption, preserving versions and validating recovery before removing old-key access. The operator must also test an AWS Backup restore into the original bucket, because its compatibility with the enforcement policy has not been verified.
