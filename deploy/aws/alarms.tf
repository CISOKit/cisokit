# Security and health alerts go to one encrypted topic. Subscribe a role inbox with alert_email,
# or attach your own paging integration to the topic after apply.
variable "alert_email" {
  description = "Optional role inbox for alerts. Leave empty to subscribe later."
  type        = string
  default     = ""
}
data "aws_caller_identity" "current" {}
# CloudWatch alarms and EventBridge cannot publish to a topic encrypted with the AWS managed key,
# so the topic uses its own customer managed key with a scoped policy.
resource "aws_kms_key" "alerts" {
  description         = "CISOKit alert topic"
  enable_key_rotation = true
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Sid = "Account", Effect = "Allow", Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root" }, Action = "kms:*", Resource = "*" },
    { Sid = "Publishers", Effect = "Allow", Principal = { Service = ["cloudwatch.amazonaws.com", "events.amazonaws.com"] }, Action = ["kms:Decrypt", "kms:GenerateDataKey*"], Resource = "*" }
  ] })
}
resource "aws_sns_topic" "alerts" {
  name              = "${var.name}-alerts"
  kms_master_key_id = aws_kms_key.alerts.arn
}
resource "aws_sns_topic_policy" "alerts" {
  arn = aws_sns_topic.alerts.arn
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Sid = "Alarms", Effect = "Allow", Principal = { Service = "cloudwatch.amazonaws.com" }, Action = "sns:Publish", Resource = aws_sns_topic.alerts.arn, Condition = { StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id } } },
    { Sid = "Events", Effect = "Allow", Principal = { Service = "events.amazonaws.com" }, Action = "sns:Publish", Resource = aws_sns_topic.alerts.arn, Condition = { ArnEquals = { "aws:SourceArn" = aws_cloudwatch_event_rule.key_changes.arn } } }
  ] })
}
resource "aws_sns_topic_subscription" "email" {
  count     = var.alert_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}
resource "aws_cloudwatch_metric_alarm" "errors" {
  alarm_name          = "${var.name}-5xx"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 10
  evaluation_periods  = 1
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HTTPCode_Target_5XX_Count"
  period              = 300
  statistic           = "Sum"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  dimensions = {
    TargetGroup  = aws_lb_target_group.web.arn_suffix
    LoadBalancer = aws_lb.edge.arn_suffix
  }
}
# The API logs {"event":"denied"} for refused sign-ins, invites and SSO callbacks, with no identifiers.
resource "aws_cloudwatch_log_metric_filter" "denied" {
  name           = "${var.name}-denied"
  log_group_name = aws_cloudwatch_log_group.app.name
  pattern        = "{ $.event = \"denied\" }"
  metric_transformation {
    name      = "DeniedSignIns"
    namespace = "CISOKit/${var.name}"
    value     = "1"
  }
}
resource "aws_cloudwatch_metric_alarm" "denied" {
  alarm_name          = "${var.name}-denied-sign-ins"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 20
  evaluation_periods  = 1
  namespace           = "CISOKit/${var.name}"
  metric_name         = "DeniedSignIns"
  period              = 300
  statistic           = "Sum"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
resource "aws_cloudwatch_log_metric_filter" "failed" {
  name           = "${var.name}-failed"
  log_group_name = aws_cloudwatch_log_group.app.name
  pattern        = "{ $.event = \"failed\" }"
  metric_transformation {
    name      = "Failures"
    namespace = "CISOKit/${var.name}"
    value     = "1"
  }
}
resource "aws_cloudwatch_metric_alarm" "failed" {
  alarm_name          = "${var.name}-app-failures"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  evaluation_periods  = 1
  namespace           = "CISOKit/${var.name}"
  metric_name         = "Failures"
  period              = 300
  statistic           = "Sum"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
# Key policy changes, disabling or scheduled deletion of a CISOKit key. Needs CloudTrail management
# events in the account, which every AWS account records by default.
resource "aws_cloudwatch_event_rule" "key_changes" {
  name = "${var.name}-key-changes"
  event_pattern = jsonencode({
    source        = ["aws.kms"]
    "detail-type" = ["AWS API Call via CloudTrail"]
    detail = {
      eventName = ["PutKeyPolicy", "DisableKey", "ScheduleKeyDeletion", "DisableKeyRotation"]
      requestParameters = {
        keyId = [aws_kms_key.data.arn, aws_kms_key.backup.arn, aws_kms_key.evidence.arn, aws_kms_key.data.key_id, aws_kms_key.backup.key_id, aws_kms_key.evidence.key_id]
      }
    }
  })
}
resource "aws_cloudwatch_event_target" "key_changes" {
  rule = aws_cloudwatch_event_rule.key_changes.name
  arn  = aws_sns_topic.alerts.arn
}
