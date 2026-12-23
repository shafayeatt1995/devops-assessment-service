variable "project_name" {
  description = "Project identifier used for resource naming and tagging"
  type        = string
  default     = "devops-assessment"
}

variable "environment" {
  description = "Deployment environment (staging or production)"
  type        = string

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be either 'staging' or 'production'."
  }
}

variable "aws_region" {
  description = "AWS region to deploy resources into"
  type        = string
  default     = "us-east-1"
}

variable "instance_type" {
  description = "EC2 instance type (t3.micro / t2.micro are Free Tier eligible)"
  type        = string
  default     = "t3.micro"
}

variable "app_port" {
  description = "Port on which the application container listens"
  type        = number
  default     = 8080
}

variable "app_image" {
  description = "Container image URI to run on the EC2 instance"
  type        = string
  default     = "ghcr.io/shafayeatt1995/devops-assessment-service:v1.0.0"
}

variable "app_log_level" {
  description = "Application log level (debug, info, warn, error)"
  type        = string
  default     = "info"
}

variable "allowed_app_cidrs" {
  description = "CIDR blocks allowed to reach the application port"
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention period in days"
  type        = number
  default     = 14
}
