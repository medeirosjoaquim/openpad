# Deploying OpenPad on Google Cloud (Terraform)

```
                    ┌────────────── Google Cloud project ───────────────────────────────┐
 candidates /       │                                                                   │
 interviewers ──────┼─▶ HTTPS Load Balancer (managed TLS cert, HTTP→HTTPS, Cloud Armor)  │
                    │        │ :8080 (firewall: Google front-ends only)                 │
                    │        ▼                                                          │
                    │   Compute Engine VM  (Intel, nested virtualization, no public IP) │
                    │   ├─ app ─────────────┐   docker compose                          │
                    │   ├─ executor ─ Firecracker microVM per run (/dev/kvm)            │
                    │   └─ cloud-sql-proxy ─┼──▶ Cloud SQL PostgreSQL 16 (private IP)   │
                    │        ▲              │    backups + point-in-time recovery       │
                    │   Secret Manager ─────┘                                           │
                    │   Cloud NAT (egress) · IAP (SSH)                                  │
                    └───────────────────────────────────────────────────────────────────┘
```

What gets created:

| Resource | Details |
|---|---|
| VPC, subnet, Cloud Router + NAT | The VM has no public IP. Outbound access (packages, images, git) goes through NAT. |
| Firewall | Port 8080 only from Google's load-balancer and health-check ranges. Port 22 only from IAP. |
| Compute Engine VM | `n2-standard-4`, Ubuntu 24.04, **nested virtualization** (needed for Firecracker), Shielded VM, OS Login, a minimal service account. |
| Cloud SQL PostgreSQL 16 | Private IP only, encrypted connections only, daily backups (14 kept), 7-day point-in-time recovery, deletion protection. |
| Secret Manager | Executor token and DB password (both generated), your admin password hash, and the admin TOTP secret and SSO client secret if set. Only the VM's service account can read them. |
| External Application Load Balancer | Global IP, Google-managed certificate, TLS 1.2+ (`MODERN` policy), HTTP→HTTPS redirect, 1 h timeout for WebSockets, request logging. |
| Cloud Armor (optional, default on) | Per-IP rate limit (1200 requests/min by default). |
| Cloud DNS record (optional) | Created automatically if you set `dns_managed_zone`. |

On boot, the VM installs Docker, checks out the repository at `git_ref`, and writes `.env` from Secret Manager. It then builds the sandbox images and the Firecracker assets, and starts `docker-compose.yml` with `docker-compose.gcp.yml`, which adds the Cloud SQL Auth Proxy.

## Prerequisites

- A Google Cloud project with billing enabled, and permission to create the resources above (Owner or Editor plus Security Admin is simplest).
- `gcloud` signed in (`gcloud auth application-default login`) and Terraform ≥ 1.6.
- A domain name you can point at the load balancer.
- Node 24 locally, to hash the admin password (or use the Docker one-liner in the main README).

## Deploy

```bash
cd deploy/gcp
cp terraform.tfvars.example terraform.tfvars

# Admin password hash (run in the repository root); paste into terraform.tfvars
(cd ../.. && npm run hash-password)

# Recommended: authenticator-app code for that admin; paste ADMIN_TOTP_SECRET's value into admin_totp_secret
(cd ../.. && npm run totp-secret)

$EDITOR terraform.tfvars          # project_id, domain, admin_password_hash, admin_totp_secret

terraform init
terraform apply
```

Then:

1. **DNS:** create an `A` record for your domain pointing at the `load_balancer_ip` output. Skip this if you set `dns_managed_zone`.
2. **Certificate:** Google provisions it once DNS resolves. That usually takes 15–60 minutes. Check with the `certificate_status` output command (`PROVISIONING` → `ACTIVE`).
3. **First boot:** builds everything, in about 5–10 minutes. Follow it with the `deploy_logs` output command.
4. Open `https://your-domain`, sign in as `admin`, and add interviewers under **Users**.

## Single sign-on

Optional: lets interviewers sign in with Google Workspace. The `admin` password login keeps working as a break-glass account.

1. In the Google Cloud console, open **Google Auth Platform**. Set the audience to **Internal**, so only your Workspace organization can use it.
2. Under **Clients**, create a **Web application** client with this authorized redirect URI: `https://<domain>/api/auth/oidc/callback`. Terraform can't create this client for you.
3. Add to `terraform.tfvars`:
   ```hcl
   oidc_client_id       = "1234567890-abc.apps.googleusercontent.com"
   oidc_client_secret   = "GOCSPX-..."          # goes to Secret Manager
   oidc_allowed_domains = ["example.com"]
   oidc_admin_emails    = ["cto@example.com"]   # optional: always admin
   # oidc_auto_provision_role = "interviewer"   # optional: anyone in the domain gets an interviewer account
   # enforce_sso          = true                  # optional: SSO only for staff; `admin` keeps its break-glass password
   ```
4. Run `terraform apply`, then the `redeploy` output command.

By default only people an admin adds under **Users → Add user → Single sign-on** (by work email) can sign in. Details are in the main [README](../../README.md#single-sign-on-google-workspace).

## Operate

| Task | How |
|---|---|
| Deploy a new version | Set `git_ref` (preferably a tag or commit) and `terraform apply`, then run the `redeploy` output command. Startup also re-runs on every reboot. |
| Logs | SSH with the `ssh` output, then `cd /opt/openpad && sudo docker compose -f docker-compose.yml -f docker-compose.gcp.yml logs -f`. Load balancer logs are in Cloud Logging. |
| Turn SSO on/off or change who is admin | Edit the `oidc_*` variables, `terraform apply`, redeploy. Unsetting `oidc_client_id` turns SSO off. |
| Add or replace the admin's authenticator | `npm run totp-secret`, set `admin_totp_secret`, `terraform apply`, redeploy, then add the new key to your app. |
| Change admin password | `npm run hash-password`, update `admin_password_hash`, `terraform apply`, redeploy. |
| Rotate executor token / DB password | `terraform apply -replace=random_password.executor_token` (or `random_password.db`), then redeploy. |
| Database backups | Automatic. Restore or clone from the Cloud SQL console, or to any point in the last 7 days. |
| Scale | Larger `machine_type` and higher `max_concurrency`. Keep **one** VM: live collaboration state lives in that process. |

## Costs (rough, us-central1, on-demand)

- VM `n2-standard-4`: about $140/month
- Cloud SQL `db-custom-1-3840`: about $50/month
- Load balancer and forwarding rules: about $20/month
- Cloud NAT: about $35/month
- Cloud Armor: about $6/month

Committed-use discounts lower the VM and database prices substantially. Use `REGIONAL` Cloud SQL for a high-availability standby, at roughly double the database cost.

## Security notes

- **State:** Terraform state contains the generated secrets. Use the GCS backend in `versions.tf`, in a private, versioned bucket.
- **Admin password:** only its scrypt hash goes through Terraform and Secret Manager. The plain password never leaves your machine.
- **Exposure:** the VM accepts traffic only from Google's front-ends (port 8080) and IAP (SSH). Cloud SQL has no public IP, and the app reaches it through the Auth Proxy (IAM + TLS).
- **Sandbox:** code runs in Firecracker microVMs nested inside the Compute Engine VM. The executor container has no Docker socket. See the main README's security model.
- **Machine type:** nested virtualization requires an Intel machine series (N1, N2, C2, C3…). E2, AMD and Arm series are rejected by variable validation. If your organization enforces `constraints/compute.disableNestedVirtualization`, an admin must exempt this project.
- **Private repo:** if you make the repository private, give the VM read access, for example with a deploy key in Secret Manager or by mirroring to Cloud Source / Artifact Registry. Then adjust `repo_url`.

## Tear down

`deletion_protection = true` (the default) prevents deleting the database, which holds all interview records. To remove everything, set it to `false`, `terraform apply`, then `terraform destroy`.
