terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.100.0"
    }
  }
}
variable "name" {
  type    = string
  default = "cisokit-review"
}
variable "create_vpc" {
  description = "Create a two zone VPC for a new account. Leave false to use an existing network."
  type        = bool
  default     = false
}
variable "vpc_id" {
  type    = string
  default = null
}
variable "private_subnets" {
  description = "Existing private subnets in two zones. Ignored when create_vpc is true."
  type        = set(string)
  default     = []
}
variable "edge_subnets" {
  description = "Existing subnets for the load balancer. Ignored when create_vpc is true."
  type        = set(string)
  default     = []
}
variable "public_edge" {
  description = "Place the load balancer on public subnets. Ingress stays limited to allowed_cidr."
  type        = bool
  default     = false
}
locals {
  vpc_id          = var.create_vpc ? aws_vpc.main[0].id : var.vpc_id
  vpc_cidr        = var.create_vpc ? aws_vpc.main[0].cidr_block : data.aws_vpc.network[0].cidr_block
  private_subnets = var.create_vpc ? aws_subnet.private[*].id : tolist(var.private_subnets)
  edge_subnets    = var.create_vpc ? (var.public_edge ? aws_subnet.public[*].id : aws_subnet.private[*].id) : tolist(var.edge_subnets)
}
variable "certificate_arn" {
  type     = string
  default  = ""
  nullable = false
  validation {
    condition     = trimspace(var.certificate_arn) != "" || trimspace(var.route53_zone_id) != ""
    error_message = "Supply an existing certificate ARN or a public validation zone."
  }
}
variable "route53_zone_id" {
  type     = string
  default  = ""
  nullable = false
}
locals {
  request_certificate = trimspace(var.certificate_arn) == "" && trimspace(var.route53_zone_id) != ""
}
resource "aws_acm_certificate" "site" {
  count             = local.request_certificate ? 1 : 0
  domain_name       = lower(trimprefix(var.origin, "https://"))
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
}
resource "aws_route53_record" "validation" {
  count   = local.request_certificate ? 1 : 0
  zone_id = var.route53_zone_id
  name    = one(aws_acm_certificate.site[0].domain_validation_options).resource_record_name
  type    = one(aws_acm_certificate.site[0].domain_validation_options).resource_record_type
  records = [one(aws_acm_certificate.site[0].domain_validation_options).resource_record_value]
  ttl     = 60
}
resource "aws_acm_certificate_validation" "site" {
  count                   = local.request_certificate ? 1 : 0
  certificate_arn         = aws_acm_certificate.site[0].arn
  validation_record_fqdns = [aws_route53_record.validation[0].fqdn]
}
variable "allowed_cidr" {
  type = string
  validation {
    condition     = can(cidrnetmask(var.allowed_cidr)) && !endswith(var.allowed_cidr, "/0")
    error_message = "Restrict access to a review network."
  }
}
resource "aws_kms_key" "data" {
  description             = "CISOKit evidence and database"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  lifecycle { prevent_destroy = true }
}
resource "aws_kms_key" "evidence" {
  description             = "CISOKit evidence objects"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  lifecycle { prevent_destroy = true }
}
resource "aws_kms_key" "backup" {
  description             = "CISOKit recovery"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  lifecycle { prevent_destroy = true }
}
resource "aws_backup_vault" "recovery" {
  name        = var.name
  kms_key_arn = aws_kms_key.backup.arn
}
resource "aws_s3_bucket" "evidence" {
  bucket_prefix = "${var.name}-"
  lifecycle { prevent_destroy = true }
}
resource "aws_s3_bucket_public_access_block" "evidence" {
  bucket                  = aws_s3_bucket.evidence.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_versioning" "evidence" {
  bucket = aws_s3_bucket.evidence.id
  versioning_configuration { status = "Enabled" }
}
resource "aws_s3_bucket_server_side_encryption_configuration" "evidence" {
  bucket = aws_s3_bucket.evidence.id
  rule {
    bucket_key_enabled = false
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.evidence.arn
    }
  }
}
locals {
  evidence_policy_statements = [
    { Sid = "DenyIncorrectEncryption", Effect = "Deny", Principal = "*", Action = "s3:PutObject", Resource = "${aws_s3_bucket.evidence.arn}/*", Condition = { StringNotEquals = { "s3:x-amz-server-side-encryption" = "aws:kms" } } },
    { Sid = "DenyIncorrectKey", Effect = "Deny", Principal = "*", Action = "s3:PutObject", Resource = "${aws_s3_bucket.evidence.arn}/*", Condition = { StringNotEquals = { "s3:x-amz-server-side-encryption-aws-kms-key-id" = aws_kms_key.evidence.arn } } },
    { Sid = "DenyInsecureTransport", Effect = "Deny", Principal = "*", Action = "s3:*", Resource = [aws_s3_bucket.evidence.arn, "${aws_s3_bucket.evidence.arn}/*"], Condition = { Bool = { "aws:SecureTransport" = "false" } } }
  ]
}
resource "aws_s3_bucket_policy" "evidence" {
  bucket = aws_s3_bucket.evidence.id
  policy = jsonencode({ Version = "2012-10-17", Statement = local.evidence_policy_statements })
}
resource "aws_secretsmanager_secret" "config" {
  name       = "${var.name}/runtime"
  kms_key_id = aws_kms_key.data.arn
}
resource "aws_security_group" "edge" {
  description = "CISOKit load balancer"
  vpc_id      = local.vpc_id
  ingress {
    description = "HTTPS from the approved network"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = [var.allowed_cidr]
  }
  egress {
    description = "Web container"
    from_port   = 8080
    to_port     = 8080
    protocol    = "tcp"
    cidr_blocks = [local.vpc_cidr]
  }
}
data "aws_vpc" "network" {
  count = var.create_vpc ? 0 : 1
  id    = var.vpc_id
}
variable "https_destinations" {
  description = "Approved private endpoint or filtered egress CIDRs for AWS and identity services"
  type        = set(string)
  validation {
    condition     = length(var.https_destinations) > 0 && alltrue([for cidr in var.https_destinations : can(cidrnetmask(cidr)) && !endswith(cidr, "/0")])
    error_message = "List approved IPv4 destinations without a default route."
  }
}
resource "aws_security_group" "app" {
  description = "CISOKit tasks"
  vpc_id      = local.vpc_id
  ingress {
    description     = "From the load balancer"
    from_port       = 8080
    to_port         = 8080
    protocol        = "tcp"
    security_groups = [aws_security_group.edge.id]
  }
  egress {
    description = "Approved HTTPS destinations for AWS APIs and the identity provider"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = var.https_destinations
  }
  egress {
    description = "Database"
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = [local.vpc_cidr]
  }
}
resource "aws_security_group" "db" {
  description = "CISOKit database"
  vpc_id      = local.vpc_id
  ingress {
    description     = "From CISOKit tasks"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }
}
resource "aws_db_subnet_group" "db" {
  subnet_ids = local.private_subnets
  lifecycle {
    precondition {
      condition     = length(local.private_subnets) >= 2
      error_message = "Supply private subnets in two zones or set create_vpc."
    }
  }
}
resource "aws_db_instance" "db" {
  identifier                    = var.name
  engine                        = "postgres"
  engine_version                = "17"
  instance_class                = "db.t4g.small"
  allocated_storage             = 30
  db_name                       = "cisokit"
  username                      = "dbowner"
  manage_master_user_password   = true
  master_user_secret_kms_key_id = aws_kms_key.data.arn
  storage_encrypted             = true
  kms_key_id                    = aws_kms_key.data.arn
  publicly_accessible           = false
  db_subnet_group_name          = aws_db_subnet_group.db.name
  vpc_security_group_ids        = [aws_security_group.db.id]
  backup_retention_period       = 14
  deletion_protection           = true
  final_snapshot_identifier     = "${var.name}-final"

  copy_tags_to_snapshot           = true
  auto_minor_version_upgrade      = true
  enabled_cloudwatch_logs_exports = ["postgresql"]
}
resource "aws_lb" "edge" {
  name                       = var.name
  internal                   = !var.public_edge
  security_groups            = [aws_security_group.edge.id]
  subnets                    = local.edge_subnets
  drop_invalid_header_fields = true
  desync_mitigation_mode     = "strictest"
}
resource "aws_lb_target_group" "web" {
  port        = 8080
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = local.vpc_id
  health_check { path = "/api/health" }
}
resource "aws_lb_listener" "tls" {
  load_balancer_arn = aws_lb.edge.arn
  port              = 443
  protocol          = "HTTPS"
  certificate_arn   = local.request_certificate ? aws_acm_certificate_validation.site[0].certificate_arn : var.certificate_arn
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.web.arn
  }
}
resource "aws_cloudwatch_log_group" "app" {
  kms_key_id        = aws_kms_key.logs.arn
  name              = "/cisokit/${var.name}"
  retention_in_days = 30
}
resource "aws_ecs_cluster" "app" {
  name = var.name
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}
