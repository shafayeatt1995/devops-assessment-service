# Remote state in S3 with native S3 state locking (Terraform >= 1.10).
# Pass environment-specific backend config at init time:
#   terraform init \
#     -backend-config="bucket=<YOUR_TFSTATE_BUCKET>" \
#     -backend-config="key=devops-assessment/staging/terraform.tfstate" \
#     -backend-config="region=us-east-1"

terraform {
  backend "s3" {
    encrypt      = true
    use_lockfile = true
  }
}
