# Wake-up proxy: a Cloud Run service that owns the domain, scales to zero, and forwards to the VM
# (which is stopped between interviews). Staff with the wake key start the VM; nobody else can.
# Code: waker/waker.mjs, passed in through an environment variable, so there is no image to build.

resource "random_password" "wake_key" {
  length  = 32
  special = false
}

resource "google_secret_manager_secret" "wake_key" {
  secret_id = "${var.name}-wake-key"
  labels    = local.labels

  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "wake_key" {
  secret      = google_secret_manager_secret.wake_key.id
  secret_data = random_password.wake_key.result
}

resource "google_service_account" "waker" {
  account_id   = "${var.name}-waker"
  display_name = "OpenPad wake-up proxy"
}

resource "google_secret_manager_secret_iam_member" "waker" {
  secret_id = google_secret_manager_secret.wake_key.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.waker.email}"
}

# Only what waking needs: read the VM's status and start/resume it. Nothing that could change the VM
# (metadata, startup script, disks), because this service faces the internet. Custom role ids stay
# reserved for a week after deletion, hence the suffix.
resource "random_id" "waker_role" {
  byte_length = 3
}

resource "google_project_iam_custom_role" "waker" {
  role_id     = "${replace(var.name, "-", "_")}_waker_${random_id.waker_role.hex}"
  title       = "OpenPad wake-up proxy"
  permissions = ["compute.instances.get", "compute.instances.start", "compute.instances.resume"]
}

resource "google_compute_instance_iam_member" "waker" {
  instance_name = google_compute_instance.app.name
  zone          = var.zone
  role          = google_project_iam_custom_role.waker.id
  member        = "serviceAccount:${google_service_account.waker.email}"
}

# Starting a VM that has a service account attached may require acting as that account.
resource "google_service_account_iam_member" "waker_acts_as_vm" {
  service_account_id = google_service_account.vm.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.waker.email}"
}

resource "google_cloud_run_v2_service" "waker" {
  name                = "${var.name}-waker"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false
  labels              = local.labels

  template {
    service_account = google_service_account.waker.email
    # Maximum WebSocket lifetime; the editor reconnects by itself.
    timeout                          = "3600s"
    max_instance_request_concurrency = 200

    scaling {
      min_instance_count = 0
      max_instance_count = 3
    }

    vpc_access {
      network_interfaces {
        network    = google_compute_network.vpc.id
        subnetwork = google_compute_subnetwork.main.id
      }
      egress = "PRIVATE_RANGES_ONLY"
    }

    containers {
      image   = var.waker_image
      command = ["sh", "-c", "printf '%s' \"$WAKER_JS\" > /tmp/waker.mjs && exec node /tmp/waker.mjs"]

      ports {
        container_port = 8080
      }

      env {
        name  = "WAKER_JS"
        value = file("${path.module}/waker/waker.mjs")
      }
      env {
        name  = "UPSTREAM_HOST"
        value = google_compute_instance.app.network_interface[0].network_ip
      }
      env {
        name  = "UPSTREAM_PORT"
        value = "8080"
      }
      env {
        name  = "PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "ZONE"
        value = var.zone
      }
      env {
        name  = "INSTANCE"
        value = google_compute_instance.app.name
      }
      env {
        name = "WAKE_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.wake_key.secret_id
            version = "latest"
          }
        }
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle          = true # billed only while handling requests
        startup_cpu_boost = true
      }
    }
  }

  depends_on = [
    google_project_service.apis,
    google_secret_manager_secret_iam_member.waker,
    google_secret_manager_secret_version.wake_key,
  ]
}

# Public: the proxy itself decides who may wake the VM, and the app handles sign-in.
resource "google_cloud_run_v2_service_iam_member" "public" {
  name     = google_cloud_run_v2_service.waker.name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# Serves var.domain from the proxy with a Google-managed certificate. Needs the domain verified for
# the account running Terraform (README: "Domain").
resource "google_cloud_run_domain_mapping" "app" {
  name     = var.domain
  location = var.region

  metadata {
    namespace = var.project_id
    labels    = local.labels
  }

  spec {
    route_name = google_cloud_run_v2_service.waker.name
  }
}

# Optional: manage the DNS record when the zone lives in Cloud DNS in this project (subdomains).
resource "google_dns_record_set" "app" {
  count        = var.dns_managed_zone == "" ? 0 : 1
  managed_zone = var.dns_managed_zone
  name         = "${trimsuffix(var.domain, ".")}."
  type         = "CNAME"
  ttl          = 300
  rrdatas      = ["ghs.googlehosted.com."]
}
