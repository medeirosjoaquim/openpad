# Deploying OpenPad on Google Cloud (Terraform)

This deployment costs money only on days you interview. Between interviews the VM is powered off. The
only always-on parts are a disk, its snapshots and a proxy on Cloud Run that scales to zero.

```
                    ┌────────────── Google Cloud project ─────────────────────────────────┐
 staff /            │                                                                     │
 candidates ────────┼─▶ Cloud Run: wake-up proxy (your domain, managed TLS, scales to 0)    │
                    │        │ VM asleep: staff with the wake key start it; others wait     │
                    │        │ VM awake:  forwards HTTP + WebSockets (Direct VPC egress)    │
                    │        ▼ :8080                                                        │
                    │   Compute Engine VM  (Intel, nested virtualization, no public IP)     │
                    │   ├─ app                         powers itself off after 30 idle min  │
                    │   ├─ executor ─ one Firecracker microVM per Run/Test click (/dev/kvm) │
                    │   └─ postgres  (on the boot disk; daily snapshots)                    │
                    │   Secret Manager · Cloud NAT (egress) · IAP (SSH)                     │
                    └─────────────────────────────────────────────────────────────────────┘
```

## How a day with interviews works

1. **An interviewer opens OpenPad.** The browser has the wake cookie, so the proxy starts the VM and shows *Starting OpenPad…*. About a minute later the page reloads into OpenPad.
2. **A candidate opens their link while the VM is asleep.** They see *This interview room isn't open yet*. The page continues by itself once an interviewer has started OpenPad. Candidates, and anyone else without the wake key, can't start the VM.
3. **Code runs.** Each Run or Test click boots a fresh Firecracker microVM inside the VM, runs the code (10 s limit, 20 s for Java) and destroys it. Nothing idles between clicks.
4. **After the last interview.** Once nobody is connected and nothing has happened for `idle_shutdown_minutes` (30 by default), the VM powers itself off. A forgotten open tab doesn't keep it running: after `idle_shutdown_connected_minutes` (120) with no edits, runs or page loads, it powers off anyway.

"Use" means signed-in staff requests, candidate-link requests, edits and code runs. Health checks, the login page, bots and WebSocket keep-alives don't count. It's measured by the app (`/internal/activity`, which the proxy never forwards). The check is `idle-shutdown.sh`, run every minute by a systemd timer.

## What gets created

| Resource | Details |
|---|---|
| VPC, subnet, Cloud Router + NAT | The VM has no public IP. Outbound access (packages, images, git) goes through NAT. |
| Firewall | Port 8080 only from the subnet (the proxy's Direct VPC egress). Port 22 only from IAP. |
| Compute Engine VM | `n2-standard-4`, Ubuntu 24.04, **nested virtualization** (needed for Firecracker), Shielded VM, OS Login, a minimal service account. Runs app, executor and PostgreSQL 16 with Docker Compose. |
| Snapshot schedule | Daily snapshots of the boot disk (which holds the database), kept 14 days. |
| Cloud Run service (wake-up proxy) | `waker/waker.mjs` on the stock `node:24-alpine` image. The code is passed in, so there is no build or registry. Scales 0–3. Its service account can only *get*, *start* and *resume* this one VM. |
| Cloud Run domain mapping | Serves your domain from the proxy with a Google-managed certificate. |
| Secret Manager | Executor token, DB password and wake key (all generated), your admin password hash, and the admin TOTP secret and SSO client secret if set. The VM reads its secrets; the proxy only reads the wake key. |
| Cloud DNS record (optional) | Created automatically for a subdomain if you set `dns_managed_zone`. |

On boot (every wake-up), the VM checks out the repository at `git_ref` and writes `.env` from Secret Manager. It starts `docker-compose.yml` with `docker-compose.postgres.yml`. It rebuilds the sandbox images and Firecracker assets only when the checked-out commit changed. A wake-up therefore takes about a minute; a deploy of a new commit takes 5–10.

## Prerequisites

- A Google Cloud project with billing enabled, and permission to create the resources above (Owner, or Editor plus Security Admin, is simplest).
- `gcloud` signed in (`gcloud auth application-default login`) and Terraform ≥ 1.6.
- A domain you control, verified for the account that runs Terraform. See [Domain](#domain) below.
- Node 24 locally, to hash the admin password (or use the Docker one-liner in the main README).
- If your organization restricts `allUsers` IAM bindings (domain-restricted sharing), allow public invocation for this Cloud Run service. The proxy and the app do their own access control.

## Domain

OpenPad is served on your own hostname, for example `pad.example.com`, through a Cloud Run domain mapping. Google requires the following before `terraform apply` can create the mapping.

**1. A domain you control.** A subdomain of a domain you already own is fine and is the simplest option (`pad.example.com`). The `*.run.app` address Cloud Run gives the proxy is not enough on its own. The app's origin checks (cookies, CSRF, WebSockets) are tied to `https://<domain>`.

**2. Verified ownership, by the identity that runs Terraform.** Google only maps domains that the caller has verified in [Search Console](https://search.google.com/search-console):

```bash
gcloud domains verify example.com      # opens Search Console in the browser
gcloud domains list-user-verified      # should now list example.com
```

- Verify the **registered domain** (`example.com`). Its subdomains are then covered.
- Search Console asks you to add a `TXT` record at your DNS provider. Keep that record: removing it can revoke the verification.
- Any Google account works, including a personal Gmail one. No Google Workspace is needed.
- If Terraform runs as a **service account** (CI), add that service account's email as an **Owner** of the property in Search Console (*Settings → Users and permissions*). Verifying with your own account alone is not enough.
- Without verification, `terraform apply` fails on `google_cloud_run_domain_mapping.app` with a message that the caller is not a verified owner. Verify, then apply again.

**3. A region that supports Cloud Run domain mappings.** Not every region does. The default, `us-central1`, does. If you change `region`, check the current list in the [Cloud Run docs](https://cloud.google.com/run/docs/mapping-custom-domains).

**4. DNS records pointing at Google.**

| Hostname | Record |
|---|---|
| Subdomain (`pad.example.com`) | `CNAME` → `ghs.googlehosted.com.` (created for you if `dns_managed_zone` is set) |
| Apex (`example.com`) | The `A` and `AAAA` records listed in the `dns_records` output |

If the name already has other records (for example an old `A` record from the load-balancer version), remove them. A `CNAME` can't coexist with other records.

**5. Certificate.** Google issues a managed certificate once DNS resolves, usually within 15–60 minutes and occasionally a few hours. Until then the site fails with a TLS error. Check progress with the `certificate_status` output command and wait for `CertificateProvisioned` and `Ready` to be `True`.

**Changing the domain later:** set `domain`, run `terraform apply` (the mapping is replaced), update DNS, then run `redeploy`. `PUBLIC_ORIGIN` on the VM is written from `domain`, so the app needs the redeploy to pick it up. Candidate links already sent out use the old hostname and stop working.

## Deploy

```bash
cd deploy/gcp
cp terraform.tfvars.example terraform.tfvars

# Admin password hash (run in the repository root); paste into terraform.tfvars
(cd ../.. && npm run hash-password)

# Recommended: authenticator-app code for that admin; paste ADMIN_TOTP_SECRET's value into admin_totp_secret
(cd ../.. && npm run totp-secret)

$EDITOR terraform.tfvars          # project_id, domain, admin_password_hash, admin_totp_secret; pin git_ref

terraform init
terraform apply
```

Then:

1. **DNS:** create the records from [Domain](#domain) step 4. Skip this for a subdomain if you set `dns_managed_zone`.
2. **Certificate:** Google issues it once DNS resolves (see [Domain](#domain) step 5).
3. **First boot:** the VM starts right away and builds everything, in about 5–10 minutes. Follow it with the `deploy_logs` output command.
4. **Wake key:** `terraform output -raw wake_key`. Open the `wake_url` output on each interviewer's browser and enter the key once; the browser remembers it for 180 days. Share the key only with staff.
5. Open `https://your-domain`, sign in as `admin`, and add interviewers under **Users**.

**Pin `git_ref`** to a tag or commit. With a branch such as `main`, a wake-up after someone pushed deploys the new commit, which means a 5–10 minute rebuild at the start of an interview.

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
4. Run `terraform apply`, then the `redeploy` output command (wake OpenPad first if it's asleep).

By default only people an admin adds under **Users → Add user → Single sign-on** (by work email) can sign in. Details are in the main [README](../../README.md#single-sign-on-google-workspace).

## Operate

| Task | How |
|---|---|
| Start OpenPad before an interview | Open it in a browser that has the wake key. Or use the `start_vm` output command. |
| Stop it now | `gcloud compute instances stop <vm_name> --zone <zone>`. Otherwise it stops by itself when idle. |
| Always on (no sleeping) | `idle_shutdown_minutes = 0`, `terraform apply`, then `redeploy`. |
| Deploy a new version | Set `git_ref` and `terraform apply`. Then wake OpenPad and run the `redeploy` output command, or let the next wake-up deploy it. |
| Logs | Wake the VM, SSH with the `ssh` output, then `cd /opt/openpad && sudo docker compose -f docker-compose.yml -f docker-compose.postgres.yml logs -f`. Idle decisions: `journalctl -t openpad-idle`. Proxy logs: Cloud Run in Cloud Logging. |
| Turn SSO on/off or change who is admin | Edit the `oidc_*` variables, `terraform apply`, redeploy. Unsetting `oidc_client_id` turns SSO off. |
| Add or replace the admin's authenticator | `npm run totp-secret`, set `admin_totp_secret`, `terraform apply`, redeploy, then add the new key to your app. |
| Change admin password | `npm run hash-password`, update `admin_password_hash`, `terraform apply`, redeploy. |
| Rotate the wake key | `terraform apply -replace=random_password.wake_key`. Every browser has to enter the new key. |
| Rotate executor token / DB password | `terraform apply -replace=random_password.executor_token` (or `random_password.db`), then redeploy. For the DB password also run `ALTER USER openpad PASSWORD '…'` in the postgres container, because Postgres keeps the password it was created with. |
| Database backups | Daily boot-disk snapshots (`snapshot_retention_days`). Restore by creating a disk from a snapshot. For an extra copy: `sudo docker compose … exec -T postgres pg_dump -U openpad -Fc openpad > openpad.dump`. |
| Scale | Larger `machine_type` and higher `max_concurrency`. Keep **one** VM: live collaboration state lives in that process. |

## Costs (rough, us-central1, on-demand)

Fixed, even while asleep:

- Boot disk, 50 GB `pd-balanced`: about $5/month. Lower `boot_disk_gb` to about 30 to save a little.
- Snapshots: incremental, usually under $2/month.
- Secret Manager: under $1/month.
- Cloud Run proxy at idle: $0.

Per hour the VM is awake:

- `n2-standard-4`: about $0.19/hour. For example, 8 interview days × 4 hours ≈ $6.
- Cloud NAT and Cloud Run while serving: cents. The Cloud Run free tier usually covers it.

So, typically **$8–15/month**, compared with about $250/month for the earlier always-on setup (VM, Cloud SQL, load balancer, Cloud Armor, NAT).

## Security notes

- **State:** Terraform state contains the generated secrets. Use the GCS backend in `versions.tf`, in a private, versioned bucket.
- **Admin password:** only its scrypt hash goes through Terraform and Secret Manager. The plain password never leaves your machine.
- **Waking:** only browsers that entered the wake key (stored as an HMAC cookie: HttpOnly, Secure, SameSite=Lax) can start the VM. The proxy's service account can only read, start and resume this one VM. It can't change its metadata, startup script or disks.
- **Exposure:** the VM has no public IP and accepts port 8080 only from its own subnet (the proxy) and SSH only from IAP. Postgres is reachable only from the app container.
- **Rate limiting:** the app's own per-route limits apply. There is no Cloud Armor in front of Cloud Run. If you need an edge WAF, put an external load balancer with a serverless NEG in front of the proxy (about $18/month extra).
- **Sandbox:** code runs in Firecracker microVMs nested inside the Compute Engine VM. The executor container has no Docker socket. See the main README's security model.
- **Machine type:** nested virtualization requires an Intel machine series (N1, N2, C2, C3…). E2, AMD and Arm series are rejected by variable validation. If your organization enforces `constraints/compute.disableNestedVirtualization`, an admin must exempt this project.
- **Private repo:** if you make the repository private, give the VM read access, for example with a deploy key in Secret Manager or by mirroring to Cloud Source / Artifact Registry. Then adjust `repo_url`.

## Upgrading from the Cloud SQL + load balancer version

Earlier versions ran Cloud SQL and an HTTPS load balancer around the clock. To move an existing deployment across without losing data:

1. **Export the database** while the old setup still runs. SSH in with the `ssh` output, then:
   ```bash
   sudo bash -c 'cd /opt/openpad && set -a && . ./.env && mkdir -p /var/lib/openpad/migrate &&
     docker run --rm --network openpad_db -e PGPASSWORD="$DB_PASSWORD" -v /var/lib/openpad/migrate:/out \
       postgres:16-alpine pg_dump -h cloudsql-proxy -U "$DB_USER" -d "$DB_NAME" -Fc -f /out/cloudsql.dump'
   sudo ls -l /var/lib/openpad/migrate   # keep a copy elsewhere too, e.g. gcloud storage cp
   ```
2. **Let Terraform delete Cloud SQL.** On the old checkout, run `terraform apply -var deletion_protection=false`. Alternatively, keep the instance and delete it yourself later: `terraform state rm google_sql_database_instance.main google_sql_database.app google_sql_user.app`.
3. **Apply this version:** set `git_ref` to it and run `terraform apply`. This removes the load balancer and Cloud Armor, and creates the proxy and domain mapping. If deleting `private_services` fails because the peering is still in use, run `terraform state rm google_compute_global_address.private_services`. The reservation is free and goes away with the VPC.
4. **Redeploy:** run the `redeploy` output command. The startup script starts Postgres on the VM and restores `cloudsql.dump` into it, because the new database is empty. It then renames the dump to `cloudsql.dump.restored-…`.
5. **DNS:** replace the old `A` record (load balancer IP) with the `CNAME` above. Wait for the certificate, then hand out the wake key.

## Tear down

`terraform destroy` removes everything, including the VM disk and with it the database. Snapshots are kept (`KEEP_AUTO_SNAPSHOTS`); delete them in the console when you no longer need them.
