# Cloud CIS Foundations + IAM / Metadata / Storage — checklist

| ID | Category | Status | Finding |
|----|----------|--------|---------|
| CLOUD1 | IAM (roles, policies, federation, MFA) | | |
| CLOUD2 | Identity and access management (cross-account, roles) | | |
| CLOUD3 | Metadata services (SSM, EC2 metadata, GCE metadata) | | |
| CLOUD4 | Storage (S3, GCS, B2, blob) | | |
| CLOUD5 | Networking (VPC, SG, NSG, firewall, DNS) | | |
| CLOUD6 | Compute (EC2, GCE, VMs) | | |
| CLOUD7 | Secrets and key management (KMS, secrets) | | |
| CLOUD8 | Logging and monitoring (CloudTrail, GCS audit) | | |

## CLOUD1 — IAM (roles, policies, federation)

- test: IAM roles with admin or wildcard action (e.g., `s3:*`, `*`) — enumerate and report every role that can read/write data outside the target app's scope
- test: MFA on admin users and break-glass accounts — name any account without MFA
- test: long-lived credentials (access keys / service accounts) with no rotation; report if present
- test: wildcard / over-permissive policy (e.g., `Resource: *`) — name the policy and the affected resource

## CLOUD2 — Identity and access management (cross-account, roles)

- test: cross-account roles and external IAM identities — enumerate every trust relationship and report any that grant access outside the target account
- test: federated identity providers (Okta, Azure AD, etc.) — verify the mapping and whether any federation grants more than needed
- test: service roles with no explicit deny; report any role that can read the target's data but is not the app's own identity

## CLOUD3 — Metadata services (SSM, EC2 metadata, GCE metadata)

- test: EC2 / GCE metadata endpoint accessibility — check whether IMDSv2 is required (v1 vs v2); report if v1 is reachable from the container or VM
- test: SSM parameter store / GCP secret manager — enumerate parameters and report any that store secrets or credentials
- test: metadata token binding — confirm whether the metadata endpoint requires a one-time token and whether it is enforced

## CLOUD4 — Storage (S3, GCS, B2, blob)

- test: public storage buckets (any object publicly readable/writable) — enumerate buckets and report any that are publicly accessible
- test: storage permissions — report any bucket with a policy that grants `s3:GetObject` / `storage.objects.get` to an external principal
- test: server-side encryption at rest — verify whether buckets are encrypted with KMS and whether keys are customer-managed
- test: lifecycle / versioning — report if versioning is disabled on a bucket that stores sensitive data

## CLOUD5 — Networking (VPC, SG, NSG, firewall, DNS)

- test: security groups / NSGs / firewalls — enumerate every ingress/egress rule and report any that allow access from `0.0.0.0/0` to a management port
- test: public IP exposure — report any instance that is internet-reachable on a non-standard port
- test: DNS / route tables — verify that the VPC route table does not point to an external resolver that could exfiltrate
- test: cross-VPC / cross-account peering — name every peering and report any that exposes a private subnet to a public route

## CLOUD6 — Compute (EC2, GCE, VMs)

- test: instance metadata / user data — verify that user-data scripts do not leak secrets to a public endpoint
- test: running processes on instances — enumerate processes and report any that are running as root with a secret in an environment variable
- test: containerized workloads — verify that the container runs as non-root and that the underlying node is not root-accessible
- test: patch level — report any instance that is not patched to the latest stable release (if in scope)

## CLOUD7 — Secrets and key management (KMS, secrets)

- test: KMS / secret manager — enumerate keys and report any that are not customer-managed or that have no key policy restriction
- test: hardcoded secrets in code / config — grep the repo for `AKIA`, `secret_key`, `password=`, and report any that are present
- test: secret rotation — report if a secret has not been rotated within the policy window (if the policy is documented)

## CLOUD8 — Logging and monitoring (CloudTrail, GCS audit)

- test: CloudTrail / GCS audit — verify that the trail covers the target account and that it is retained for the required period
- test: log integrity — report if the trail can be deleted or modified by a non-admin
- test: monitoring alerts — report any missing alert for a critical action (e.g., `IAM policy change`, `S3 public bucket`)

## Engagement learnings
