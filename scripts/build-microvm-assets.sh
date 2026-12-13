#!/bin/sh
# Prepares everything the Firecracker backend needs, into ${MICROVM_DIR:-./microvm}:
#   firecracker          Firecracker VMM binary (pinned release, SHA-256 verified)
#   vmlinux              guest kernel (Firecracker CI build, SHA-256 verified)
#   rootfs-<lang>.ext4   root filesystem of each runner image (scripts/build-runners.sh first)
set -eu
cd "$(dirname "$0")/.."
OUT="${MICROVM_DIR:-./microvm}"
PREFIX="${SANDBOX_IMAGE_PREFIX:-openpad-runner}"
FC_VERSION="v1.18.0"
FC_SHA256="1ac8eec866dd5eea14efecf6323e22b23eea24054545338a5b34bc5bca6623cd"
KERNEL_URL="https://s3.amazonaws.com/spec.ccfc.min/firecracker-ci/v1.15/x86_64/vmlinux-6.1.155"
KERNEL_SHA256="e20e46d0c36c55c0d1014eb20576171b3f3d922260d9f792017aeff53af3d4f2"

[ "$(uname -m)" = "x86_64" ] || { echo "only x86_64 is wired up (adjust URLs for aarch64)"; exit 1; }
# The executor reads these as a non-root user: set modes explicitly, whatever the caller's umask.
mkdir -p "$OUT"
chmod 0755 "$OUT"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if [ ! -x "$OUT/firecracker" ]; then
  echo ">> downloading Firecracker $FC_VERSION"
  curl -fsSL -o "$TMP/fc.tgz" "https://github.com/firecracker-microvm/firecracker/releases/download/$FC_VERSION/firecracker-$FC_VERSION-x86_64.tgz"
  echo "$FC_SHA256  $TMP/fc.tgz" | sha256sum -c -
  tar -xzf "$TMP/fc.tgz" -C "$TMP"
  install -m 0755 "$TMP/release-$FC_VERSION-x86_64/firecracker-$FC_VERSION-x86_64" "$OUT/firecracker"
fi

if [ ! -f "$OUT/vmlinux" ]; then
  echo ">> downloading guest kernel"
  curl -fsSL -o "$TMP/vmlinux" "$KERNEL_URL"
  echo "$KERNEL_SHA256  $TMP/vmlinux" | sha256sum -c -
  install -m 0644 "$TMP/vmlinux" "$OUT/vmlinux"
fi

for lang in node python java; do
  img="${PREFIX}-${lang}:latest"
  echo ">> building rootfs-${lang}.ext4 from ${img}"
  cid="$(docker create "$img")"
  docker export "$cid" | docker run --rm -i -v "$(cd "$OUT" && pwd):/out" alpine:3.22 sh -euc "
    apk add -q --no-cache e2fsprogs >/dev/null
    mkdir /r && tar -x -C /r
    size=\$(( \$(du -sm /r | cut -f1) * 5 / 4 + 32 ))
    rm -f /out/rootfs-${lang}.ext4.tmp
    mkfs.ext4 -q -d /r -L root -m 0 -O ^has_journal /out/rootfs-${lang}.ext4.tmp \${size}M
    mv /out/rootfs-${lang}.ext4.tmp /out/rootfs-${lang}.ext4
    chown $(id -u):$(id -g) /out/rootfs-${lang}.ext4
    chmod 0644 /out/rootfs-${lang}.ext4
  "
  docker rm "$cid" >/dev/null
done
ls -la "$OUT"
