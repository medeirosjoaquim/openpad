output "url" {
  description = "OpenPad URL (works once DNS points at Cloud Run and the certificate is issued)."
  value       = "https://${var.domain}"
}

output "wake_url" {
  description = "Staff open this once per browser and enter the wake key; after that, opening OpenPad starts it."
  value       = "https://${var.domain}/_openpad/wake"
}

output "wake_key" {
  description = "Show with: terraform output -raw wake_key"
  value       = random_password.wake_key.result
  sensitive   = true
}

output "dns_records" {
  description = "DNS records to create for var.domain (done for you for a subdomain if dns_managed_zone is set)."
  value       = try(google_cloud_run_domain_mapping.app.status[0].resource_records, [])
}

output "vm_name" {
  value = google_compute_instance.app.name
}

output "start_vm" {
  description = "Start the VM by hand (normally the wake-up proxy does this)."
  value       = "gcloud compute instances start ${google_compute_instance.app.name} --zone ${var.zone} --project ${var.project_id}"
}

output "ssh" {
  description = "SSH into the VM through Identity-Aware Proxy (no public IP). The VM must be running."
  value       = "gcloud compute ssh ${google_compute_instance.app.name} --zone ${var.zone} --project ${var.project_id} --tunnel-through-iap"
}

output "deploy_logs" {
  description = "Follow the bootstrap/deploy log on the VM."
  value       = "gcloud compute ssh ${google_compute_instance.app.name} --zone ${var.zone} --project ${var.project_id} --tunnel-through-iap -- sudo tail -f /var/log/openpad-startup.log"
}

output "redeploy" {
  description = "Re-run the deployment on a running VM (e.g. after changing git_ref)."
  value       = "gcloud compute ssh ${google_compute_instance.app.name} --zone ${var.zone} --project ${var.project_id} --tunnel-through-iap -- sudo google_metadata_script_runner startup"
}

output "certificate_status" {
  description = "Check the domain mapping and its certificate (CertificateProvisioned / Ready)."
  value       = "gcloud beta run domain-mappings describe --domain ${var.domain} --region ${var.region} --project ${var.project_id} --format='yaml(status.conditions)'"
}
