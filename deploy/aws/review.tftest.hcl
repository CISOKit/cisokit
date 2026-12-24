mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = { names = ["us-west-2a", "us-west-2b"] }
  }
  mock_data "aws_vpc" {
    defaults = { cidr_block = "10.80.0.0/16" }
  }
  mock_data "aws_region" {
    defaults = { name = "us-west-2" }
  }
}
variables {
  image              = "registry.example.test/cisokit@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  origin             = "https://review.example.test"
  tenant_id          = "00000000-0000-4000-8000-000000000001"
  allowed_cidr       = "192.0.2.0/24"
  https_destinations = ["198.51.100.0/24"]
  certificate_arn    = "arn:aws:acm:us-west-2:000000000000:certificate/00000000-0000-4000-8000-000000000002"
}
run "existing_network_before_migration" {
  assert {
    condition     = aws_lb.edge.drop_invalid_header_fields && aws_lb.edge.desync_mitigation_mode == "strictest"
    error_message = "Reject malformed and ambiguous requests at the load balancer."
  }
  assert {
    condition = alltrue([for rule in aws_s3_bucket_server_side_encryption_configuration.evidence.rule :
      !rule.bucket_key_enabled && one(rule.apply_server_side_encryption_by_default).sse_algorithm == "aws:kms"
    ]) && aws_s3_bucket_versioning.evidence.versioning_configuration[0].status == "Enabled"
    error_message = "Evidence needs versioning and per-object KMS encryption context."
  }
  assert {
    condition     = aws_kms_key.evidence.enable_key_rotation
    error_message = "Evidence key rotation must be enabled."
  }
  assert {
    condition     = one([for rule in aws_wafv2_web_acl.edge.rule : rule.statement[0].rate_based_statement[0].limit if rule.name == "sign-in-rate"]) == 300
    error_message = "The shared office sign-in limit must reach the scoped WAF rule."
  }
  assert {
    condition = alltrue([
      local.evidence_policy_statements[0].Sid == "DenyIncorrectEncryption" && local.evidence_policy_statements[0].Effect == "Deny" && local.evidence_policy_statements[0].Condition.StringNotEquals["s3:x-amz-server-side-encryption"] == "aws:kms",
      local.evidence_policy_statements[1].Sid == "DenyIncorrectKey" && local.evidence_policy_statements[1].Effect == "Deny" && contains(keys(local.evidence_policy_statements[1].Condition.StringNotEquals), "s3:x-amz-server-side-encryption-aws-kms-key-id"),
      local.evidence_policy_statements[2].Sid == "DenyInsecureTransport" && local.evidence_policy_statements[2].Effect == "Deny" && local.evidence_policy_statements[2].Condition.Bool["aws:SecureTransport"] == "false"
    ])
    error_message = "Evidence writes require the designated KMS key and secure transport."
  }
  command = plan
  assert {
    condition = (
      length(aws_vpc.main) == 0 &&
      length(aws_default_security_group.main) == 0 &&
      length(aws_subnet.private) == 0 &&
      length(aws_subnet.public) == 0 &&
      length(aws_internet_gateway.main) == 0 &&
      length(aws_eip.nat) == 0 &&
      length(aws_nat_gateway.main) == 0 &&
      length(aws_route_table.public) == 0 &&
      length(aws_route_table.private) == 0 &&
      length(aws_route_table_association.public) == 0 &&
      length(aws_route_table_association.private) == 0 &&
      length(aws_cloudwatch_log_group.flow) == 0 &&
      length(aws_iam_role.flow) == 0 &&
      length(aws_iam_role_policy.flow) == 0 &&
      length(aws_flow_log.main) == 0
    )
    error_message = "Unexpected optional network resource count."
  }
  variables {
    waf_signin_limit = 300
    vpc_id           = "vpc-00000000000000001"
    private_subnets  = ["subnet-00000000000000001", "subnet-00000000000000002"]
    edge_subnets     = ["subnet-00000000000000003", "subnet-00000000000000004"]
    identity         = { SSO_PROVIDER = "google_workspace", SSO_PROTOCOL = "oidc" }
  }
  assert {
    condition     = aws_ecs_service.review.desired_count == 0 && aws_lb.edge.internal && aws_db_instance.db.storage_encrypted && !aws_db_instance.db.publicly_accessible
    error_message = "Migration must precede startup with a private encrypted database."
  }
  assert {
    condition     = contains(local.secret_names, "OIDC_CLIENT_SECRET") && !contains(local.secret_names, "SCIM_TOKEN_HASH")
    error_message = "Workspace uses first sign-in provisioning."
  }
}
run "new_network_after_migration" {
  command = plan
  assert {
    condition = (
      length(aws_vpc.main) == 1 &&
      length(aws_default_security_group.main) == 1 &&
      length(aws_subnet.private) == 2 &&
      length(aws_subnet.public) == 2 &&
      length(aws_internet_gateway.main) == 1 &&
      length(aws_eip.nat) == 1 &&
      length(aws_nat_gateway.main) == 1 &&
      length(aws_route_table.public) == 1 &&
      length(aws_route_table.private) == 1 &&
      length(aws_route_table_association.public) == 2 &&
      length(aws_route_table_association.private) == 2 &&
      length(aws_cloudwatch_log_group.flow) == 1 &&
      length(aws_iam_role.flow) == 1 &&
      length(aws_iam_role_policy.flow) == 1 &&
      length(aws_flow_log.main) == 1
    )
    error_message = "Unexpected optional network resource count."
  }
  variables {
    create_vpc        = true
    enable_service    = true
    enable_vault_lock = true
    identity          = { SSO_PROVIDER = "entra_id", SSO_PROTOCOL = "saml", SCIM_SOURCE_CIDRS = "192.0.2.0/24,2001:db8::/32" }
  }
  assert {
    condition     = length(aws_subnet.private) == 2 && aws_ecs_service.review.desired_count == 2 && contains(local.secret_names, "SAML_CERT") && contains(local.secret_names, "SCIM_TOKEN_HASH")
    error_message = "Check zone count, task count and Entra secret bindings."
  }
  assert {
    condition     = aws_kms_key.backup.enable_key_rotation && aws_kms_key.data.enable_key_rotation && aws_backup_vault_lock_configuration.recovery[0].min_retention_days >= 7
    error_message = "Recovery requires rotating keys and the requested vault retention lock."
  }
}

run "validate_origin_in_public_zone" {
  command = plan
  variables {
    create_vpc      = true
    certificate_arn = ""
    route53_zone_id = "ZEXAMPLE"
  }
  assert {
    condition     = length(aws_acm_certificate_validation.site) == 1 && length(aws_route53_record.validation) == 1 && aws_acm_certificate.site[0].domain_name == "review.example.test"
    error_message = "Validate the origin with one DNS record."
  }
}
run "reject_missing_certificate_and_zone" {
  command = plan
  variables {
    create_vpc      = true
    certificate_arn = ""
  }
  expect_failures = [var.certificate_arn]
}

run "sample_workspace_off" {
  command = plan
  variables { create_vpc = true }
  assert {
    condition     = local.common.SAMPLE_WORKSPACE == "off"
    error_message = "Public sample routes must be off on AWS."
  }
}
run "reject_missing_scim_networks_okta" {
  command = plan
  variables {
    create_vpc = true
    identity   = { SSO_PROVIDER = "okta", SSO_PROTOCOL = "oidc" }
  }
  expect_failures = [var.identity]
}
run "reject_missing_scim_networks_entra_id" {
  command = plan
  variables {
    create_vpc = true
    identity   = { SSO_PROVIDER = "entra_id", SSO_PROTOCOL = "oidc" }
  }
  expect_failures = [var.identity]
}

run "google_workspace_bridge" {
  command = plan
  variables {
    create_vpc = true
    identity   = { SSO_PROVIDER = "google_workspace", SSO_PROTOCOL = "oidc", SSO_JIT = "false", SCIM_SOURCE_CIDRS = "192.0.2.0/28" }
  }
  assert {
    condition     = local.google_bridge && contains(local.secret_names, "SCIM_TOKEN_HASH")
    error_message = "An operator-managed bridge requires its digest binding."
  }
}
