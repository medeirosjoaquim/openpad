#!/bin/sh
# PID 1 inside an OpenPad Firecracker microVM (EXECUTOR_BACKEND=firecracker).
#
# Block devices attached by the executor:
#   /dev/vda  root filesystem (this runner image as ext4), read-only
#   /dev/vdb  payload tar (source files + .op/*), read-only, readable by root only
#   /dev/vdc  output device; receives the sectioned output of run.sh
# The VM has no network device at all. The kernel command line carries the limits
# (openpad.pids=N). User code runs as uid/gid 65534 with no_new_privs and no capabilities.

PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[ -f /opt/openpad/env.sh ] && . /opt/openpad/env.sh
export PATH HOME=/tmp

mount -t proc -o nosuid,nodev,noexec proc /proc
mount -t sysfs -o nosuid,nodev,noexec sys /sys
mountpoint -q /dev || mount -t devtmpfs -o nosuid,noexec dev /dev
mount -t tmpfs -o nosuid,nodev,noexec,size=64m,mode=1777 tmp /tmp
# Hide kernel interfaces that user code has no business reading.
mount -t tmpfs -o ro,size=0 none /sys 2>/dev/null

PIDS=64
for arg in $(cat /proc/cmdline); do
  case "$arg" in
    openpad.pids=*) PIDS="${arg#openpad.pids=}" ;;
  esac
done

cd /tmp || exit 1
ulimit -u "$PIDS" 2>/dev/null
ulimit -n 256
ulimit -c 0
ulimit -f 65536

# /dev/vdb and /dev/vdc are opened here, as root, and handed over as stdin/stdout.
# setpriv --nnp sets no_new_privs (inherited, irreversible); su then switches root -> nobody, which
# clears every capability and the supplementary groups. Nothing after this can regain root.
setpriv --nnp su -p -s /bin/sh nobody -c /opt/openpad/run.sh </dev/vdb >/dev/vdc 2>/dev/console

sync
# reboot=k on the kernel command line makes Firecracker exit when the guest reboots.
reboot -f
