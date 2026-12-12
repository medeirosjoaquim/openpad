#!/bin/sh
# Build-time hardening shared by all runner images (also the root filesystem of the microVMs).
set -eu
# Package managers / network tools are useless without network and only widen the attack surface.
rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
       /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn* /opt/yarn* \
       /usr/local/bin/pip* /sbin/apk /etc/apk /lib/apk /usr/share/apk 2>/dev/null || true
# Strip every setuid/setgid bit (defence in depth on top of no-new-privileges).
find / -xdev -type f \( -perm -4000 -o -perm -2000 \) -exec chmod a-s {} + 2>/dev/null || true
# Lock all accounts.
sed -i 's#^\([^:]*\):[^:]*:#\1:!:#' /etc/shadow 2>/dev/null || true
# Firecracker boots /opt/openpad/init.sh directly from the kernel, which does not see Docker's ENV:
# record the image environment so the guest init can restore it.
export -p | grep -vE ' (HOSTNAME|PWD|SHLVL|OLDPWD|_)=' > /opt/openpad/env.sh
rm -f /opt/openpad/harden.sh
chmod 0555 /opt/openpad/run.sh /opt/openpad/init.sh
chmod 0444 /opt/openpad/env.sh
