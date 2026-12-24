output "repository_url" {
  description = "Push the reviewed image here and pass its digest as var.image"
  value       = aws_ecr_repository.review.repository_url
}
output "load_balancer_dns" {
  description = "Point your DNS name at this address after the service is healthy"
  value       = aws_lb.edge.dns_name
}
output "cluster" {
  value = aws_ecs_cluster.app.name
}
output "migrate_task" {
  description = "Run this task in private_subnets with app_security_group before each service update"
  value       = aws_ecs_task_definition.migrate.family
}
output "private_subnets" {
  value = local.private_subnets
}
output "app_security_group" {
  value = aws_security_group.app.id
}
output "runtime_secret" {
  description = "Secrets Manager entry the operator fills with DATABASE_URL, ADMIN_HASH and identity secrets"
  value       = aws_secretsmanager_secret.config.name
}
output "alert_topic" {
  value = aws_sns_topic.alerts.arn
}
