# DevOps Assessment Service

End-to-end production-ready web service built with **TypeScript + Bun**, containerized with a multi-stage non-root **Docker** image, automated with **GitHub Actions CI/CD**, provisioned on **AWS with Terraform**, deployed to **Kubernetes (Kustomize)**, monitored with a full **Prometheus + Grafana + Loki + Alloy + Node Exporter + cAdvisor** observability stack, and paired with a **Linux health automation script**.

---

## Architecture

### 1. CI/CD & AWS EC2 Deployment Flow

```mermaid
flowchart LR
  A[Developer Push / PR] --> B[GitHub Actions PR CI]
  B --> B1[Biome Lint + tsc + Bun Tests/Coverage]
  B --> B2[Hadolint + ShellCheck]
  B --> B3[Docker Build + Trivy CRITICAL Gate]
  B1 & B2 & B3 --> C{Merge to main}
  C --> D[Multi-Arch Build amd64/arm64 + GHA Cache]
  D --> E[Push SemVer + SHA tags to GHCR]
  E --> F[GitHub OIDC -> AWS IAM Role]
  F --> G[AWS SSM SendCommand -> EC2]
  G --> H{Smoke Test /health}
  H -- Pass --> I[Live on EC2 + CloudWatch Logs]
  H -- Fail --> J[Auto-Rollback to Previous Image Tag]
```

### 2. Kubernetes Deployment Flow

```mermaid
flowchart LR
  U[Client / Ingress] --> ING[Ingress / port-forward]
  ING --> SVC[ClusterIP Service :80]
  SVC --> P1[Pod 1 non-root RO-FS :8080]
  SVC --> P2[Pod 2 non-root RO-FS :8080]
  CM[ConfigMap] -.-> P1 & P2
  SEC[Secret - runtime only] -.-> P1 & P2
  HPA[HPA 2..6 @ 70% CPU] -.-> P1 & P2
```

### 3. Observability Stack Flow

```mermaid
flowchart LR
  APP[devops-app :8080] -- /metrics --> PROM[Prometheus 15d retention]
  NE[Node Exporter :9100] -- host metrics --> PROM
  CAD[cAdvisor :8080] -- container metrics --> PROM
  APP -- JSON stdout --> ALLOY[Grafana Alloy Docker SD]
  ALLOY -- low-cardinality labels + structured metadata --> LOKI[Loki 7d retention]
  PROM --> GRAF[Grafana :3000 - Provisioned as Code]
  LOKI --> GRAF
  PROM -- 4 Alert Rules --> ALERT[Alert Evaluation]
```

---

## Prerequisites

- **Bun** `>= 1.4` (or Docker for containerized runs)
- **Docker** + **Docker Compose v2**
- **Terraform** `>= 1.10` & **AWS CLI v2** (for Step 3 AWS provisioning)
- **kubectl** + **kind / minikube / k3d** (for Step 4 local Kubernetes)
- **Bash 4+** (for `system_health.sh`)

---

## Quick Start (Local App & Observability Stack)

### 1. Run the App Locally (Docker Compose)

```bash
cp .env.example .env
# Edit .env and set a strong GRAFANA_ADMIN_PASSWORD
docker compose up -d --build

curl http://localhost:8080/
curl http://localhost:8080/health
curl http://localhost:8080/metrics
```

> **Container Image Size:** Multi-stage `oven/bun:1.4.4-alpine` final image is **174 MB** (single minified `dist/server.js` bundle: 71.75 KB).

### 2. Run the Full Observability Stack

Only **Grafana** (`http://localhost:3000`) is exposed to the host. Prometheus, Loki, Grafana Alloy, Node Exporter, and cAdvisor communicate exclusively over the internal `observability` Docker bridge network.

```bash
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d --build
```

- Open Grafana at **http://localhost:3000** and log in with `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` from `.env`.
- Navigate to **Dashboards → DevOps Assessment** to view all three provisioned dashboards:
  1. **Application Overview & Logs** (request rate, error rate, p50/p95/p99 latency + correlated Loki logs panel)
  2. **Host Metrics (Node Exporter)** (CPU, memory, disk, network)
  3. **Container Metrics (cAdvisor)** (per-container CPU, memory working set, and memory % relative to limit)

### Dashboard Screenshots

#### Application Overview & Correlated Loki Logs
![Application Overview Dashboard](docs/screenshots/grafana-application.png)

#### Host Metrics (Node Exporter)
![Host Metrics Dashboard](docs/screenshots/grafana-host.png)

#### Container Metrics (cAdvisor)
![Container Metrics Dashboard](docs/screenshots/grafana-containers.png)

---

## Running Tests & Linting

```bash
bun install --frozen-lockfile
bun run lint            # Biome lint & format check
bun run typecheck       # TypeScript strict typecheck
bun run test:coverage   # Unit tests with line/function coverage
```

---

## CI/CD Configuration (GitHub Actions)

Workflows live in `.github/workflows/ci.yml` (PR checks) and `.github/workflows/cd.yml` (main build, push, and EC2 deploy). No secrets are hardcoded.

| Name | Type | Required For | Description |
| :--- | :--- | :--- | :--- |
| `GITHUB_TOKEN` | Automatic | GHCR push | Provided automatically by GitHub Actions (`packages: write`). |
| `AWS_ROLE_ARN` | Repository Secret | EC2 deploy | IAM Role ARN trusted by GitHub OIDC (`id-token: write`). |
| `ENABLE_EC2_DEPLOY` | Repository Variable | EC2 deploy | Set to `true` to enable the `deploy-ec2` job on `main`. |
| `EC2_INSTANCE_ID` | Repository Variable | EC2 deploy | Target EC2 instance ID from `terraform output instance_id`. |
| `AWS_REGION` | Repository Variable | EC2 deploy | AWS region (defaults to `us-east-1`). |

---

## Infrastructure as Code (Terraform on AWS)

```bash
cd terraform

# Initialize with S3 remote state + native S3 state locking
terraform init \
  -backend-config="bucket=<YOUR_TFSTATE_BUCKET>" \
  -backend-config="key=devops-assessment/staging/terraform.tfstate" \
  -backend-config="region=us-east-1"

# Plan & Apply (staging or production)
terraform plan -var-file=environments/staging.tfvars
terraform apply -var-file=environments/staging.tfvars

# Always destroy after testing to avoid ongoing charges
terraform destroy -var-file=environments/staging.tfvars
```

**Verified AWS Provisioning, SSM Deploy & Teardown Evidence (`ap-south-1`):**

```text
# Terraform Plan & Apply (S3 remote state + native S3 locking)
Plan: 7 to add, 0 to change, 0 destroyed.
Apply complete! Resources: 7 added, 0 changed, 0 destroyed.

Outputs:
app_url              = "http://13.207.84.120:8080"
cloudwatch_log_group = "/devops-assessment/staging/app"
iam_role_arn         = "arn:aws:iam::369608296741:role/devops-assessment-staging-ec2-role"
instance_id          = "i-030b27350f8f03289"
public_ip            = "13.207.84.120"

# AWS SSM Deploy of GHCR Multi-Arch Image (sha-79106fe) + /health Smoke Test
Status: Success
Status: Downloaded newer image for ghcr.io/shafayeatt1995/devops-assessment-service:sha-79106fe
{"status":"ok","environment":"staging","uptime_seconds":2}

# CloudWatch Log Streams Verified
["e21579961abf7c2e0b3e4b0ca61ab2e279500e887d8e242193095fad2f7b5852", "ec2-app"]

# Teardown
Destroy complete! Resources: 7 destroyed.
```

---

## Kubernetes Deployment (Local Cluster)

```bash
# 1. Create the runtime secret (never committed to Git)
kubectl create namespace devops-app --dry-run=client -o yaml | kubectl apply -f -
kubectl -n devops-app create secret generic devops-app-secrets \
  --from-literal=API_KEY="local-dev-key" \
  --dry-run=client -o yaml | kubectl apply -f -

# 2. Apply all manifests via Kustomize
kubectl apply -k k8s/
kubectl -n devops-app rollout status deployment/devops-app

# 3. Access via port-forward (alternative to Ingress)
kubectl -n devops-app port-forward svc/devops-app 8080:80
curl http://localhost:8080/health
```

### Zero-Downtime Rolling Update & Rollback Demo

```bash
# Trigger a zero-downtime rolling update (maxUnavailable: 0, maxSurge: 1)
kubectl -n devops-app set image deployment/devops-app \
  app=ghcr.io/shafayeatt1995/devops-assessment-service:v1.0.1
kubectl -n devops-app rollout status deployment/devops-app

# Inspect rollout history and roll back cleanly
kubectl -n devops-app rollout history deployment/devops-app
kubectl -n devops-app rollout undo deployment/devops-app
kubectl -n devops-app rollout status deployment/devops-app
```

**Verified Output (`kind` cluster):**

```text
=== APPLY ===
namespace/devops-app created
configmap/devops-app-config created
service/devops-app created
deployment.apps/devops-app created
horizontalpodautoscaler.autoscaling/devops-app-hpa created
ingress.networking.k8s.io/devops-app created
deployment "devops-app" successfully rolled out

NAME                              READY   STATUS    RESTARTS   AGE
pod/devops-app-57f8564cd8-ghpg4   1/1     Running   0          20s
pod/devops-app-57f8564cd8-mqttb   1/1     Running   0          20s

=== ROLLING UPDATE (v1.0.0 -> v1.0.1) ===
deployment.apps/devops-app image updated
Waiting for deployment "devops-app" rollout to finish: 1 out of 2 new replicas have been updated...
Waiting for deployment "devops-app" rollout to finish: 1 old replicas are pending termination...
deployment "devops-app" successfully rolled out

REVISION  CHANGE-CAUSE
1         <none>
2         <none>

=== ROLLBACK (kubectl rollout undo) ===
deployment.apps/devops-app rolled back
Waiting for deployment "devops-app" rollout to finish: 1 out of 2 new replicas have been updated...
Waiting for deployment "devops-app" rollout to finish: 1 old replicas are pending termination...
deployment "devops-app" successfully rolled out

REVISION  CHANGE-CAUSE
2         <none>
3         <none>
```

### Bonus: Helm Chart (`charts/devops-app/`)

Deploy with environment-specific overrides for `staging` and `production`:

```bash
# Staging
helm upgrade --install devops-staging charts/devops-app \
  --namespace devops-staging --create-namespace \
  -f charts/devops-app/values-staging.yaml

# Production
helm upgrade --install devops-prod charts/devops-app \
  --namespace devops-prod --create-namespace \
  -f charts/devops-app/values-prod.yaml
```

### Bonus: Monitoring Stack on Kubernetes (`kube-prometheus-stack`)

```bash
kubectl create namespace monitoring --dry-run=client -o yaml | kubectl apply -f -
kubectl -n monitoring create secret generic grafana-admin-secret \
  --from-literal=admin-user=admin \
  --from-literal=admin-password='<strong-password>' \
  --dry-run=client -o yaml | kubectl apply -f -

helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
helm upgrade --install kube-prometheus-stack prometheus-community/kube-prometheus-stack \
  --namespace monitoring \
  -f k8s/monitoring/kube-prometheus-values.yaml

kubectl apply -f k8s/monitoring/servicemonitor.yaml
kubectl apply -f k8s/monitoring/prometheusrule.yaml
```

### How This Setup Changes for Production on Amazon EKS

- **Ingress Controller:** Replace local NGINX Ingress with **AWS Load Balancer Controller** (ALB) + ACM TLS certificates and ExternalDNS.
- **Secrets Management:** Replace `kubectl create secret` with **AWS Secrets Manager** synced via **External Secrets Operator (ESO)**.
- **Node Autoscaling:** Use **Karpenter** (or Cluster Autoscaler) alongside pod-level HPA and PodDisruptionBudgets (PDB).
- **IAM for Service Accounts:** Enable **EKS Pod Identity / IRSA** so pods receive scoped IAM roles without node-level credentials.

---

## Observability Details

### Alerting Rules & Reasoning (`monitoring/prometheus/alerts.yml`)

| Alert | Expression / Threshold | `for` Duration | Reasoning |
| :--- | :--- | :--- | :--- |
| `AppInstanceDown` | `up{job="devops-app"} == 0` | `1m` | 1 minute (4 scrape intervals) filters single transient network blips while paging rapidly on real outages. |
| `HighHttpErrorRate` | `errors / requests > 5%` | `2m` | Avoids alert fatigue from isolated 404 probes while catching sustained client/server regressions. |
| `HostDiskUsageHigh` | Root disk usage `> 80%` | `5m` | Gives ample headroom to clean logs/volumes before hitting 100% (which causes database/container crashes). |
| `ContainerMemoryNearLimit` | Working set `> 85%` of limit | `3m` | Early warning before the Linux kernel OOM-kills the container; 3m avoids firing on short GC spikes. |

### Host Mounts & Privileges (Node Exporter & cAdvisor)

- **Node Exporter:** Mounts `/proc`, `/sys`, and `/` **read-only** (`:ro`) with `pid: host` so it can read host CPU, memory, disk, and network counters without write access.
- **cAdvisor:** Requires `privileged: true` and read-only mounts (`/`, `/var/run`, `/sys`, `/var/lib/docker`) to read Linux cgroup memory/CPU accounting for every container on the host. Neither service is exposed outside the internal `observability` Docker network.

### Bonus: Distributed Tracing (OpenTelemetry + Grafana Tempo)

- `src/tracing.ts` propagates W3C `traceparent` headers, injects `trace_id` and `span_id` into every structured JSON log line, and asynchronously exports OTLP/HTTP JSON spans to **Grafana Tempo** (`http://tempo:4318/v1/traces`) when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.
- `grafana/tempo:2.7.2` runs on the internal `observability` Docker network (`monitoring/tempo/tempo.yml`, 24h block retention) and is provisioned as a Grafana datasource (`Tempo`) linked to Loki via `derivedFields` (`trace_id` click-through from logs directly to traces).

### RCA Walkthrough: Investigating an Error Spike

> *"An error spike appears on the Application dashboard. How do you find the cause using these tools?"*

1. **Scope the spike in Grafana (Application Overview):** Zoom into the spike time window on the **Error Rate** panel and inspect the `route` and `status_code` labels to see whether errors are `4xx` (client/routing issue) or `5xx` (application failure) and whether **p95/p99 latency** jumped simultaneously.
2. **Correlate with Loki Logs in the same view:** Look directly below at the **Application Logs (Loki)** panel (auto-synced to the selected time range). Filter by `{container="devops-app", level="error"}` or `{container="devops-app"} | status >= 500` to inspect the exact JSON error message, `path`, and `duration_ms`.
3. **Rule out resource saturation:** Switch to the **Container Metrics (cAdvisor)** dashboard to check if `devops-app` hit its CPU throttle or 256 MB memory limit (OOM restarts), and check **Host Metrics (Node Exporter)** for host disk-full (`> 80%`) or memory pressure.

---

## Linux Automation Script (`system_health.sh`)

```bash
./system_health.sh --help
./system_health.sh --cpu 90 --mem 85 --disk 80
./system_health.sh --json
```

- **Exit codes:** `0` = healthy, `1` = warning (threshold exceeded), `2` = critical.
- **Log rotation:** Automatically rotates `health_log.txt` (up to 5 archives) once it exceeds `--max-log-kb` (default 1024 KB).
- **Scheduling (every 5 minutes):**
  - **systemd:** Copy `scripts/systemd/system-health.{service,timer}` to `/etc/systemd/system/` and run `systemctl enable --now system-health.timer`.
  - **cron:** Install `scripts/system-health.cron` via `crontab scripts/system-health.cron`.
  - **Ansible (Bonus):** Run `ansible-playbook -i ansible/inventory.ini ansible/playbook.yml` to apply basic SSH/firewall hardening and deploy `system_health.sh` + its 5-minute `systemd` timer automatically.

---

## Design Decisions

- **Alpine vs Distroless:** Chose pinned `oven/bun:1.4.4-alpine` for a minimal footprint while retaining `bun -e "fetch(...)"` for a native `HEALTHCHECK` without installing `curl`/`wget`. For Go binaries, `gcr.io/distroless/static` would be even smaller (~10 MB).
- **EC2 vs ECS vs EKS:** Terraform provisions a single Free-Tier EC2 instance with SSM + Docker for simplicity and zero control-plane cost. In production, **ECS Fargate** is ideal for small teams wanting zero node management, while **EKS** is preferred for multi-service Kubernetes standardization.
- **Tagging & Secrets Strategy:** Images are tagged with both immutable git SHA (`sha-<short>`) and SemVer (`v<version>`), never relying on `latest`. AWS access uses **GitHub OIDC** (short-lived tokens) and **EC2 IAM Instance Profiles** (zero static keys).
- **Loki Label Cardinality:** Grafana Alloy promotes only low-cardinality fields (`container`, `level`, `env`) to Loki index labels. High-cardinality fields (`path`, `status`) are attached as **structured metadata** so they remain fast to filter without exploding Loki's index chunks.

---

## Deployment & Rollback Strategy

1. Every change goes through a feature branch and Pull Request gated by Biome lint, TypeScript typecheck, Bun unit tests, Hadolint, ShellCheck, and Trivy (`CRITICAL` = fail).
2. Merging to `main` builds a multi-arch (`linux/amd64`, `linux/arm64`) image, pushes immutable SemVer + SHA tags to GHCR, and deploys to EC2 via AWS SSM.
3. The deploy script records the currently running image tag before swapping containers, runs a `/health` smoke test loop, and **automatically rolls back** to the previous image tag if `/health` fails.

---

## Security Considerations

- **No hardcoded secrets:** All credentials come from environment variables, GitHub Secrets, or runtime Kubernetes Secrets.
- **Container hardening:** Non-root user (`UID 10001`), `readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, `capabilities.drop: ["ALL"]`, and `no-new-privileges:true`.
- **Network isolation:** EC2 Security Group exposes only port `8080` (SSH port 22 is closed; management uses AWS SSM). Locally, only Grafana (`3000`) is exposed from the observability stack.
- **Supply chain:** Base images and monitoring images are pinned to explicit versions; Trivy blocks `CRITICAL` CVEs on every PR. On `main`, the CD pipeline generates an **SPDX SBOM** (`anchore/sbom-action` + BuildKit `sbom: true` / `provenance: true`) and signs the pushed image digest **keylessly via Cosign + GitHub OIDC**. Verify any image with:
  ```bash
  cosign verify ghcr.io/shafayeatt1995/devops-assessment-service:v1.0.0 \
    --certificate-identity-regexp="https://github.com/shafayeatt1995/devops-assessment-service/.*" \
    --certificate-oidc-issuer="https://token.actions.githubusercontent.com"
  ```

---

## Rough Monthly AWS Cost Estimate (Production, `us-east-1`)

| Resource | Configuration | Est. Monthly Cost |
| :--- | :--- | :--- |
| EC2 Instance | 1× `t3.micro` (on-demand; Free Tier eligible) | ~$7.59 |
| EBS Storage | 20 GB `gp3` encrypted root volume | ~$1.60 |
| CloudWatch Logs | ~5 GB ingestion + 30-day retention | ~$2.65 |
| S3 Remote State | < 1 MB state file + locking requests | ~$0.05 |
| Data Transfer | ~20 GB outbound | ~$1.80 |
| **Total** | **Single-instance baseline** | **~$13.69 / month** |

---

## What I Would Improve With More Time

- Add **Alertmanager** routing to Slack/PagerDuty and **OpenTelemetry + Grafana Tempo** for distributed tracing.
- Package `k8s/` as a **Helm chart** with separate `values-staging.yaml` and `values-prod.yaml`.
- Add **Cosign** image signing and **SBOM** generation in the CD workflow.
- Add an **ALB with HTTPS (ACM)** in front of EC2 / Auto Scaling Group for multi-AZ high availability.

---

## AI Tool Usage

AI assistance (Antigravity) was used to scaffold boilerplate configurations, speed up YAML/Terraform/Grafana dashboard authoring, and verify linting/CI workflows. Every file, architecture decision, alert threshold, and script has been reviewed and verified so I can explain every component in detail.
