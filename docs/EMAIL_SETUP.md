# Outbound email setup

Email is off by default. When EMAIL_PROVIDER is empty the mailer makes no DNS queries, connections or credential lookups. Unknown providers and incomplete configurations also stop delivery. Webhook settings are independent.

Set values in the API service's protected environment. Keep secrets out of source control, shell history, screenshots and support tickets. Set PUBLIC_ORIGIN to the exact HTTPS origin staff use without a trailing slash. Recreate the API service after changes. To turn email off, clear EMAIL_PROVIDER and recreate the service.

## Settings

All email settings start empty. Use one bare mailbox per address field. Display names and address lists are unsupported. PUBLIC_ORIGIN is required for delivery. HTTP is allowed only on localhost, 127.0.0.1 or [::1] for local testing.

| Setting | When to use it |
| --- | --- |
| EMAIL_PROVIDER | Choose smtp, microsoft-graph or ses. |
| EMAIL_FROM | Required sender mailbox authorized by your provider. |
| EMAIL_REPLY_TO | Optional mailbox for replies. |
| LOCAL_OPERATOR_EMAIL | Optional test destination and local operator recovery mailbox. Protect it with MFA. |
| LOCAL_PASSWORD_LOGIN | Empty allows local login with a valid ADMIN_HASH. Set to off to block local login, local sessions and recovery. Verify SSO access first. |
| SMTP_HOST, SMTP_PORT | Relay DNS name and port. An empty port selects 587. |
| SMTP_SECURE | Empty or auto selects implicit TLS on 465 and STARTTLS elsewhere. true forces implicit TLS. false requires STARTTLS. |
| SMTP_USER, SMTP_PASS | Set both for password authentication or leave both empty for an IP-authorized relay. |
| MS_GRAPH_TENANT_ID, MS_GRAPH_CLIENT_ID, MS_GRAPH_CLIENT_SECRET | Entra directory ID, application ID and secret value. |
| AWS_SES_REGION, AWS_REGION | SES region. The first setting takes precedence. Use it to keep mail separate from the general AWS region. |
| AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN | Optional credentials. Temporary credentials also require the session token. Prefer a role. These standard variables can affect other AWS clients. |
| AWS_CONTAINER_CREDENTIALS_RELATIVE_URI, AWS_CONTAINER_CREDENTIALS_FULL_URI | Runtime-provided container role endpoints. Leave blank on EC2 for instance profile credentials. |

## Google Workspace SMTP relay

1. In Google Admin, open Apps, Google Workspace, Gmail, Routing, then SMTP relay service. Add a rule for your sending domain. See [Google relay settings](https://support.google.com/a/answer/2956491).
2. Restrict senders to authorized accounts and allow only the API's fixed outbound IP. Require TLS.
3. Set EMAIL_PROVIDER to smtp, SMTP_HOST to smtp-relay.gmail.com and SMTP_PORT to 587. Set EMAIL_FROM to an allowed mailbox. Leave both credentials empty for IP authorization.
4. Recreate the API and test delivery. Other corporate relays must present a trusted certificate and support implicit TLS or STARTTLS. Password authentication requires LOGIN or PLAIN over TLS. Use Graph for Microsoft tenants that disable password authentication.

## Microsoft 365 and Entra ID

1. Register a single-tenant app in Entra ID. Record the directory and application IDs. Create a short-lived client secret and save its value in the protected environment.
2. Choose one authorization model. With [Exchange Online RBAC for Applications](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac), register the enterprise service principal in Exchange, create a management scope matching only the sender and assign Application Mail.Send to that principal within the scope. Remove any unscoped Entra Mail.Send grant because permissions are additive.
3. For an existing Application Access Policy deployment, restrict the app to a mail-enabled security group containing only the sender. In API permissions add Microsoft Graph, Application permissions, Mail.Send and grant tenant admin consent. An unrestricted grant can send as other mailboxes.
4. Verify authorization for the sender and denial for another mailbox with Test-ServicePrincipalAuthorization or Test-ApplicationAccessPolicy as appropriate. Allow time for propagation.
5. Set EMAIL_PROVIDER to microsoft-graph, EMAIL_FROM to the sender and all three MS_GRAPH settings. Recreate the API and test. The app uses client credentials and [Graph sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0) without saving a Sent Items copy.

## Amazon SES

1. Select a region in SES. Create and verify a sender identity there. For a domain, publish the supplied DNS records and check DKIM status.
2. In the sandbox, test with verified recipients. [Request production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) in that region before sending to other recipients.
3. Give the ECS task role or EC2 instance profile ses:SendEmail on the verified identity ARN. Limit ses:FromAddress to the sender. Give this permission only to the API workload.
4. Set EMAIL_PROVIDER to ses, AWS_SES_REGION to the verified region and EMAIL_FROM to the sender. Leave static keys blank for a role. The API tries explicit keys, a configured container endpoint, then IMDSv2 when no endpoint is set. Ensure the workload can reach its metadata service. Recreate the API and test.

## Test and send

Sign in as an administrator. On Setup or Hosting and support, find Outbound email. Check the provider and sender domain, enter a test recipient or use the operator mailbox, and choose Send test email. Check the inbox and spam folder. Provider acceptance does not guarantee inbox delivery.

Email is optional for auditor invitations, returned requests and Trust Center approvals. Verify the mailbox before sharing a private link. A returned request goes to the linked control owner or, when no owner is assigned, the requester. On Overview use Email overdue item owners for grouped overdue work and expired evidence. Use unique names or email addresses in People. Ambiguous and inactive assignments are skipped. On Access reviews assign reviewers first, then choose Email pending reviewers. Routine saves never start a mailing.

The Weekly Owner Digest remains a manual export. Email reminders include item types and dates only. A stored assignment that is already a mailbox can receive a reminder even without a People record. Check these assignments before sending.

### API reference

Use the configured origin for POST requests. The following operations require an administrator session.

| Method and path | Behavior |
| --- | --- |
| GET `/api/email/status` | Shows configuration, provider, sender domain and missing setting names. It does not test connectivity. |
| POST `/api/email/test` | Send JSON with a `to` mailbox or an empty object to use LOCAL_OPERATOR_EMAIL. |
| POST `/api/reminders/send` | Send `{"sendEmail":true}` for overdue email. An empty object selects the separate reminder webhook. |
| POST `/api/access/nudge` | Send an empty object to notify pending reviewers. |
| POST `/api/invite`, `/api/auditor/:id/return`, `/api/trust-requests/:id/approve` | Add `"sendEmail":true` to the normal action to notify the stored recipient. |

Tests, email reminder batches and reviewer batches each allow five requests per IP in ten minutes. Allow up to 15 seconds per message. Check `GET /api/data/events` for entries with `kind` equal to `email`. A sent outcome means the provider accepted the message.

## Operator recovery

Set LOCAL_OPERATOR_EMAIL only for a protected mailbox controlled by the operator. Recovery requires a valid ADMIN_HASH and enabled local login. LOCAL_PASSWORD_LOGIN=off disables local password sign-in and reset. SSO users recover through their identity provider.

Choose Forgot password? on the sign-in form. The response is the same for all submitted addresses. Only the newest link works, once, for 15 minutes. Use a password manager to generate a passphrase of 24 to 512 characters. Reset signs out all local operator sessions. The browser removes the fragment from the address bar. Do not forward the link or use mail link rewriting that strips fragments.

The public form posts `email` to `/api/password-reset/request`, then `token` and `newPassword` to `/api/password-reset/confirm`. Each endpoint allows five attempts per IP and 30 per tenant in ten minutes. A link requires the same operator mailbox, PUBLIC_ORIGIN and ADMIN_HASH used when it was issued.

The encrypted database override takes precedence over later ADMIN_HASH changes. To restore environment-based login during approved maintenance, stop the API, set a fresh ADMIN_HASH and use a restricted database session for this tenant. Run the following in psql after replacing the placeholder with the instance tenant UUID. This signs out all users and cancels pending resets. Restart the API and verify sign-in.

```sql
BEGIN;
SELECT set_config('app.tenant', '<tenant UUID>', true);
DELETE FROM records WHERE tenant=current_setting('app.tenant')::uuid AND kind='operator-credential';
DELETE FROM transient WHERE tenant=current_setting('app.tenant')::uuid AND purpose IN ('session','password-reset');
COMMIT;
```

## Troubleshooting and security

If the panel reports missing or invalid names, check the API environment and recreate the container. For TLS failures check the host, port, certificate chain and outbound firewall. For Graph check secret expiry and mailbox scope. For SES check region, sandbox status, role permissions and credentials. After repeated tests wait ten minutes. Check provider delivery reports for filtering and bounces.

The provider receives messages including private links. Protect provider access and retention accordingly. Email events contain metadata such as template, provider, recipient domain and outcome. They exclude full addresses, credentials, links and message content. A delivery failure leaves the saved decision or invite intact. Check events before retrying. See [Self-hosting](SELF_HOSTING.md) for deployment details.
