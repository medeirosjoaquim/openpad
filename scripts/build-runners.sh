#!/bin/sh
# Builds the sandbox runner images used by the executor.
set -eu
cd "$(dirname "$0")/../runners"
PREFIX="${SANDBOX_IMAGE_PREFIX:-openpad-runner}"
for lang in node python java; do
  echo ">> building ${PREFIX}-${lang}"
  docker build -q -t "${PREFIX}-${lang}:latest" -f "${lang}/Dockerfile" .
done
