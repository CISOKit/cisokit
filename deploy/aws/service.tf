variable "image" {
  type = string
  validation {
    condition     = can(regex("@sha256:[0-9a-f]{64}$", var.image))
    error_message = "Use an approved immutable image."
  }
}
variable "origin" {
  type = string
  validation {
    condition     = can(regex("^https://[a-zA-Z0-9.-]+$", var.origin))
    error_message = "Supply an HTTPS origin without a trailing slash."
  }
}
variable "tenant_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9a-f-]{36}$", var.tenant_id))
    error_message = "Pin the instance UUID."
  }
}
variable "enable_service" {
  type    = bool
  default = false
}
variable "identity" {
  type    = map(string)
  default = {}
  validation {
    condition     = alltrue([for k in keys(var.identity) : contains(["SSO_PROVIDER", "SSO_PROTOCOL", "SSO_DOMAIN", "SSO_JIT", "SSO_DEFAULT_ROLE", "SCIM_SOURCE_CIDRS", "SSO_GROUPS_CLAIM", "SSO_GROUP_ROLES", "OKTA_ISSUER", "ENTRA_TENANT_ID", "OIDC_CLIENT_ID", "SAML_ISSUER", "SAML_ENTRY_POINT", "MANAGED_HOSTING_URL"], k)])
    error_message = "Only public identity settings belong here."
  }
  validation {
    condition = !(contains(["okta", "entra_id"], lookup(var.identity, "SSO_PROVIDER", "")) ||
      (lookup(var.identity, "SSO_PROVIDER", "") == "google_workspace" && contains(keys(var.identity), "SCIM_SOURCE_CIDRS"))) || alltrue([
        for network in split(",", lookup(var.identity, "SCIM_SOURCE_CIDRS", "")) :
        can(cidrhost(trimspace(network), 0)) && try(tonumber(split("/", trimspace(network))[1]) > 0, false)
    ])
    error_message = "Supply approved SCIM_SOURCE_CIDRS for Okta, Entra ID or a Google Workspace bridge. Unrestricted networks are refused."
  }
}
data "aws_region" "current" {}
locals {
  trust         = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "ecs-tasks.amazonaws.com" } }] })
  sample_mode   = "off"
  common        = { SAMPLE_WORKSPACE = local.sample_mode, TENANT_ID = var.tenant_id, KMS_KEY_ID = aws_kms_key.data.arn, EVIDENCE_BUCKET = aws_s3_bucket.evidence.id, AWS_REGION = data.aws_region.current.name }
  google_bridge = lookup(var.identity, "SSO_PROVIDER", "") == "google_workspace" && contains(keys(var.identity), "SCIM_SOURCE_CIDRS")
  secret_names  = concat(["DATABASE_URL", "ADMIN_HASH"], lookup(var.identity, "SSO_PROTOCOL", "") == "oidc" ? ["OIDC_CLIENT_SECRET"] : [], lookup(var.identity, "SSO_PROTOCOL", "") == "saml" ? ["SAML_CERT"] : [], contains(["okta", "entra_id"], lookup(var.identity, "SSO_PROVIDER", "")) || local.google_bridge ? ["SCIM_TOKEN_HASH"] : [])
}
resource "aws_iam_role" "runtime" { assume_role_policy = local.trust }
resource "aws_iam_role" "execution" { assume_role_policy = local.trust }
resource "aws_iam_role_policy_attachment" "pull" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role_policy" "read_config" {
  role = aws_iam_role.execution.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = aws_secretsmanager_secret.config.arn },
    { Effect = "Allow", Action = "kms:Decrypt", Resource = aws_kms_key.data.arn, Condition = {
      StringEquals = {
        "kms:ViaService"                  = "secretsmanager.${data.aws_region.current.name}.amazonaws.com"
        "kms:EncryptionContext:SecretARN" = aws_secretsmanager_secret.config.arn
      }
    } }
  ] })
}
resource "aws_iam_role_policy" "data" {
  role = aws_iam_role.runtime.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["kms:Encrypt", "kms:Decrypt"], Resource = aws_kms_key.data.arn, Condition = {
      StringEquals = { "kms:EncryptionContext:tenant" = var.tenant_id, "kms:EncryptionContext:purpose" = "cisokit-data" }
      StringLike   = { "kms:EncryptionContext:version" = "?*" }
    } },
    { Effect = "Allow", Action = ["kms:GenerateDataKey", "kms:Decrypt"], Resource = aws_kms_key.data.arn, Condition = {
      StringEquals = { "kms:ViaService" = "s3.${data.aws_region.current.name}.amazonaws.com" }
      StringLike   = { "kms:EncryptionContext:aws:s3:arn" = "${aws_s3_bucket.evidence.arn}/${var.tenant_id}/*" }
    } },
    { Effect = "Deny", Action = "s3:*", Resource = [aws_s3_bucket.evidence.arn, "${aws_s3_bucket.evidence.arn}/*"], Condition = { Bool = { "aws:SecureTransport" = "false" } } },
    # Normal uploads omit both headers and inherit the bucket default. Prevent overrides.
    { Effect = "Deny", Action = "s3:PutObject", Resource = "${aws_s3_bucket.evidence.arn}/*", Condition = {
      Null = { "s3:x-amz-server-side-encryption" = "false" }
    } },
    { Effect = "Deny", Action = "s3:PutObject", Resource = "${aws_s3_bucket.evidence.arn}/*", Condition = {
      Null = { "s3:x-amz-server-side-encryption-customer-algorithm" = "false" }
    } },
    { Effect = "Allow", Action = ["s3:ListBucket", "s3:GetEncryptionConfiguration", "s3:GetBucketVersioning", "s3:GetBucketPublicAccessBlock"], Resource = aws_s3_bucket.evidence.arn },
    { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject"], Resource = "${aws_s3_bucket.evidence.arn}/${var.tenant_id}/*" },
    { Effect = "Allow", Resource = "*", Action = [
      "cloudtrail:DescribeTrails", "cloudtrail:GetTrailStatus", "iam:GetAccountSummary", "iam:GetCredentialReport",
      "iam:GetAccountPasswordPolicy", "iam:ListUsers", "iam:GetLoginProfile", "iam:ListMFADevices",
      "iam:ListAccessKeys", "s3:GetAccountPublicAccessBlock",
      "ec2:GetEbsEncryptionByDefault", "ec2:DescribeSecurityGroups", "guardduty:ListDetectors",
      "guardduty:GetDetector", "rds:DescribeDBInstances"
    ] },
    { Effect = "Allow", Action = ["kms:GetKeyRotationStatus", "kms:DescribeKey"], Resource = aws_kms_key.data.arn }
  ] })
}
resource "aws_ecs_task_definition" "review" {
  family                   = var.name
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "1024"
  memory                   = "2048"
  task_role_arn            = aws_iam_role.runtime.arn
  execution_role_arn       = aws_iam_role.execution.arn
  container_definitions = jsonencode([for name in ["web", "api", "worker"] : {
    name                   = name
    image                  = var.image
    essential              = true
    user                   = "1000"
    command                = ["node", "selfhost/${name}.mjs"]
    portMappings           = name == "web" ? [{ containerPort = 8080, protocol = "tcp" }] : []
    environment            = [for k, v in merge(name == "web" ? { API_HOST = "127.0.0.1", SAMPLE_WORKSPACE = local.sample_mode, PUBLIC_ORIGIN = var.origin, TRUST_ALB = "true" } : tomap(local.common), name == "api" ? merge(var.identity, { PUBLIC_ORIGIN = var.origin }) : tomap({})) : { name = k, value = v }]
    secrets                = [for k in local.secret_names : { name = k, valueFrom = "${aws_secretsmanager_secret.config.arn}:${k}::" } if name == "api" || (name == "worker" && k == "DATABASE_URL")]
    readonlyRootFilesystem = true
    linuxParameters        = { capabilities = { drop = ["ALL"] } }
    mountPoints            = name == "worker" ? [{ sourceVolume = "tmp", containerPath = "/tmp", readOnly = false }] : []
    logConfiguration       = { logDriver = "awslogs", options = { "awslogs-group" = aws_cloudwatch_log_group.app.name, "awslogs-region" = data.aws_region.current.name, "awslogs-stream-prefix" = name } }
  }])
  volume {
    name = "tmp"
  }
}
# One-off schema and key bootstrap. Run it inside the private subnets before each service update and
# stop the rollout if it exits non-zero. CI never sees the database URL.
resource "aws_ecs_task_definition" "migrate" {
  family                   = "${var.name}-migrate"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "512"
  memory                   = "1024"
  task_role_arn            = aws_iam_role.runtime.arn
  execution_role_arn       = aws_iam_role.execution.arn
  container_definitions = jsonencode([{
    name                   = "migrate"
    image                  = var.image
    essential              = true
    user                   = "1000"
    command                = ["node", "selfhost/migrate.mjs"]
    environment            = [for k, v in local.common : { name = k, value = v }]
    secrets                = [{ name = "DATABASE_URL", valueFrom = "${aws_secretsmanager_secret.config.arn}:DATABASE_URL::" }]
    readonlyRootFilesystem = true
    linuxParameters        = { capabilities = { drop = ["ALL"] } }
    logConfiguration       = { logDriver = "awslogs", options = { "awslogs-group" = aws_cloudwatch_log_group.app.name, "awslogs-region" = data.aws_region.current.name, "awslogs-stream-prefix" = "migrate" } }
  }])
}
# Sessions and sign-in flows live in Postgres, so two tasks can serve traffic and a rollout keeps one up.
resource "aws_ecs_service" "review" {
  name                               = var.name
  cluster                            = aws_ecs_cluster.app.id
  task_definition                    = aws_ecs_task_definition.review.arn
  launch_type                        = "FARGATE"
  desired_count                      = var.enable_service ? 2 : 0
  deployment_maximum_percent         = 200
  deployment_minimum_healthy_percent = 50
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets          = local.private_subnets
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = false
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.web.arn
    container_name   = "web"
    container_port   = 8080
  }
  depends_on = [aws_lb_listener.tls, aws_iam_role_policy.read_config, aws_iam_role_policy.data, aws_iam_role_policy_attachment.pull]
}

resource "aws_ecr_repository" "review" {
  name                 = var.name
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = aws_kms_key.data.arn
  }
}
resource "aws_iam_role" "backup" {
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "backup.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}
resource "aws_iam_role_policy_attachment" "backup" {
  for_each = toset([
    "arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup",
    "arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForRestores",
    "arn:aws:iam::aws:policy/AWSBackupServiceRolePolicyForS3Backup",
    "arn:aws:iam::aws:policy/AWSBackupServiceRolePolicyForS3Restore",
  ])
  role       = aws_iam_role.backup.name
  policy_arn = each.value
}
resource "aws_iam_role_policy" "backup_keys" {
  role = aws_iam_role.backup.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["kms:Decrypt", "kms:GenerateDataKey", "kms:DescribeKey"], Resource = [aws_kms_key.data.arn, aws_kms_key.backup.arn] }
  ] })
}
variable "backup_retention_days" {
  type    = number
  default = 35
}
variable "enable_vault_lock" {
  description = "Lock the backup vault against early deletion. After 3 days the lock cannot be removed."
  type        = bool
  default     = false
}
resource "aws_backup_vault_lock_configuration" "recovery" {
  count               = var.enable_vault_lock ? 1 : 0
  backup_vault_name   = aws_backup_vault.recovery.name
  min_retention_days  = 7
  max_retention_days  = 365
  changeable_for_days = 3
}
resource "aws_backup_plan" "database" {
  name = var.name
  rule {
    rule_name         = "daily-database"
    target_vault_name = aws_backup_vault.recovery.name
    schedule          = "cron(0 5 * * ? *)"
    lifecycle { delete_after = var.backup_retention_days }
  }
}
# The database and the evidence bucket are backed up together into the vault under the backup key.
resource "aws_backup_selection" "database" {
  name         = var.name
  plan_id      = aws_backup_plan.database.id
  iam_role_arn = aws_iam_role.backup.arn
  resources    = [aws_db_instance.db.arn, aws_s3_bucket.evidence.arn]
  depends_on   = [aws_iam_role_policy_attachment.backup, aws_s3_bucket_versioning.evidence]
}
resource "aws_cloudwatch_metric_alarm" "unhealthy" {
  alarm_name          = "${var.name}-unhealthy"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  evaluation_periods  = 2
  namespace           = "AWS/ApplicationELB"
  metric_name         = "UnHealthyHostCount"
  period              = 60
  statistic           = "Maximum"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  dimensions = {
    TargetGroup  = aws_lb_target_group.web.arn_suffix
    LoadBalancer = aws_lb.edge.arn_suffix
  }
}
