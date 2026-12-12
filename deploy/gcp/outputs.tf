output "url" {
  description = "OpenPad URL (works once DNS points at load_balancer_ip and the certificate is ACTIVE)."
  value       = "https://${var.domain}"
}

output "load_balancer_ip" {
  description = "Create an A record for var.domain pointing here (done for you if dns_managed_zone is set)."
  value       = google_compute_global_address.lb.address
}

output "vm_name" {
  value = google_compute_instance.app.name
}

output "ssh" {
  description = "SSH into the VM through Identity-Aware Proxy (no public IP)."
  value       = "gcloud compute ssh ${google_compute_instance.app.name} --zone ${var.zone} --project ${var.project_id} --tunnel-through-iap"
}

output "deploy_logs" {
  description = "Follow the bootstrap/deploy log on the VM."
  value       = "gcloud compute ssh ${google_compute_instance.app.name} --zone ${var.zone} --project ${var.project_id} --tunnel-through-iap -- sudo tail -f /var/log/openpad-startup.log"
}

output "redeploy" {
  description = "Re-run the deployment on the VM (e.g. after changing git_ref)."
  value       = "gcloud compute ssh ${google_compute_instance.app.name} --zone ${var.zone} --project ${var.project_id} --tunnel-through-iap -- sudo google_metadata_script_runner startup"
}

output "certificate_status" {
  description = "Check TLS certificate provisioning (PROVISIONING -> ACTIVE after DNS propagates)."
  value       = "gcloud compute ssl-certificates describe ${google_compute_managed_ssl_certificate.app.name} --project ${var.project_id} --format='value(managed.status, managed.domainStatus)'"
}

output "cloudsql_instance" {
  value = google_sql_database_instance.main.connection_name
}
