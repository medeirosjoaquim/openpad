locals {
  labels = merge({ app = "openpad", managed-by = "terraform" }, var.labels)
  # Google Front End / health-check source ranges for external Application Load Balancers.
  lb_source_ranges = ["35.191.0.0/16", "130.211.0.0/22"]
  # Identity-Aware Proxy TCP forwarding (SSH without public IPs).
  iap_source_range = "35.235.240.0/20"
}

resource "google_project_service" "apis" {
  for_each = toset([
    "compute.googleapis.com",
    "sqladmin.googleapis.com",
    "servicenetworking.googleapis.com",
    "secretmanager.googleapis.com",
    "iap.googleapis.com",
    "logging.googleapis.com",
    "monitoring.googleapis.com",
  ])
  service            = each.value
  disable_on_destroy = false
}

# ---------------------------------------------------------------- network

resource "google_compute_network" "vpc" {
  name                    = "${var.name}-vpc"
  auto_create_subnetworks = false
  depends_on              = [google_project_service.apis]
}

resource "google_compute_subnetwork" "main" {
  name                     = "${var.name}-subnet"
  network                  = google_compute_network.vpc.id
  region                   = var.region
  ip_cidr_range            = "10.10.0.0/24"
  private_ip_google_access = true

  log_config {
    aggregation_interval = "INTERVAL_5_MIN"
    flow_sampling        = 0.2
  }
}

# The VM has no public IP; Cloud NAT gives it outbound access (packages, images, git).
resource "google_compute_router" "router" {
  name    = "${var.name}-router"
  network = google_compute_network.vpc.id
  region  = var.region
}

resource "google_compute_router_nat" "nat" {
  name                               = "${var.name}-nat"
  router                             = google_compute_router.router.name
  region                             = var.region
  nat_ip_allocate_option             = "AUTO_ONLY"
  source_subnetwork_ip_ranges_to_nat = "ALL_SUBNETWORKS_ALL_IP_RANGES"

  log_config {
    enable = true
    filter = "ERRORS_ONLY"
  }
}

resource "google_compute_firewall" "lb_to_app" {
  name          = "${var.name}-allow-lb"
  network       = google_compute_network.vpc.id
  direction     = "INGRESS"
  source_ranges = local.lb_source_ranges
  target_tags   = ["${var.name}-app"]

  allow {
    protocol = "tcp"
    ports    = ["8080"]
  }
}

resource "google_compute_firewall" "iap_ssh" {
  name          = "${var.name}-allow-iap-ssh"
  network       = google_compute_network.vpc.id
  direction     = "INGRESS"
  source_ranges = [local.iap_source_range]
  target_tags   = ["${var.name}-app"]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

# Private Service Access: Cloud SQL gets a private IP inside this VPC.
resource "google_compute_global_address" "private_services" {
  name          = "${var.name}-private-services"
  purpose       = "VPC_PEERING"
  address_type  = "INTERNAL"
  prefix_length = 20
  network       = google_compute_network.vpc.id
}

resource "google_service_networking_connection" "private_services" {
  network                 = google_compute_network.vpc.id
  service                 = "servicenetworking.googleapis.com"
  reserved_peering_ranges = [google_compute_global_address.private_services.name]
  # Google keeps reporting the peering as in use for a while after Cloud SQL is deleted, which makes
  # `terraform destroy` fail. Abandon it instead: it is removed together with the VPC.
  deletion_policy = "ABANDON"
  depends_on      = [google_project_service.apis]
}
