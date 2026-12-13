resource "google_service_account" "vm" {
  account_id   = "${var.name}-vm"
  display_name = "OpenPad VM"
}

# Least privilege: write logs/metrics. Secret access is granted per secret in secrets.tf.
resource "google_project_iam_member" "vm" {
  for_each = toset([
    "roles/logging.logWriter",
    "roles/monitoring.metricWriter",
  ])
  project = var.project_id
  role    = each.value
  member  = "serviceAccount:${google_service_account.vm.email}"
}

resource "google_compute_instance" "app" {
  name         = "${var.name}-vm"
  machine_type = var.machine_type
  zone         = var.zone
  tags         = ["${var.name}-app"]
  labels       = local.labels

  # Firecracker needs /dev/kvm inside the VM.
  advanced_machine_features {
    enable_nested_virtualization = true
  }

  boot_disk {
    initialize_params {
      image  = "ubuntu-os-cloud/ubuntu-2404-lts-amd64"
      size   = var.boot_disk_gb
      type   = "pd-balanced"
      labels = local.labels
    }
  }

  network_interface {
    subnetwork = google_compute_subnetwork.main.id
    # No access_config: no public IP. Ingress via the wake-up proxy (waker.tf), SSH via IAP, egress via Cloud NAT.
    # The ephemeral internal IP stays the same across stop/start; the wake-up proxy forwards to it.
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  service_account {
    email  = google_service_account.vm.email
    scopes = ["cloud-platform"] # actual permissions come from IAM roles above
  }

  metadata = {
    enable-oslogin         = "TRUE"
    block-project-ssh-keys = "TRUE"
    # Runs on every boot (each wake-up); rebuilds only when the checked-out commit changed.
    startup-script = templatefile("${path.module}/startup.sh.tftpl", {
      project_id             = var.project_id
      repo_url               = var.repo_url
      git_ref                = var.git_ref
      domain                 = var.domain
      admin_username         = var.admin_username
      secret_prefix          = var.name
      idle_minutes           = var.idle_shutdown_minutes
      connected_idle_minutes = var.idle_shutdown_connected_minutes
      max_concurrency        = var.max_concurrency
      sso_enabled            = local.sso_enabled
      oidc_issuer            = var.oidc_issuer
      oidc_client_id         = var.oidc_client_id
      oidc_domains           = join(",", var.oidc_allowed_domains)
      oidc_admins            = join(",", var.oidc_admin_emails)
      oidc_auto_role         = var.oidc_auto_provision_role
      password_login         = var.enforce_sso ? "infra-admin" : "everyone"
      admin_totp             = var.admin_totp_secret != ""
    })
  }

  allow_stopping_for_update = true

  depends_on = [
    google_project_iam_member.vm,
    google_secret_manager_secret_iam_member.vm,
    google_secret_manager_secret_version.app,
    terraform_data.nat_ready,
  ]
}

# Make sure outbound internet (NAT) exists before the VM's first boot needs it.
resource "terraform_data" "nat_ready" {
  input = google_compute_router_nat.nat.id
}

# Daily snapshots of the boot disk, which holds the database (Postgres runs on the VM). A stopped VM
# changes nothing, so snapshots between interview days are nearly free (they are incremental).
resource "google_compute_resource_policy" "snapshots" {
  name   = "${var.name}-daily-snapshots"
  region = var.region

  snapshot_schedule_policy {
    schedule {
      daily_schedule {
        days_in_cycle = 1
        start_time    = "03:00"
      }
    }
    retention_policy {
      max_retention_days    = var.snapshot_retention_days
      on_source_disk_delete = "KEEP_AUTO_SNAPSHOTS"
    }
    snapshot_properties {
      labels            = local.labels
      storage_locations = [var.region]
    }
  }
}

resource "google_compute_disk_resource_policy_attachment" "snapshots" {
  name = google_compute_resource_policy.snapshots.name
  disk = google_compute_instance.app.name # the boot disk is named after the instance
  zone = var.zone
}
