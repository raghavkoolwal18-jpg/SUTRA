#!/usr/bin/env bash
# Local test only: fresh database, owner account, PostgREST and the gateway.
set -euo pipefail
cd "$(dirname "$0")/.."
TOOLS=${TOOLS:-/tmp/claude-0/s/133577101192/scratchpad/tools}
export PATH="$TOOLS:$PATH"
SECRET=${DEV_JWT_SECRET:-sutra-local-dev-jwt-secret-0123456789abcdef}
./dev/reset-db.sh >/dev/null
psql -h /tmp -p 54329 -U postgres -d sutra -q -c "insert into auth.users (id, email, created_at) values ('00000000-0000-4000-8000-000000000001', 'owner@sutra.test', now() - interval '1 day') on conflict do nothing"
pkill -f "postgrest" 2>/dev/null || true
PGRST_DB_URI="postgres://authenticator:authpass@/sutra?host=/tmp&port=54329" \
PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_JWT_SECRET="$SECRET" \
PGRST_SERVER_PORT=54330 PGRST_SERVER_HOST=127.0.0.1 PGRST_DB_CHANNEL_ENABLED=false PGRST_LOG_LEVEL=error \
  nohup postgrest > /tmp/claude-0/s/133577101192/scratchpad/postgrest.log 2>&1 &
sleep 2
DEV_JWT_SECRET="$SECRET" nohup deno run -A dev/server.ts > /tmp/claude-0/s/133577101192/scratchpad/gateway.log 2>&1 &
for i in $(seq 1 60); do
  if curl -s -o /dev/null http://127.0.0.1:54321/rest/v1/ 2>/dev/null; then echo "local stack up"; exit 0; fi
  sleep 1
done
echo "gateway did not start"; tail -30 /tmp/claude-0/s/133577101192/scratchpad/gateway.log; exit 1
