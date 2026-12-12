#!/bin/sh
# OpenPad sandbox entrypoint. Runs as an unprivileged user inside a locked-down
# container (or microVM). Shared by every runner image and every backend.
#
# Protocol
#   stdin : a tar archive produced by the executor containing the source files and
#             .op/nonce    random per-run marker (removed before user code starts)
#             .op/timeout  wall-clock limit in seconds for the program
#             .op/run      shell script that compiles/runs the program
#   stdout: sections, each introduced by "\n<nonce>:<name>\n":
#             out  - program stdout (capped)
#             err  - program stderr (capped)
#             res  - test results, JSON lines written by the harness to fd 3 (capped)
#             meta - key=value lines (exit, timeout, outbytes, errbytes)
#
# User code never sees the nonce, so it cannot forge section markers.
set -u
umask 077

W=/tmp/w
O=/tmp/.o
mkdir -p "$W" "$O" || exit 90
cd "$W" || exit 90

if ! tar -x -f - 2>/dev/null; then
  echo "openpad: invalid payload" >&2
  exit 91
fi

N=$(cat .op/nonce) || exit 92
T=$(cat .op/timeout) || exit 92
rm -f .op/nonce
chmod 700 "$O"

START=$(date +%s)
timeout -s KILL "$T" sh .op/run >"$O/out" 2>"$O/err" 3>"$O/res" </dev/null
C=$?
END=$(date +%s)

TO=0
if [ "$C" -eq 137 ] && [ $((END - START)) -ge $((T - 1)) ]; then
  TO=1
fi

OUT_LIMIT=65536
ERR_LIMIT=32768
RES_LIMIT=262144

printf '\n%s:out\n' "$N"
head -c "$OUT_LIMIT" "$O/out"
printf '\n%s:err\n' "$N"
head -c "$ERR_LIMIT" "$O/err"
printf '\n%s:res\n' "$N"
head -c "$RES_LIMIT" "$O/res"
printf '\n%s:meta\n' "$N"
printf 'exit=%s\ntimeout=%s\noutbytes=%s\nerrbytes=%s\nelapsed=%s\n' \
  "$C" "$TO" "$(wc -c <"$O/out")" "$(wc -c <"$O/err")" "$((END - START))"
exit 0
