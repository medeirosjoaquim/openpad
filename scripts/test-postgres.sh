#!/bin/sh
# Runs the server test-suite against a throw-away PostgreSQL container.
set -eu
cd "$(dirname "$0")/.."
NAME=openpad-test-pg
PORT="${PG_TEST_PORT:-54329}"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=test -e POSTGRES_DB=openpad_test -p "127.0.0.1:${PORT}:5432" postgres:16-alpine >/dev/null
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
i=0
until docker exec "$NAME" pg_isready -U postgres -d openpad_test >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -gt 60 ] && { echo "postgres did not start"; exit 1; }; sleep 1
done
sleep 1
TEST_DATABASE_URL="postgres://postgres:test@127.0.0.1:${PORT}/openpad_test" npm test -w server
