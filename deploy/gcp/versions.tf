terraform {
  required_version = ">= 1.6"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
  }

  # Recommended: keep state in a private, versioned GCS bucket (state contains generated secrets).
  #   gcloud storage buckets create gs://YOUR-PROJECT-tfstate --location=REGION --uniform-bucket-level-access
  #   gcloud storage buckets update gs://YOUR-PROJECT-tfstate --versioning
  # then uncomment and run `terraform init -migrate-state`:
  #
  # backend "gcs" {
  #   bucket = "YOUR-PROJECT-tfstate"
  #   prefix = "openpad"
  # }
}

provider "google" {
  project = var.project_id
  region  = var.region
  zone    = var.zone
}
