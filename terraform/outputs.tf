output "instance_id" {
  description = "EC2 instance ID (used for AWS SSM deployments)"
  value       = aws_instance.app.id
}

output "public_ip" {
  description = "Public IPv4 address of the EC2 instance"
  value       = aws_instance.app.public_ip
}

output "app_url" {
  description = "Application HTTP endpoint"
  value       = "http://${aws_instance.app.public_ip}:${var.app_port}"
}

output "cloudwatch_log_group" {
  description = "CloudWatch Log Group receiving container logs"
  value       = aws_cloudwatch_log_group.app.name
}

output "iam_role_arn" {
  description = "IAM Role ARN attached to the EC2 instance"
  value       = aws_iam_role.ec2_role.arn
}
