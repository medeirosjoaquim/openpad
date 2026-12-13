variable "project_id" {
  description = "Google Cloud project ID to deploy into."
  type        = string
}

variable "region" {
  description = "Region for the VM, the wake-up proxy (Cloud Run) and networking."
  type        = string
  default     = "us-central1"
}

variable "zone" {
  description = "Zone for the VM. Must offer the chosen (Intel) machine type."
  type        = string
  default     = "us-central1-a"
}

variable "name" {
  description = "Prefix for resource names."
  type        = string
  default     = "openpad"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,20}$", var.name))
    error_message = "Use 2-21 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "domain" {
  description = "Public hostname for OpenPad, e.g. pad.example.com. It is mapped to the wake-up proxy on Cloud Run, which issues a Google-managed TLS certificate once DNS points at it. You must be a verified owner of the domain (see README)."
  type        = string
}

variable "dns_managed_zone" {
  description = "Optional Cloud DNS managed zone (name, not DNS name) in this project. If set, the CNAME record for var.domain (a subdomain) is created automatically."
  type        = string
  default     = ""
}

# ---------------------------------------------------------------- application

variable "repo_url" {
  description = "Git repository the VM deploys from."
  type        = string
  default     = "https://github.com/medeirosjoaquim/openpad.git"
}

variable "git_ref" {
  description = "Branch, tag or commit to deploy. Pin a tag or commit for reproducible deployments."
  type        = string
  default     = "main"
}

variable "admin_username" {
  description = "Username of the bootstrap admin."
  type        = string
  default     = "admin"
}

variable "admin_password_hash" {
  description = "scrypt hash of the bootstrap admin password, from `npm run hash-password`. The plain password never reaches Terraform."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^scrypt[:$][0-9]+[:$][0-9]+[:$][0-9]+[:$][A-Za-z0-9+/=]+[:$][A-Za-z0-9+/=]+$", var.admin_password_hash))
    error_message = "Expected the output of `npm run hash-password` (scrypt:N:r:p:salt:hash)."
  }
}

# ---------------------------------------------------------------- single sign-on (optional)
# Google Workspace SSO. The infra password login above keeps working (break-glass admin).
# Create the OAuth client by hand (Terraform can't): see deploy/gcp/README.md "Single sign-on".

variable "oidc_client_id" {
  description = "OAuth 2.0 Web client ID. Empty = SSO disabled."
  type        = string
  default     = ""
}

variable "oidc_client_secret" {
  description = "OAuth 2.0 Web client secret (stored in Secret Manager)."
  type        = string
  default     = ""
  sensitive   = true
}

variable "oidc_issuer" {
  description = "OIDC issuer. Google Workspace by default; any OIDC provider works (Okta, Entra ID, ...)."
  type        = string
  default     = "https://accounts.google.com"
}

variable "oidc_allowed_domains" {
  description = "Email domains allowed to sign in, e.g. [\"example.com\"]. For Google this is checked against the Workspace hd claim."
  type        = list(string)
  default     = []
}

variable "oidc_admin_emails" {
  description = "People who always sign in as admin."
  type        = list(string)
  default     = []
}

variable "oidc_auto_provision_role" {
  description = "\"\" = only people an admin added under Users can sign in; \"interviewer\" = anyone in oidc_allowed_domains gets an interviewer account on first sign-in."
  type        = string
  default     = ""

  validation {
    condition     = contains(["", "interviewer"], var.oidc_auto_provision_role)
    error_message = "Use \"\" or \"interviewer\"."
  }
}

variable "enforce_sso" {
  description = "Staff must use SSO: in-app password accounts stop working. The bootstrap admin keeps its password as a break-glass login."
  type        = bool
  default     = false
}

variable "admin_totp_secret" {
  description = "Optional base32 TOTP secret from `npm run totp-secret`. When set, the bootstrap admin also needs a 6-digit authenticator code. Stored in Secret Manager."
  type        = string
  default     = ""
  sensitive   = true

  validation {
    condition     = var.admin_totp_secret == "" || can(regex("^[A-Z2-7]{26,}$", var.admin_totp_secret))
    error_message = "Expected the base32 value printed by `npm run totp-secret` (at least 128 bits)."
  }
}

# ---------------------------------------------------------------- compute

variable "machine_type" {
  description = "VM type. Firecracker needs nested virtualization, which Compute Engine supports on Intel series only (N1, N2, C2, C3, ...), not E2, AMD (N2D, C2D, C3D, T2D) or Arm."
  type        = string
  default     = "n2-standard-4"

  validation {
    condition     = !can(regex("^(e2|n2d|c2d|c3d|c4d|t2d|t2a|c4a|n4a)-", var.machine_type))
    error_message = "This machine series does not support nested virtualization. Use an Intel series such as n2-standard-4."
  }
}

variable "boot_disk_gb" {
  description = "Boot disk size (Docker images + microVM root filesystems need ~15 GB)."
  type        = number
  default     = 50
}

variable "max_concurrency" {
  description = "Concurrent code executions (each microVM uses ~350 MB, Java ~860 MB)."
  type        = number
  default     = 4
}

# ---------------------------------------------------------------- sleep between interviews

variable "idle_shutdown_minutes" {
  description = "Power the VM off after this many minutes with nobody connected and no use. Staff wake it again by opening OpenPad. 0 = never sleep (always on)."
  type        = number
  default     = 30

  validation {
    condition     = var.idle_shutdown_minutes == 0 || var.idle_shutdown_minutes >= 10
    error_message = "Use 0 (never) or at least 10 minutes."
  }
}

variable "idle_shutdown_connected_minutes" {
  description = "Power off even with someone still connected (e.g. a forgotten browser tab) after this many minutes without edits, runs or page loads."
  type        = number
  default     = 120
}

variable "snapshot_retention_days" {
  description = "Days to keep the daily boot-disk snapshots (they hold the database)."
  type        = number
  default     = 14
}

variable "waker_image" {
  description = "Container image for the wake-up proxy. Any image with Node 24 and sh works; the proxy's code is passed in, so there is nothing to build."
  type        = string
  default     = "docker.io/library/node:24-alpine"
}

variable "labels" {
  description = "Labels added to all resources that support them."
  type        = map(string)
  default     = {}
}
