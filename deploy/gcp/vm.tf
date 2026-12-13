resource "google_service_account" "vm" {
  account_id   = "${var.name}-vm"
  display_name = "OpenPad VM"
}

# Least privilege: talk to Cloud SQL through the Auth Proxy, write logs/metrics. Secret access is
# granted per secret in secrets.tf.
resource "google_project_iam_member" "vm" {
  for_each = toset([
    "roles/cloudsql.client",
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
    # No access_config: no public IP. Ingress via the load balancer, SSH via IAP, egress via Cloud NAT.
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
    # Runs on every boot; re-run by hand after changing git_ref (see README).
    startup-script = templatefile("${path.module}/startup.sh.tftpl", {
      project_id        = var.project_id
      repo_url          = var.repo_url
      git_ref           = var.git_ref
      domain            = var.domain
      admin_username    = var.admin_username
      secret_prefix     = var.name
      cloudsql_instance = google_sql_database_instance.main.connection_name
      db_name           = google_sql_database.app.name
      db_user           = google_sql_user.app.name
      max_concurrency   = var.max_concurrency
      sso_enabled       = local.sso_enabled
      oidc_issuer       = var.oidc_issuer
      oidc_client_id    = var.oidc_client_id
      oidc_domains      = join(",", var.oidc_allowed_domains)
      oidc_admins       = join(",", var.oidc_admin_emails)
      oidc_auto_role    = var.oidc_auto_provision_role
      password_login    = var.enforce_sso ? "infra-admin" : "everyone"
      admin_totp        = var.admin_totp_secret != ""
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

resource "google_compute_instance_group" "app" {
  name      = "${var.name}-ig"
  zone      = var.zone
  instances = [google_compute_instance.app.self_link]

  named_port {
    name = "http"
    port = 8080
  }
}
