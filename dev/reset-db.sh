#!/usr/bin/env bash
# Local test only: recreate the "sutra" database and apply the stubs + migrations.
set -euo pipefail
cd "$(dirname "$0")/.."
PSQL="psql -h /tmp -p 54329 -U postgres -v ON_ERROR_STOP=1 -q"
$PSQL -d postgres -c "drop database if exists sutra with (force)" -c "create database sutra"
$PSQL -d sutra -f dev/stubs.sql
for f in supabase/migrations/*.sql; do
  echo "applying $f"
  $PSQL -d sutra -f "$f"
done
