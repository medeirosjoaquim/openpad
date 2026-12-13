#!/bin/bash
# Powers this VM off once OpenPad has not been used for a while, so it only costs money on interview
# days. Runs every minute from openpad-idle.timer (installed by startup.sh.tftpl). Settings come from
# /etc/default/openpad-idle:
#
#   IDLE_MINUTES            nobody connected and no use for this long -> power off (0 = never)
#   CONNECTED_IDLE_MINUTES  someone still connected (e.g. a forgotten tab) but no edits, runs or page
#                           loads for this long -> power off anyway
#   BOOT_GRACE_MINUTES      never in the first minutes after boot (first-time builds take a while)
#
# "Use" is measured by the app (GET /internal/activity): signed-in staff requests, candidate-link
# requests, edits and code runs. The wake-up proxy starts the VM again the next time staff open OpenPad.
# (The *_FILE / OPENPAD_IDLE_CONF / DEPLOY_LOCK overrides exist for testing.)
set -u
. "${OPENPAD_IDLE_CONF:-/etc/default/openpad-idle}"

[ "${IDLE_MINUTES:-0}" -gt 0 ] || exit 0
uptime_s=$(cut -d. -f1 "${UPTIME_FILE:-/proc/uptime}")
[ "$uptime_s" -ge $(( ${BOOT_GRACE_MINUTES:-20} * 60 )) ] || exit 0
# Never in the middle of a (re)deploy: the startup script holds this file while it runs.
[ ! -e "${DEPLOY_LOCK:-/run/openpad-deploying}" ] || exit 0

FAILS=${FAILS_FILE:-/run/openpad-idle-failures}
off() {
  logger -t openpad-idle "$1: powering off"
  systemctl poweroff
}

if json=$(curl -fsS --max-time 5 http://127.0.0.1:8080/internal/activity); then
  rm -f "$FAILS"
  read -r idle conns runs < <(python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["idleSeconds"], d["connections"], d["runs"])' <<<"$json")
  [ "$runs" -eq 0 ] || exit 0
  limit=$IDLE_MINUTES
  [ "$conns" -eq 0 ] || limit=${CONNECTED_IDLE_MINUTES:-120}
  [ "$idle" -lt $(( limit * 60 )) ] || off "idle for ${idle}s with ${conns} open connection(s)"
else
  # The app is down (crashed, or a deploy failed): don't keep paying for a machine nobody can use.
  n=$(( $(cat "$FAILS" 2>/dev/null || echo 0) + 1 ))
  echo "$n" >"$FAILS"
  [ "$n" -lt "$IDLE_MINUTES" ] || off "app unreachable for ${n} minutes"
fi
