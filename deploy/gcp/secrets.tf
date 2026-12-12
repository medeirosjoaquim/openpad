# Generated secrets. They also end up in Terraform state: keep state in a private bucket.
resource "random_password" "executor_token" {
  length  = 48
  special = false
}

resource "random_password" "db" {
  length  = 32
  special = false # safe inside a connection string without URL-encoding
}

locals {
  secrets = {
    "executor-token"      = random_password.executor_token.result
    "db-password"         = random_password.db.result
    "admin-password-hash" = var.admin_password_hash
  }
}

resource "google_secret_manager_secret" "app" {
  for_each  = local.secrets
  secret_id = "${var.name}-${each.key}"
  labels    = local.labels

  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "app" {
  for_each    = local.secrets
  secret      = google_secret_manager_secret.app[each.key].id
  secret_data = each.value
}

# Only the VM's service account can read them.
resource "google_secret_manager_secret_iam_member" "vm" {
  for_each  = local.secrets
  secret_id = google_secret_manager_secret.app[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.vm.email}"
}
